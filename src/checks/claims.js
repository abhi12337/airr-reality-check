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
  ["tests", /(?:✅|✔️?|☑️?|\[x\])\s*(?:all\s+)?(?:unit\s+|the\s+)?tests?\b/iu],
  ["tests", /\btests?\b\s*[:\-–]?\s*(?:✅|✔️?|☑️?)/iu],
  ["tests", /\b\d+\s+(?:tests?\s+)?(?:passed|passing)\b(?![^.\n]*\bfail)/i],
  ["ci", /\b(?:all\s+)?(?:ci|checks?|pipelines?|ci\s+checks?)\s+(?:(?:is|are|now|all)\s+)*(?:pass(?:es|ed|ing)?|green|succeed(?:s|ed)?)\b|\ball\s+green\b|\bci\s+is\s+green\b/i],
  ["build", /\bbuild\s+(?:(?:is|now|still)\s+)*(?:pass(?:es|ed|ing)?|succeed(?:s|ed)?|successful|green|works)\b|\bbuilds?\s+(?:successfully|cleanly|fine)\b|\bcompiles?\s+(?:successfully|cleanly|without\s+(?:errors|warnings))\b|\b(?:lint|linting|type[\s-]?check(?:ing)?|tsc|mypy|eslint|ruff)\s+(?:(?:is|now)\s+)*(?:pass(?:es|ed|ing)?|clean|green)\b/i],
  ["deploy", /\b(?:deployed|deployment\s+(?:succeeded|successful|completed?)|shipped\s+to\s+(?:prod|production|staging)|(?:is\s+)?live\s+(?:on|in)\s+(?:prod|production|staging))\b/i],
  ["verified", /\b(?:verified|fully\s+tested|thoroughly\s+tested|tested\s+and\s+working|confirmed\s+working|working\s+as\s+expected|everything\s+works|works\s+correctly)\b/i],
  ["fixed", /\b(?:fixed|fixes|resolved|resolves|closes)\b/i],
];
// hedges / negations in the same clause, before the claim, mean it is not a claim
const HEDGE = /\b(?:not|don't|doesn't|isn't|aren't|wasn't|weren't|won't|never|no|unable|cannot|can't|couldn't|didn't|haven't|hasn't|should|will|would|might|may|must|need|needs|make\s+sure|ensure|until|once|if|whether|todo|to-do|wip|check\s+that|verify\s+that|please|expect(?:ed)?\s+to|hopefully|pending)\b|\?/i;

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
        if (HEDGE.test(before) || /^\s*\?/.test(after)) continue;
        if (kind === "tests" && /\bfail/i.test(line.slice(m.index)) && !/\b0\s+fail/i.test(line)) continue; // "3 passed, 2 failed"
        if (kind === "fixed" && s.where.startsWith("commit") && /^\s*(fix|chore|feat)(\(.+\))?:/i.test(line) && !/\b(fixed|resolved)\b/i.test(line)) continue;
        const bare = line.replace(/^(?:[-*+]\s*)?(?:\[[xX]\]\s*)?/, "");
        out.push({ kind, quote: quote(bare, Math.max(0, m.index - (line.length - bare.length))), where: s.where });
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
const BAD = new Set(["failure", "timed_out", "action_required", "startup_failure", "error"]);
const OFF = new Set(["skipped", "cancelled", "neutral", "stale"]);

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

function relevant(kind, runs) {
  if (kind === "tests") {
    const t = runs.filter(r => TEST_JOB.test(r.name));
    if (t.length) return { runs: t, exact: true };
    return { runs: runs.filter(r => !DEPLOY_JOB.test(r.name)), exact: false };
  }
  if (kind === "build") {
    const b = runs.filter(r => BUILD_JOB.test(r.name));
    return b.length ? { runs: b, exact: true } : { runs, exact: false };
  }
  if (kind === "deploy") return { runs: runs.filter(r => DEPLOY_JOB.test(r.name)), exact: true };
  return { runs, exact: true };
}

const names = rs => rs.slice(0, 4).map(r => "`" + r.name + "`").join(", ") + (rs.length > 4 ? ` and ${rs.length - 4} more` : "");

// Returns one result per claim: { ...claim, result: "consistent"|"contradicted"|"unverified"|"pending", severity, reality }
function evaluateClaims(claims, runs, waited, ciError) {
  const results = [];
  for (const c of claims) {
    if (ciError) {
      const generic = c.kind === "fixed" || c.kind === "verified";
      results.push({ ...c, result: "unverified", severity: generic ? "info" : "review", reality: `CI results could not be read (${ciError})` });
      continue;
    }
    const { runs: rel, exact } = relevant(c.kind, runs);
    const bad = rel.filter(r => r.status === "completed" && BAD.has(r.conclusion));
    const pend = rel.filter(r => r.status !== "completed");
    const ok = rel.filter(r => r.status === "completed" && r.conclusion === "success");
    const off = rel.filter(r => r.status === "completed" && OFF.has(r.conclusion));
    const generic = c.kind === "fixed" || c.kind === "verified";
    let result, severity, reality;
    if (bad.length) {
      result = "contradicted";
      severity = generic ? "review" : "fail";
      reality = `${names(bad)} ${bad.length === 1 ? "failed" : "failed"}${generic ? "" : " on the head commit"}`;
    } else if (pend.length) {
      result = "pending"; severity = generic ? "info" : "review";
      reality = `${names(pend)} still running${waited ? ` after waiting ${fmtWait(waited)}` : ""}: not verified yet`;
    } else if (generic) {
      result = ok.length ? "consistent" : "unverified"; severity = "info";
      reality = ok.length ? `${ok.length} check${ok.length === 1 ? "" : "s"} passed (a check cannot prove a fix, only that nothing it covers broke)` : "no checks ran on the head commit";
    } else if (!rel.length) {
      result = "unverified"; severity = "review";
      reality = c.kind === "deploy" ? "no deployment check or status on the head commit" : runs.length ? `no ${c.kind === "tests" ? "test" : c.kind} job ran (other checks: ${names(runs)})` : "no CI checks ran on the head commit at all";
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
    results.push({ ...c, result, severity, reality, failedChecks: bad.map(r => ({ name: r.name, url: r.url })) });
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
    check: "claims", rule: `claim-${r.kind}-${r.result}`, severity: r.severity, file: null, line: null,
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

module.exports = { findClaims, normaliseChecks, isSelf, summarise, evaluateClaims, claimFindings, KINDS };
