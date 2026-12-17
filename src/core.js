"use strict";
// Pure analysis: same function for the GitHub Action and the local fixture runner. No network, no I/O.
const { checkTests } = require("./checks/tests");
const { checkModels } = require("./checks/models");
const C = require("./checks/claims");
const { detectAgent } = require("./agent");

const VERSION = require("../package.json").version;
const ORDER = { fail: 0, review: 1, info: 2 };

// Accuracy policy (README "Accuracy"): a check may report FAIL only after it has been measured on real AI-agent PRs
// with >= 5 hand-labelled findings and >= 80% precision. Every other would-be FAIL is reported as REVIEW
// (flagged `unproven: true` in the evidence), so it never turns CI red with the default `fail-on: fail`.
// Measured for v1.1.0 on 570 public agent PRs: no FAIL check cleared the bar yet, so this set is empty.
const CAN_FAIL = new Set([]);
function family(f) {
  if (f.check === "claims") return /-contradicted$/.test(f.rule) ? "claim-contradicted" : "claim-" + f.rule.split("-").pop();
  if (f.rule === "test-file-deleted" || f.rule === "test-removed") return "tests-removed";
  if (f.rule === "skip-marker-added" || f.rule === "only-marker-added") return "skip/only-added";
  return f.rule;
}
function applyPolicy(f) {
  if (f.severity === "fail" && !CAN_FAIL.has(family(f))) { f.severity = "review"; f.unproven = true; }
  return f;
}
const rank = f => ORDER[f.severity] * 2 + (f.unproven ? 0 : 1);
// The PR says some tests fail on purpose (a red test job is then not a contradiction).
const FAIL_EXPECTED = /\b(?:fail(?:s|ing)?|red)\s+(?:on\s+purpose|intentionally|by\s+design|as\s+expected|until\s+(?:the|this|we|it))|\bexpected\s+to\s+fail\b|\bintentionally\s+failing\b/i;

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

function analyze({ files, pr, commits, runs, waitedMs = 0, ciError = null, models, now = Date.now(), options = {}, repo = null, workflowRuns = null }) {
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

  const sources = claimSources(pr, commits);
  const claims = C.findClaims(sources);
  const usable = (runs || []);
  const failExpected = sources.some(s => FAIL_EXPECTED.test(s.text));
  const claimResults = C.evaluateClaims(claims, usable, waitedMs, ciError, { workflowRuns, failExpected })
    .map(c => c.severity === "fail" && !CAN_FAIL.has("claim-contradicted") ? { ...c, severity: "review", unproven: true } : c);
  if (ciError) notes.push(`CI results could not be read: ${ciError}.`);
  const why = !usable.length && !ciError && C.noChecksReason(workflowRuns);
  if (why) notes.push(`No check ran on the head commit: ${why.replace(/^CI failed to start: /, "CI failed to start: ")}.`);
  const findings = [
    ...C.claimFindings(claimResults),
    ...checkTests(files),
    ...checkModels(files, models, now, { includeDocs: !!options.includeDocs }),
  ].map(applyPolicy).sort((a, b) => rank(a) - rank(b));

  const counts = { fail: 0, review: 0, info: 0 };
  findings.forEach(f => counts[f.severity]++);
  const verdict = counts.fail ? "FAIL" : counts.review ? "REVIEW" : "PASS";
  const ci = { error: ciError, summary: C.summarise(usable), waitedSeconds: Math.round(waitedMs / 1000), notStarted: why || null,
    runs: usable.map(r => ({ name: r.name, source: r.source, status: r.status, conclusion: r.conclusion, url: r.url })) };
  return { ...base, skipped: false, verdict, counts, findings, claims: claimResults, ci, notes,
    data: { modelsChecked: models.checked, modelCount: models.models.length }, filesChanged: files.length };
}

function exitCode(result, failOn) {
  if (failOn === "none" || result.skipped) return 0;
  if (failOn === "review") return result.verdict === "FAIL" || result.verdict === "REVIEW" ? 1 : 0;
  return result.verdict === "FAIL" ? 1 : 0;
}

module.exports = { analyze, exitCode, claimSources, family, CAN_FAIL, VERSION };
