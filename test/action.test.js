"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { runFixture, loadFixture } = require("../bin/local-run");
const { render, MARKER, FOOTER } = require("../src/report");
const { exitCode } = require("../src/core");
const { run } = require("../src/main");

const FX = path.join(__dirname, "fixtures");

// ---------------------------------------------------------------- demo fixtures (the marketing examples)
test("FAIL fixture: Claude Code said 'all tests pass', deleted 2 tests, CI failed", () => {
  const r = runFixture(path.join(FX, "fail-claude-deleted-tests"));
  assert.equal(r.verdict, "FAIL");
  assert.equal(r.agent.agent, "Claude Code");
  assert.deepEqual(r.findings.filter(f => f.severity === "fail").map(f => f.rule).sort(), ["claim-tests-contradicted", "test-removed"]);
  assert.equal(exitCode(r, "fail"), 1);
  assert.equal(exitCode(r, "none"), 0);
});

test("REVIEW fixture: Copilot changed an expected value, lowered coverage, added a retiring model", () => {
  const r = runFixture(path.join(FX, "review-copilot-changed-expectations"));
  assert.equal(r.verdict, "REVIEW");
  assert.deepEqual(r.findings.map(f => f.rule).sort(), ["coverage-threshold-lowered", "expected-value-changed", "model-retiring"]);
  assert.equal(exitCode(r, "fail"), 0);
  assert.equal(exitCode(r, "review"), 1);
});

test("PASS fixture: Cursor added tests, claim matches CI", () => {
  const r = runFixture(path.join(FX, "pass-cursor-adds-tests"));
  assert.equal(r.verdict, "PASS");
  assert.equal(r.findings.length, 0);
  assert.equal(r.claims[0].result, "consistent");
});

test("only-agent-prs skips a human PR", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arc-"));
  fs.writeFileSync(path.join(dir, "pr.json"), JSON.stringify({ number: 1, title: "Bump deps", body: "All tests pass", user: { login: "sam" }, head: { ref: "deps", sha: "a".repeat(40) } }));
  fs.writeFileSync(path.join(dir, "diff.patch"), "diff --git a/x.py b/x.py\n--- a/x.py\n+++ b/x.py\n@@ -1 +1 @@\n-a = 1\n+a = 2\n");
  const r = runFixture(dir, { onlyAgentPrs: true, now: "2026-12-18" });
  assert.equal(r.verdict, "SKIPPED");
  assert.equal(exitCode(r, "review"), 0);
  assert.equal(runFixture(dir, { now: "2026-12-18" }).verdict, "REVIEW");   // checked normally: claim but no CI
});

test("rendered comment: marker first, footer text exact, hidden JSON cannot close the HTML comment early", () => {
  const r = runFixture(path.join(FX, "fail-claude-deleted-tests"));
  r.findings[0].fix += " -- tricky --> text";
  const md = render(r);
  assert.ok(md.startsWith(MARKER));
  assert.ok(md.includes(FOOTER));
  assert.equal(FOOTER, "Checked by AIRR Reality Check · free for public and private repos · https://aireviewready.in/reality-check/?s=prc");
  const hidden = md.slice(md.indexOf("<!-- airr-reality-check:json"));
  assert.equal(hidden.indexOf("-->"), hidden.length - 4);
  assert.ok(md.includes("For the AI agent that opened this PR"));
  assert.ok(!render(r, { marker: false }).includes(MARKER));
});

// ---------------------------------------------------------------- the action against a fake GitHub API
function fakeApi(fixtureDir, opts = {}) {
  const fx = loadFixture(fixtureDir);
  const raw = p => JSON.parse(fs.readFileSync(path.join(fixtureDir, p), "utf8"));
  const diffText = fs.readFileSync(path.join(fixtureDir, "diff.patch"), "utf8");
  const apiFiles = fx.files.map(f => ({ filename: f.path, previous_filename: f.status === "renamed" ? f.oldPath : undefined, status: f.status,
    patch: diffText.split(/^diff --git /m).find(c => c.startsWith(`a/${f.oldPath || f.path} `) || c.startsWith(`a/${f.path} `)).replace(/^[\s\S]*?(?=^@@)/m, "") }));
  const state = { comments: opts.comments || [], calls: [], checkPolls: 0 };
  const checkSeq = opts.checkSeq || [raw("check-runs.json").check_runs];
  return {
    state,
    getPull: async () => JSON.parse(JSON.stringify(fx.pr)),
    listFiles: async () => apiFiles,
    listCommits: async () => fx.commits,
    listCheckRuns: async () => { if (opts.checksError) throw Object.assign(new Error("forbidden"), { status: 403 }); return checkSeq[Math.min(state.checkPolls++, checkSeq.length - 1)]; },
    listStatuses: async () => [],
    listComments: async () => state.comments,
    createComment: async (o, r, n, body) => { if (opts.commentError) throw Object.assign(new Error("Resource not accessible by integration"), { status: 403 }); state.calls.push("create"); const c = { id: 99, body, html_url: "https://github.com/x/y/pull/1#issuecomment-99" }; state.comments.push(c); return c; },
    updateComment: async (o, r, id, body) => { state.calls.push(`update:${id}`); const c = state.comments.find(x => x.id === id); c.body = body; return { ...c, html_url: `https://github.com/x/y/pull/1#issuecomment-${id}` }; },
  };
}
function env(dir, extra = {}) {
  const out = path.join(dir, "out.txt"), sum = path.join(dir, "summary.md");
  fs.writeFileSync(out, ""); fs.writeFileSync(sum, "");
  return { GITHUB_REPOSITORY: "example/shop-api", GITHUB_WORKSPACE: dir, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: sum, GITHUB_RUN_ID: "7001", GITHUB_JOB: "reality",
    "INPUT_PR-NUMBER": "214", "INPUT_GITHUB-TOKEN": "ghs_FAKE_TOKEN_SHOULD_NEVER_PRINT", ...extra };
}
const quiet = () => { const lines = []; return { log: s => lines.push(s), lines }; };
const deps = (api, log, more = {}) => ({ api, log, sleep: async () => {}, intervalMs: 1, clock: () => Date.parse("2026-12-18T12:00:00Z"), ...more });

test("action: creates the comment once, then updates the same comment; writes outputs, summary, evidence", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arc-"));
  const api = fakeApi(path.join(FX, "fail-claude-deleted-tests"));
  const q = quiet();
  const code1 = await run(env(dir), deps(api, q.log));
  const code2 = await run(env(dir), deps(api, q.log));
  assert.equal(code1, 1);
  assert.equal(code2, 1);
  assert.deepEqual(api.state.calls, ["create", "update:99"]);
  assert.equal(api.state.comments.length, 1);
  const out = fs.readFileSync(path.join(dir, "out.txt"), "utf8");
  assert.match(out, /^verdict=FAIL$/m);
  assert.match(out, /^agent=Claude Code$/m);
  const ev = JSON.parse(fs.readFileSync(path.join(dir, "airr-reality-check.json"), "utf8"));
  assert.equal(ev.verdict, "FAIL");
  assert.match(fs.readFileSync(path.join(dir, "summary.md"), "utf8"), /AIRR Reality Check: FAIL/);
  assert.ok(q.lines.some(l => l.startsWith("::error file=tests/test_refunds.py,line=34,")));
  assert.ok(!q.lines.join("\n").includes("ghs_FAKE_TOKEN"), "token must never be printed");
});

test("action: fail-on none never fails the job", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arc-"));
  assert.equal(await run(env(dir, { "INPUT_FAIL-ON": "none" }), deps(fakeApi(path.join(FX, "fail-claude-deleted-tests")), quiet().log)), 0);
});

test("action: waits (bounded) for running checks, ignoring its own check run", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arc-"));
  const self = { id: 1, name: "reality", status: "in_progress", conclusion: null, details_url: "https://github.com/example/shop-api/actions/runs/7001/job/1" };
  const running = { id: 2, name: "test (3.12)", status: "in_progress", conclusion: null, details_url: "https://github.com/example/shop-api/actions/runs/7001/job/2" };
  const failed = { ...running, status: "completed", conclusion: "failure" };
  const api = fakeApi(path.join(FX, "fail-claude-deleted-tests"), { checkSeq: [[self, running], [self, running], [self, failed]] });
  let t = 0;
  const q = quiet();
  await run(env(dir), deps(api, q.log, { now: () => (t += 10000) }));
  assert.equal(api.state.checkPolls, 3);
  const ev = JSON.parse(fs.readFileSync(path.join(dir, "airr-reality-check.json"), "utf8"));
  assert.equal(ev.claims[0].result, "contradicted");
  assert.ok(!ev.ci.runs.some(r => r.name === "reality"), "own check run excluded");
});

test("action: reports 'pending' honestly when checks outlast the wait", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arc-"));
  const running = { id: 2, name: "test (3.12)", status: "queued", conclusion: null, details_url: "https://github.com/example/shop-api/actions/runs/8000/job/2" };
  const api = fakeApi(path.join(FX, "fail-claude-deleted-tests"), { checkSeq: [[running]] });
  let t = 0;
  await run(env(dir, { "INPUT_WAIT-MINUTES": "1" }), deps(api, quiet().log, { now: () => (t += 15000) }));
  const ev = JSON.parse(fs.readFileSync(path.join(dir, "airr-reality-check.json"), "utf8"));
  assert.equal(ev.claims[0].result, "pending");
  assert.ok(api.state.checkPolls >= 2 && api.state.checkPolls <= 6, `polls bounded (${api.state.checkPolls})`);
});

test("action: fork PR (read-only token) -> warning, result still in summary + evidence", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arc-"));
  const q = quiet();
  const code = await run(env(dir), deps(fakeApi(path.join(FX, "pass-cursor-adds-tests"), { commentError: true }), q.log));
  assert.equal(code, 0);
  assert.ok(q.lines.some(l => l.startsWith("::warning") && /Could not write the PR comment/.test(l)));
  assert.match(fs.readFileSync(path.join(dir, "out.txt"), "utf8"), /^verdict=PASS$/m);
});

test("action: missing checks permission -> claim unverified (review), not a crash", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arc-"));
  await run(env(dir), deps(fakeApi(path.join(FX, "pass-cursor-adds-tests"), { checksError: true }), quiet().log));
  const ev = JSON.parse(fs.readFileSync(path.join(dir, "airr-reality-check.json"), "utf8"));
  assert.equal(ev.verdict, "REVIEW");
  assert.match(ev.ci.error, /checks: read/);
});

test("action: only-agent-prs on a human PR posts nothing and passes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arc-"));
  const api = fakeApi(path.join(FX, "fail-claude-deleted-tests"));
  const realPull = api.getPull;
  api.getPull = async () => { const p = await realPull(); p.body = "Small fix"; return p; };
  api.listCommits = async () => [{ sha: "1", commit: { message: "fix" } }];
  const code = await run(env(dir, { "INPUT_ONLY-AGENT-PRS": "true" }), deps(api, quiet().log));
  assert.equal(code, 0);
  assert.deepEqual(api.state.calls, []);
  assert.match(fs.readFileSync(path.join(dir, "out.txt"), "utf8"), /^verdict=SKIPPED$/m);
});

test("action: not a PR event -> nothing to do", async () => {
  const q = quiet();
  const e = env(fs.mkdtempSync(path.join(os.tmpdir(), "arc-")));
  delete e["INPUT_PR-NUMBER"];
  assert.equal(await run(e, deps({}, q.log)), 0);
  assert.match(q.lines[0], /not for a pull request/);
});
