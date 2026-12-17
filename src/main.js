#!/usr/bin/env node
"use strict";
// AIRR Reality Check: GitHub Action entry point. Zero dependencies.
// Reads the PR through the GitHub REST API with the runner's token; does not need actions/checkout and never runs PR code.
const fs = require("fs");
const path = require("path");
const { client, upsertComment } = require("./github");
const { filesFromApi } = require("./diff");
const { analyze, exitCode, claimSources } = require("./core");
const { findClaims, normaliseChecks, isSelf } = require("./checks/claims");
const { detectAgent } = require("./agent");
const { loadModels } = require("./checks/models");
const { render, MARKER } = require("./report");

const ghEscape = s => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const ghProp = s => ghEscape(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

// Poll check runs + statuses on the head commit until nothing (except this job) is running, or the wait runs out.
async function collectChecks({ api, owner, repo, sha, self, waitMs, intervalMs, sleep, log, now = Date.now }) {
  const start = now();
  const graceMs = Math.min(60000, waitMs);          // CI may not have registered its checks yet
  for (;;) {
    const [cr, st] = await Promise.all([api.listCheckRuns(owner, repo, sha), api.listStatuses(owner, repo, sha)]);
    const runs = normaliseChecks(cr, st).filter(r => !isSelf(r, self));
    const pending = runs.filter(r => r.status !== "completed");
    const elapsed = now() - start;
    const done = pending.length === 0 && (runs.length > 0 || elapsed >= graceMs);
    if (done || elapsed >= waitMs) return { runs, waitedMs: elapsed };
    log(`Waiting for ${pending.length ? pending.map(r => r.name).slice(0, 5).join(", ") : "CI checks to appear"} (${Math.round(elapsed / 1000)} s of ${Math.round(waitMs / 1000)} s)`);
    await sleep(Math.min(intervalMs, Math.max(1000, waitMs - elapsed)));
  }
}

async function run(env = process.env, deps = {}) {
  const log = deps.log || (s => console.log(s));
  const input = (name, def = "") => { const v = env[`INPUT_${name.toUpperCase()}`]; return v === undefined || v === "" ? def : String(v).trim(); };
  const failOn = input("fail-on", "fail").toLowerCase();
  if (!["none", "fail", "review"].includes(failOn)) throw new Error(`fail-on must be none, fail or review (got "${failOn}")`);
  const onlyAgent = input("only-agent-prs", "false").toLowerCase() === "true";
  const wantComment = input("comment", "true").toLowerCase() !== "false";
  const waitMin = Math.max(0, Math.min(60, parseFloat(input("wait-minutes", "5")) || 0));
  const token = input("github-token", env.GITHUB_TOKEN || "");
  const [owner, repo] = String(env.GITHUB_REPOSITORY || "/").split("/");
  if (!owner || !repo) throw new Error("GITHUB_REPOSITORY is not set");

  let event = {};
  if (env.GITHUB_EVENT_PATH && fs.existsSync(env.GITHUB_EVENT_PATH)) event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const prNumber = parseInt(input("pr-number", "") || (event.pull_request && event.pull_request.number) || (event.issue && event.issue.pull_request && event.issue.number) || "", 10);
  if (!prNumber) { log("AIRR Reality Check: this run is not for a pull request (no pull_request event and no pr-number input). Nothing to check."); return 0; }

  const api = deps.api || client({ token, baseUrl: env.GITHUB_API_URL || "https://api.github.com" });
  const pr = await api.getPull(owner, repo, prNumber);
  const headSha = (event.pull_request && event.pull_request.number === prNumber && event.pull_request.head && event.pull_request.head.sha) || pr.head.sha;
  pr.head = { ...pr.head, sha: headSha };
  const [apiFiles, commits] = await Promise.all([api.listFiles(owner, repo, prNumber), api.listCommits(owner, repo, prNumber)]);
  const files = filesFromApi(apiFiles);
  const models = loadModels(deps.modelsPath);
  log(`AIRR Reality Check: PR #${prNumber}, head ${headSha.slice(0, 7)}, ${files.length} files, ${commits.length} commits`);

  const agent = detectAgent(pr, commits);
  let runs = [], waitedMs = 0, ciError = null, workflowRuns = null;
  if (!(onlyAgent && !agent.isAgent)) {
    const claims = findClaims(claimSources(pr, commits));
    const self = { checkRunId: input("self-check-run-id", ""), runId: env.GITHUB_RUN_ID, job: env.GITHUB_JOB };
    try {
      ({ runs, waitedMs } = await collectChecks({ api, owner, repo, sha: headSha, self, waitMs: claims.length ? waitMin * 60000 : 0,
        intervalMs: deps.intervalMs || 20000, sleep: deps.sleep || (ms => new Promise(r => setTimeout(r, ms))), log, now: deps.now || Date.now }));
    } catch (e) {
      ciError = e.status === 403 || e.status === 404 ? "no permission to read checks: add `checks: read` and `statuses: read`" : e.message;
    }
    // Nothing reported on the head commit: did a workflow fail at startup or wait for approval? (needs `actions: read`; optional)
    if (!ciError && !runs.length && api.listWorkflowRuns) {
      try {
        workflowRuns = (await api.listWorkflowRuns(owner, repo, headSha)).filter(w => String(w.id) !== String(env.GITHUB_RUN_ID || ""))
          .map(w => ({ name: w.name, status: w.status, conclusion: w.conclusion, url: w.html_url }));
      } catch { workflowRuns = null; }
    }
  }

  const result = analyze({ files, pr, commits, runs, waitedMs, ciError, workflowRuns, models, now: deps.clock ? deps.clock() : Date.now(),
    options: { onlyAgentPrs: onlyAgent, includeDocs: input("include-docs", "false") === "true" }, repo: `${owner}/${repo}` });
  const md = render(result);

  // evidence JSON
  const evidencePath = path.resolve(env.GITHUB_WORKSPACE || process.cwd(), input("evidence-path", "airr-reality-check.json"));
  try { fs.mkdirSync(path.dirname(evidencePath), { recursive: true }); fs.writeFileSync(evidencePath, JSON.stringify(result, null, 2)); }
  catch (e) { log(`::warning title=AIRR Reality Check::could not write evidence file: ${ghEscape(e.message)}`); }

  // annotations + log
  log(`Verdict: ${result.verdict} (${result.counts.fail} fail, ${result.counts.review} review, ${result.counts.info} notes)${result.skipped ? ": " + result.reason : ""}`);
  for (const f of result.findings) {
    if (f.severity === "info") continue;
    const kind = f.severity === "fail" ? "error" : "warning";
    const at = f.file ? ` file=${ghProp(f.file)}${f.line ? `,line=${f.line}` : ""},` : " ";
    log(`::${kind}${at}title=${ghProp("AIRR Reality Check: " + f.rule)}::${ghEscape(f.title.replace(/`/g, "") + " Fix: " + f.fix)}`);
  }
  if (env.GITHUB_STEP_SUMMARY) { try { fs.appendFileSync(env.GITHUB_STEP_SUMMARY, render(result, { marker: false, cap: Infinity }) + `\nEvidence JSON: \`${evidencePath}\`\n`); } catch { /* summary is optional */ } }

  // PR comment (skipped PRs get no new comment)
  let commentUrl = "";
  if (wantComment && !result.skipped) {
    try {
      const { action, comment } = await upsertComment(api, owner, repo, prNumber, md, MARKER);
      commentUrl = comment && comment.html_url || "";
      log(`PR comment ${action}: ${commentUrl}`);
    } catch (e) {
      log(`::warning title=AIRR Reality Check::Could not write the PR comment (${ghEscape(e.message)}). Pull requests from forks get a read-only token; the result is in the job summary and the evidence file. Needs permission pull-requests: write.`);
    }
  }

  if (env.GITHUB_OUTPUT) {
    const out = { verdict: result.verdict, "fail-count": result.counts.fail, "review-count": result.counts.review, "evidence-path": evidencePath,
      "comment-url": commentUrl, "agent-pr": String(!!(result.agent && result.agent.isAgent)), agent: (result.agent && result.agent.agent) || "" };
    fs.appendFileSync(env.GITHUB_OUTPUT, Object.entries(out).map(([k, v]) => `${k}=${String(v).replace(/[\r\n]/g, " ")}`).join("\n") + "\n");
  }
  const code = exitCode(result, failOn);
  if (code) log(`Failing the job because the verdict is ${result.verdict} and fail-on is "${failOn}".`);
  return code;
}

module.exports = { run, collectChecks };

if (require.main === module) {
  run().then(c => { process.exitCode = c; }).catch(e => {
    console.log(`::error title=AIRR Reality Check::${ghEscape(e.message)}`);
    process.exitCode = 1;
  });
}
