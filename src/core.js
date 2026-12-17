"use strict";
// Pure analysis: same function for the GitHub Action and the local fixture runner. No network, no I/O.
const { checkTests } = require("./checks/tests");
const { checkModels } = require("./checks/models");
const C = require("./checks/claims");
const { detectAgent } = require("./agent");

const VERSION = require("../package.json").version;
const ORDER = { fail: 0, review: 1, info: 2 };

function claimSources(pr, commits) {
  const s = [];
  if (pr && pr.title) s.push({ where: "PR title", text: pr.title });
  if (pr && pr.body) s.push({ where: "PR body", text: pr.body });
  for (const c of commits || []) {
    const msg = c.commit && c.commit.message;
    if (msg) s.push({ where: `commit ${String(c.sha || "").slice(0, 7)}`, text: msg });
  }
  return s;
}

function analyze({ files, pr, commits, runs, waitedMs = 0, ciError = null, models, now = Date.now(), options = {}, repo = null }) {
  const agent = detectAgent(pr, commits);
  const base = {
    tool: "airr-reality-check", version: VERSION, generatedAt: new Date(now).toISOString(), repo,
    pr: pr ? { number: pr.number, title: pr.title, url: pr.html_url || null, author: pr.user && pr.user.login, headSha: pr.head && pr.head.sha, baseRef: pr.base && pr.base.ref } : null,
    agent,
  };
  if (options.onlyAgentPrs && !agent.isAgent) {
    return { ...base, skipped: true, reason: "not an AI-agent PR (only-agent-prs: true)", verdict: "SKIPPED", counts: { fail: 0, review: 0, info: 0 }, findings: [], claims: [], ci: null, notes: [] };
  }
  const notes = [];
  for (const f of files) if (f.patchMissing) notes.push(`GitHub did not include the diff of \`${f.path}\` (too large), so it was only checked by name.`);

  const claims = C.findClaims(claimSources(pr, commits));
  const usable = (runs || []);
  const claimResults = C.evaluateClaims(claims, usable, waitedMs, ciError);
  if (ciError) notes.push(`CI results could not be read: ${ciError}.`);
  const findings = [
    ...C.claimFindings(claimResults),
    ...checkTests(files),
    ...checkModels(files, models, now, { includeDocs: !!options.includeDocs }),
  ].sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);

  const counts = { fail: 0, review: 0, info: 0 };
  findings.forEach(f => counts[f.severity]++);
  const verdict = counts.fail ? "FAIL" : counts.review ? "REVIEW" : "PASS";
  const ci = { error: ciError, summary: C.summarise(usable), waitedSeconds: Math.round(waitedMs / 1000),
    runs: usable.map(r => ({ name: r.name, source: r.source, status: r.status, conclusion: r.conclusion, url: r.url })) };
  return { ...base, skipped: false, verdict, counts, findings, claims: claimResults, ci, notes,
    data: { modelsChecked: models.checked, modelCount: models.models.length }, filesChanged: files.length };
}

function exitCode(result, failOn) {
  if (failOn === "none" || result.skipped) return 0;
  if (failOn === "review") return result.verdict === "FAIL" || result.verdict === "REVIEW" ? 1 : 0;
  return result.verdict === "FAIL" ? 1 : 0;
}

module.exports = { analyze, exitCode, claimSources, VERSION };
