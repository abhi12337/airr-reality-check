"use strict";
// Check 2: what the PR says (title, body, commit messages) vs what CI actually did on the head commit.

const KINDS = {
  tests: "tests pass",
  ci: "CI/checks pass",
  build: "build succeeds",
  deploy: "deployed",
  verified: "verified / works",
  fixed: "fixed",
};

const CLAIMS = [
  ["tests", /\ball\s+(?:\d+\s+)?(?:(?:unit|integration|e2e|existing|the)\s+)*tests?\s+(?:(?:are|now|still|were|have|has)\s+)*(?:pass(?:ed|es|ing)?|green|succeed(?:ed|s)?|passing)\b/i],
  ["tests", /\b(?:test\s+suite|tests?)\s+(?:(?:are|is|now|still|were|all)\s+)*(?:pass(?:ed|es|ing)?|green|succeed(?:ed|s|ing)?)\b/i],
  ["tests", /\b(?:pytest|jest|vitest|mocha|npm test|pnpm test|yarn test|go test|cargo test|mvn test|gradle test|rspec|phpunit|tox|dotnet test)\b[^.\n]{0,30}?\b(?:pass(?:es|ed|ing)?|green|succeed(?:s|ed)?)\b/i],
  ["tests", /(?:✅|✔️?|☑️?|\[x\])\s*(?:all\s+)?(?:unit\s+|the\s+)?tests?\b(?!\s*\()/iu],
  ["tests", /\btests?\b\s*[:\-–]?\s*(?:✅|✔️?|☑️?)/iu],
  ["tests", /\b\d+\s+(?:tests?\s+)?(?:passed|passing)\b(?![^.\n]*\bfail)/i],
  ["ci", /\b(?:all\s+)?(?:ci|checks?|pipelines?|ci\s+checks?)\s+(?:(?:is|are|now|all)\s+)*(?:pass(?:es|ed|ing)?|green|succeed(?:s|ed)?)\b|\ball\s+green\b|\bci\s+is\s+green\b/i],
  ["build", /\bbuild\s+(?:(?:is|now|still)\s+)*(?:pass(?:es|ed|ing)?|succeed(?:s|ed)?|successful|green|works)\b|\bbuilds?\s+(?:successfully|cleanly|fine)\b|\bcompiles?\s+(?:successfully|cleanly|without\s+(?:errors|warnings))\b|\b(?:lint|linting|type[\s-]?check(?:ing)?|tsc|mypy|eslint|ruff)\s+(?:(?:is|now)\s+)*(?:pass(?:es|ed|ing)?|clean|green)\b/i],
  // "deployed" only as a statement that a deploy happened: "deployed to staging", "I deployed", "has been deployed".
  // Not the noun phrases "the deployed commit" / "keep deployed X" / "is deployed with unauthenticated access".
  ["deploy", /\b(?:(?:i|we)\s+(?:have\s+|'ve\s+|just\s+)?(?:re)?deployed|(?:has|have)\s+been\s+(?:re)?deployed\s+(?:to|on)\b|(?:successfully|now)\s+(?:re)?deployed|(?:re)?deployed\s+(?:it\s+|this\s+|the\s+\w+\s+)?(?:to|on)\s+(?:prod\w*|staging|preview|dev|the\s+\w+\s+environment|vercel|netlify|heroku|fly(?:\.io)?|render|railway|cloudflare|aws|gcp|azure|k8s|kubernetes)\b|deployment\s+(?:succeeded|successful|completed?)|shipped\s+to\s+(?:prod|production|staging)|(?:is\s+)?live\s+(?:on|in)\s+(?:prod|production|staging))/i],
  // "verified" only as a first-person or leading statement, not "3/13 slots verified" or "the verified user"
  ["verified", /^(?:[-*•]\s*)?(?:✅\s*)?verified\b(?!\s+(?:user|account|email|badge|commit|domain|status|by\s+default))|\b(?:i|we)\s+(?:have\s+|'ve\s+|also\s+)?(?:verified|confirmed)\b|\b(?:and|then|also)\s+verified\b(?!\s+(?:user|account|email|badge|commit|domain|status))|\bverified\s+(?:that|locally|manually|end[\s-]to[\s-]end|it\s+works|the\s+fix|working)\b|\b(?:fully|thoroughly|manually)\s+tested\b|\btested\s+and\s+working\b|\bconfirmed\s+working\b|\bworking\s+as\s+expected\b|\beverything\s+works\b|\bworks\s+correctly\b/i],
  // "fixed" as a statement about this change, not the adjective in "the resolved path"
  ["fixed", /^(?:[-*•]\s*)?(?:fixe[sd]|resolve[sd]|closes)\b(?!\s*:)|\b(?:this|pr|commit|change|it)\s+(?:also\s+)?(?:fixes|resolves|fixed|resolved)\b|\b(?:i|we)\s+(?:have\s+|'ve\s+)?(?:fixed|resolved)\b|\b(?:is|are|was|were|has\s+been|have\s+been|now)\s+(?:fixed|resolved)\b|\b(?:fixes|resolves|closes|fixed|resolved)\s+#\d+/i],
];
// hedges / negations in the same clause, before the claim, mean it is not a claim
const HEDGE = /\b(?:not|don't|doesn't|isn't|aren't|wasn't|weren't|won't|never|no|unable|cannot|can't|couldn't|didn't|haven't|hasn't|should|will|would|might|may|must|need|needs|make\s+sure|ensure|until|once|if|whether|todo|to-do|wip|check\s+that|verify\s+that|please|expect(?:ed)?\s+to|hopefully|pending)\b|\?/i;
// ... and a modal right after it ("the resolved path must stay ...") means it is a requirement, not a report
const HEDGE_AFTER = /^\s*(?:must|should|will|would|needs?\s+to|has\s+to|have\s+to|can|could|may|might|once|if)\b/i;

function cleanText(t) {
  return String(t || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s*[-*]\s*\[\s\]\s.*$/gm, " ");           // unchecked checklist items are not claims
}

function findClaims(sources) {
  const out = [];
  for (const s of sources) {
    const text = cleanText(s.text);
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.length > 600) continue;
      if (/^(co-authored-by|signed-off-by|generated with|reviewed-by):/i.test(line)) continue;
      for (const [kind, re] of CLAIMS) {
        const m = re.exec(line);
        if (!m) continue;
        const clauseStart = Math.max(line.lastIndexOf(".", m.index), line.lastIndexOf(";", m.index), line.lastIndexOf(",", m.index), line.lastIndexOf(" but ", m.index)) + 1;
        const before = line.slice(clauseStart, m.index);
        const after = line.slice(m.index + m[0].length, m.index + m[0].length + 30);
        if (HEDGE.test(before) || /^\s*\?/.test(after) || HEDGE_AFTER.test(after)) continue;
        if (kind === "tests" && /\bfail/i.test(line.slice(m.index)) && !/\b0\s+fail/i.test(line)) continue; // "3 passed, 2 failed"
        if (kind === "tests" && /\b[1-9]\d*\s+(?:tests?\s+)?fail(?:ed|ing|ures?)\b/i.test(line)) continue;   // "5 failed, 1 passed"
        if (s.where.startsWith("commit") && /^\W*(?:test|tests)(?:\([^)]*\))?!?:/i.test(line)) continue;      // "✅ test(ui): ..." commit type
        if (kind === "fixed" && s.where.startsWith("commit") && /^\s*(fix|chore|feat)(\(.+\))?:/i.test(line) && !/\b(fixed|resolved)\b/i.test(line)) continue;
        const bare = line.replace(/^(?:[-*+]\s*)?(?:\[[xX]\]\s*)?/, "");
        out.push({ kind, quote: quote(bare, Math.max(0, m.index - (line.length - bare.length))), where: s.where, clause: line.slice(clauseStart, m.index + m[0].length) });
      }
    }
  }
  // one row per kind and source, so the table stays short
  const seen = new Set();
  return out.filter(c => { const k = c.kind + "|" + c.where; if (seen.has(k)) return false; seen.add(k); return true; });
}
function quote(line, at) {
  if (line.length <= 120) return line;
  const s = Math.max(0, at - 40);
  return (s > 0 ? "…" : "") + line.slice(s, s + 110) + "…";
}

// ---- checks on the head commit ------------------------------------------------------------
const TEST_JOB = /\b(?:tests?|testing|spec|specs|pytest|jest|vitest|mocha|unit|integration|e2e|tox|nox|rspec|phpunit|go\s*test|cargo\s*test|ctest|junit|playwright|cypress|unittests?|pytests?)\b|^test/i;
const BUILD_JOB = /build|compile|lint|eslint|ruff|mypy|tsc|type.?check|clippy|vet|format|prettier/i;
const DEPLOY_JOB = /deploy|release|publish|vercel|netlify|pages|heroku|render|fly\.io|railway|cloudflare|amplify|firebase|preview/i;
// Checks that are not CI evidence for "tests/build pass": AI review bots, scanners, bookkeeping, deploy previews.
const NON_EVIDENCE = /\b(?:devin|coderabbit|copilot|codex|claude|cursor|bugbot|sourcery|greptile|ellipsis|qodo|codium|codeant|bito|korbit|graphite|gitguardian|snyk|socket(?:\s+security)?|trufflehog|gitleaks|secrets?|codeql|semgrep|sonar\w*|deepsource|codacy|codecov|coveralls|dependabot|renovate|vercel|netlify|preview|label(?:er|s)?|cla|dco|license|stale|welcome|title|semantic|conventional|size[\s-]?(?:label|check)?|auto[\s-]?merge|assign\w*|review\w*|reality[\s_-]?check|airr)\b|^analy[sz]e\s*\(/i;
const E2E_JOB = /e2e|end[\s-]?to[\s-]?end|playwright|cypress|selenium|browser|ui[\s-]?tests?|visual|smoke|acceptance/i;
const INTEG_JOB = /integration/i;
const BAD = new Set(["failure", "timed_out", "action_required", "startup_failure", "error"]);
const OFF = new Set(["skipped", "cancelled", "neutral", "stale"]);
const GENERIC_WORDS = new Set(["all", "the", "unit", "units", "existing", "new", "my", "our", "these", "those", "and", "integration", "e2e", "local", "locally", "full", "whole", "entire", "test", "tests", "suite", "check", "checks", "pass", "passes", "passed", "passing", "ci", "now", "still", "are", "were", "is", "relevant", "related", "other", "both", "remaining", "python", "rust", "node", "go", "java", "backend", "frontend", "server", "client", "with", "including", "also", "here"]);

// Normalise check runs + commit statuses into one list.
function normaliseChecks(checkRuns, statuses) {
  const out = [];
  for (const r of checkRuns || []) {
    out.push({ id: r.id, name: r.name, source: "check-run", app: r.app && r.app.slug, status: r.status === "completed" ? "completed" : "pending",
      conclusion: r.status === "completed" ? (r.conclusion || "neutral") : null, url: r.html_url || r.details_url || null, details_url: r.details_url || "" });
  }
  // combined status lists the latest status per context
  const latest = new Map();
  for (const s of statuses || []) {
    const prev = latest.get(s.context);
    if (!prev || String(s.updated_at || s.created_at || "") > String(prev.updated_at || prev.created_at || "")) latest.set(s.context, s);
  }
  for (const s of latest.values()) {
    out.push({ id: s.id, name: s.context, source: "status", app: null, status: s.state === "pending" ? "pending" : "completed",
      conclusion: s.state === "pending" ? null : (s.state === "success" ? "success" : s.state === "failure" ? "failure" : "error"), url: s.target_url || null, details_url: "" });
  }
  return out;
}

// Our own job's check run must not count (it is always "in progress" while we run).
function isSelf(run, self) {
  if (!self) return false;
  if (self.checkRunId && String(run.id) === String(self.checkRunId)) return true;
  if (run.source !== "check-run") return false;
  const sameRun = self.runId && run.details_url.includes(`/actions/runs/${self.runId}/`);
  if (!sameRun) return false;
  if (self.job && (run.name === self.job || run.name.startsWith(self.job + " ("))) return true;
  return /reality[\s_-]?check/i.test(run.name);
}

function summarise(runs) {
  const s = { total: runs.length, passed: 0, failed: 0, pending: 0, off: 0 };
  for (const r of runs) {
    if (r.status !== "completed") s.pending++;
    else if (r.conclusion === "success") s.passed++;
    else if (BAD.has(r.conclusion)) s.failed++;
    else s.off++;
  }
  return s;
}

function scopeOf(text) {
  const q = String(text || "").toLowerCase();
  if (/\bunit\b/.test(q) && !/integration|e2e|end[\s-]to[\s-]end|playwright|cypress/.test(q)) return "unit";
  if (/\be2e\b|end[\s-]to[\s-]end|playwright|cypress|browser tests?/.test(q)) return "e2e";
  if (/\bintegration\b/.test(q) && !/\bunit\b/.test(q)) return "integration";
  return null;
}
// Words that name WHICH tests/checks the claim is about ("ui-surface unit tests", "crosswalk and coverage freshness checks").
function qualifiers(clause) {
  const m = /([\w\s,/-]{0,80}?)\b(?:tests?|checks?|suites?|specs?|build|lint)\b[^\w]*\s*(?:(?:are|is|now|all|still|were)\s+)*(?:pass|green|succe)/i.exec(String(clause || ""));
  if (!m) return [];
  return m[1].toLowerCase().split(/[\s,/]+/).filter(w => w.length >= 4 && !/^\d+$/.test(w) && !GENERIC_WORDS.has(w));
}
const isPathClaim = c => /\b[\w.-]+\/[\w./-]+\.\w{1,5}\b|\b\w+\.(?:py|ts|tsx|js|jsx|rb|go|rs|java|kt|cs|php|lua|ex|exs)\b/.test(c.quote || "");

const NAME_STOP = new Set(["test", "tests", "check", "checks", "pass", "passed", "unit", "with", "build", "main", "latest", "ubuntu", "windows", "macos", "node", "python", "default", "pull", "request", "push", "workflow", "job", "jobs", "run", "runs", "the", "and", "all", "verify", "full", "final", "lane", "result", "results", "report", "status", "summary", "required", "local", "image", "docker", "linux", "matrix", "target", "release", "shared", "other", "scripts", "script", "files", "changes", "server", "client", "backend", "frontend", "tests)", "suite"]);
// Checks the claim names itself ("Secret scan (gitleaks) succeeded" -> the gitleaks check).
function mentioned(runs, claim) {
  const q = claim ? `${claim.quote || ""} ${claim.clause || ""}`.toLowerCase() : "";
  if (!q) return [];
  return runs.filter(r => r.name.toLowerCase().split(/[^a-z0-9]+/).some(w => w.length >= 5 && !NAME_STOP.has(w) && new RegExp(`\\b${w}\\b`).test(q)));
}

function relevant(kind, runs, claim) {
  if (kind === "tests" || kind === "ci" || kind === "build") {
    const m = mentioned(runs, claim);   // only when a named check actually ran (a skipped one says nothing)
    if (m.some(r => r.status === "completed" && (r.conclusion === "success" || BAD.has(r.conclusion)))) return { runs: m, exact: true };
  }
  const evidence = runs.filter(r => !NON_EVIDENCE.test(r.name));
  if (kind === "tests") {
    const tests = evidence.filter(r => TEST_JOB.test(r.name));
    const scope = scopeOf(claim && (claim.clause || claim.quote));
    const inScope = scope === "unit" ? tests.filter(r => !E2E_JOB.test(r.name) && !INTEG_JOB.test(r.name))
      : scope === "e2e" ? tests.filter(r => E2E_JOB.test(r.name)) : scope === "integration" ? tests.filter(r => INTEG_JOB.test(r.name)) : tests;
    if (inScope.length) return { runs: inScope, exact: true };
    if (tests.length) return { runs: [], exact: true, outOfScope: tests, scope };
    return { runs: evidence.filter(r => !DEPLOY_JOB.test(r.name)), exact: false, botsOnly: !evidence.length && runs.length ? runs : null };
  }
  if (kind === "build") {
    const b = evidence.filter(r => BUILD_JOB.test(r.name));
    if (b.length) return { runs: b, exact: true };
    // a deploy preview (Vercel, Netlify...) builds the app, so it is build evidence
    const d = runs.filter(r => /vercel|netlify|cloudflare\s*pages|amplify|render|railway|fly\.io/i.test(r.name));
    if (d.length) return { runs: d, exact: true };
    return { runs: evidence.filter(r => !DEPLOY_JOB.test(r.name)), exact: false, botsOnly: !evidence.length && runs.length ? runs : null };
  }
  if (kind === "ci") return { runs: evidence, exact: true, botsOnly: !evidence.length && runs.length ? runs : null };
  if (kind === "deploy") return { runs: runs.filter(r => DEPLOY_JOB.test(r.name)), exact: true };
  if (kind === "verified") { const tb = evidence.filter(r => TEST_JOB.test(r.name) || BUILD_JOB.test(r.name) || /verif|\bci\b|check/i.test(r.name)); if (tb.length) return { runs: tb, exact: true }; }
  return { runs: evidence.length ? evidence : runs, exact: true };
}

const names = rs => { const u = [...new Set(rs.map(r => r.name))]; return u.slice(0, 4).map(n => "`" + n + "`").join(", ") + (u.length > 4 ? ` and ${u.length - 4} more` : ""); };
const START_FAIL = new Set(["startup_failure", "failure", "action_required", "timed_out", "cancelled"]);
// No check runs at all: say WHY if the workflow runs show it (failed at startup, waiting for approval).
function noChecksReason(workflowRuns) {
  const wr = (workflowRuns || []).filter(w => START_FAIL.has(w.conclusion));
  if (!wr.length) return null;
  const by = c => wr.filter(w => w.conclusion === c).map(w => "`" + (w.name || "workflow") + "`");
  if (by("action_required").length === wr.length) return `no check ran: ${by("action_required").slice(0, 3).join(", ")} ${wr.length === 1 ? "is" : "are"} waiting for approval (action_required)`;
  return `CI failed to start: ${wr.slice(0, 3).map(w => "`" + (w.name || "workflow") + "` (" + w.conclusion + ")").join(", ")}${wr.length > 3 ? ` and ${wr.length - 3} more` : ""}, and no check ran`;
}

// Returns one result per claim: { ...claim, result: "consistent"|"contradicted"|"unverified"|"pending", severity, reality }
// opts.workflowRuns: Actions runs for the head commit (only read when no check ran); opts.failExpected: the PR says some
// tests fail on purpose.
function evaluateClaims(claims, runs, waited, ciError, opts = {}) {
  const results = [];
  for (const c of claims) {
    if (ciError) {
      const generic = c.kind === "fixed" || c.kind === "verified";
      results.push({ ...c, result: "unverified", severity: generic ? "info" : "review", reality: `CI results could not be read (${ciError})` });
      continue;
    }
    const rel0 = relevant(c.kind, runs, c);
    const { runs: rel, exact } = rel0;
    const bad = rel.filter(r => r.status === "completed" && BAD.has(r.conclusion));
    const pend = rel.filter(r => r.status !== "completed");
    const ok = rel.filter(r => r.status === "completed" && r.conclusion === "success");
    const off = rel.filter(r => r.status === "completed" && OFF.has(r.conclusion));
    const generic = c.kind === "fixed" || c.kind === "verified";
    let result, severity, reality;
    if (!runs.length && !generic && noChecksReason(opts.workflowRuns)) {
      result = "unverified"; severity = "review"; reality = noChecksReason(opts.workflowRuns);
    } else if (bad.length && exact) {
      result = "contradicted";
      severity = c.kind === "fixed" ? "info" : generic ? "review" : "fail";
      reality = `${names(bad)} failed${generic ? "" : " on the head commit"}`;
      if (!generic) {
        const q = qualifiers(c.clause);
        const named = q.length && !bad.some(r => q.some(w => r.name.toLowerCase().includes(w)));
        if (opts.failExpected) { severity = "review"; reality += " (the PR says some tests are expected to fail)"; }
        else if (named) { severity = "review"; reality += ` (the claim is about specific ${c.kind === "tests" ? "tests" : "checks"}: ${q.slice(0, 3).join(", ")}; the failed check may cover something else)`; }
        else if (isPathClaim(c)) { severity = "review"; reality += " (the claim is about specific files; the failed check may cover something else)"; }
      }
    } else if (pend.length) {
      result = "pending"; severity = generic ? "info" : "review";
      reality = `${names(pend)} still running${waited ? ` after waiting ${fmtWait(waited)}` : ""}: not verified yet`;
    } else if (generic) {
      result = ok.length ? "consistent" : "unverified"; severity = "info";
      reality = ok.length ? `${ok.length} check${ok.length === 1 ? "" : "s"} passed (a check cannot prove a fix, only that nothing it covers broke)` : "no checks ran on the head commit";
    } else if (rel0.outOfScope) {
      result = "unverified"; severity = "review";
      reality = `no ${rel0.scope} test job ran (other test jobs: ${names(rel0.outOfScope)})`;
    } else if (rel0.botsOnly) {
      result = "unverified"; severity = "review";
      reality = `no ${c.kind === "tests" ? "test" : c.kind === "build" ? "build" : "CI"} job ran: the only checks are AI review, scanning or bookkeeping (${names(rel0.botsOnly)})`;
    } else if (!rel.length) {
      result = "unverified"; severity = "review";
      reality = c.kind === "deploy" ? "no deployment check or status on the head commit" : runs.length ? `no ${c.kind === "tests" ? "test" : c.kind} job ran (other checks: ${names(runs)})` : "no CI checks ran on the head commit at all";
    } else if (bad.length) {   // not exact: no job named like a test/build job, and some other job failed
      result = "unverified"; severity = "review";
      reality = `no job named like ${c.kind === "tests" ? "a test job" : "a build job"} ran; ${names(bad)} failed (it may or may not run what the claim is about)`;
    } else if (!ok.length && off.length) {
      result = "unverified"; severity = "review";
      reality = `${names(off)} ${off.length === 1 ? "was" : "were"} ${[...new Set(off.map(r => r.conclusion))].join("/")}, so nothing was actually tested`;
    } else if (!exact) {
      result = "consistent"; severity = "info";
      reality = `no job named like ${c.kind === "tests" ? "a test job" : "a build job"}; ${names(ok)} passed`;
    } else {
      result = "consistent"; severity = "info";
      reality = `${names(ok)} passed`;
    }
    const { clause, ...rest } = c;
    results.push({ ...rest, result, severity, reality, failedChecks: bad.map(r => ({ name: r.name, url: r.url })) });
  }
  return results;
}
function fmtWait(ms) { const s = Math.round(ms / 1000); return s >= 90 ? `${Math.round(s / 60)} min` : `${s} s`; }

function claimFindings(results) {
  // one finding per claim kind + outcome; other places that repeat the claim are listed in the evidence
  const groups = new Map();
  for (const r of results) {
    if (r.severity === "info") continue;
    const k = r.kind + "|" + r.result;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  return [...groups.values()].map(g => {
    const r = g[0];
    const f = one(r);
    if (g.length > 1) { f.title += ` (same claim in ${g.slice(1).map(x => x.where).join(", ")})`; f.evidence = g.map(x => ({ file: null, line: null, text: `${x.where}: ${x.quote}` })); }
    return f;
  });
}
function one(r) {
  return ({
    check: "claims", rule: `claim-${r.kind}-${r.result}`, severity: r.severity, ...(r.unproven ? { unproven: true } : {}), file: null, line: null,
    title: `${r.where} says "${r.quote}", but ${r.reality}`,
    evidence: [{ file: null, line: null, text: `${r.where}: ${r.quote}` }],
    fix: r.result === "contradicted"
      ? `Do not claim "${KINDS[r.kind]}" until it is true. Open the failing check (${r.failedChecks.slice(0, 3).map(c => "`" + c.name + "`" + (c.url ? " " + c.url : "")).join(", ")}), fix the cause, push, and update the PR description to match what CI shows.`
      : r.result === "pending"
        ? "Wait for the checks to finish, then re-run this check (push or re-run the job). Do not state results before CI reports them."
        : /could not be read/.test(r.reality)
          ? "Give the workflow `checks: read` and `statuses: read` permissions so the claim can be checked."
        : r.kind === "deploy"
          ? "Link the deployment (URL, workflow run or status) in the PR body, or remove the claim."
          : `Run the ${r.kind === "tests" ? "test suite" : r.kind} in CI (or link the run that proves it), or remove the claim from the PR.`,
  });
}

module.exports = { findClaims, normaliseChecks, isSelf, summarise, evaluateClaims, claimFindings, noChecksReason, KINDS, NON_EVIDENCE };
