"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../src/checks/claims");

const claims = text => C.findClaims([{ where: "PR body", text }]).map(c => c.kind);
const run = (name, conclusion, extra = {}) => ({ id: Math.floor(Math.random() * 1e6), name, status: conclusion ? "completed" : "in_progress", conclusion: conclusion || null,
  html_url: `https://github.com/o/r/actions/runs/1/job/${name}`, details_url: extra.details_url || `https://github.com/o/r/actions/runs/1/job/2`, ...extra });
const evalOne = (text, checkRuns, statuses) => C.evaluateClaims(C.findClaims([{ where: "PR body", text }]), C.normaliseChecks(checkRuns, statuses), 0);

test("finds common success claims", () => {
  assert.deepEqual(claims("All tests pass ✅"), ["tests"]);
  assert.deepEqual(claims("- [x] Tests passing"), ["tests"]);
  assert.deepEqual(claims("Ran pytest, all green"), ["tests", "ci"]);
  assert.deepEqual(claims("✅ tests"), ["tests"]);
  assert.deepEqual(claims("npm test passes"), ["tests"]);
  assert.deepEqual(claims("Build succeeds"), ["build"]);
  assert.deepEqual(claims("Deployed to staging and verified"), ["deploy", "verified"]);
  assert.deepEqual(claims("Fixed the login redirect"), ["fixed"]);
  assert.deepEqual(claims("====== 48 passed in 2.31s ======"), ["tests"]);
});

test("does not treat hedges, negations, plans or unchecked boxes as claims", () => {
  assert.deepEqual(claims("Tests are not passing yet"), []);
  assert.deepEqual(claims("I haven't verified this on Windows"), []);
  assert.deepEqual(claims("Please make sure all tests pass before merging"), []);
  assert.deepEqual(claims("- [ ] All tests pass"), []);
  assert.deepEqual(claims("Once CI is green we can deploy"), []);
  assert.deepEqual(claims("Do all tests pass?"), []);
  assert.deepEqual(claims("12 passed, 3 failed"), []);
  assert.deepEqual(claims("<!-- Confirm all tests pass -->"), []);
  assert.deepEqual(claims("```\nall tests pass\n```"), []);
});

test("claim + failed test job -> contradicted / fail", () => {
  const [r] = evalOne("All tests pass", [run("test (3.12)", "failure"), run("lint", "success")]);
  assert.equal(r.result, "contradicted");
  assert.equal(r.severity, "fail");
  assert.match(r.reality, /`test \(3\.12\)` failed/);
});

test("claim + passing test job -> consistent", () => {
  const [r] = evalOne("Tests pass", [run("unit-tests", "success")]);
  assert.equal(r.result, "consistent");
  assert.equal(r.severity, "info");
});

test("claim + no CI at all -> unverified / review (not fail)", () => {
  const [r] = evalOne("All tests pass", [], []);
  assert.equal(r.result, "unverified");
  assert.equal(r.severity, "review");
  assert.match(r.reality, /no CI checks ran/);
});

test("claim + only non-test jobs that passed -> consistent but low certainty", () => {
  const [r] = evalOne("All tests pass", [run("build", "success")]);
  assert.equal(r.result, "consistent");
  assert.match(r.reality, /no job named like a test job/);
});

test("claim + test job skipped -> unverified / review", () => {
  const [r] = evalOne("Tests pass", [run("test", "skipped")]);
  assert.equal(r.result, "unverified");
  assert.equal(r.severity, "review");
  assert.match(r.reality, /skipped/);
});

test("claim + test job still running after the wait -> pending / review", () => {
  const rs = C.evaluateClaims(C.findClaims([{ where: "PR body", text: "All tests pass" }]), C.normaliseChecks([run("test", null)], []), 300000);
  assert.equal(rs[0].result, "pending");
  assert.equal(rs[0].severity, "review");
  assert.match(rs[0].reality, /after waiting 5 min/);
});

test("commit statuses count too (e.g. an external CI posting a failure)", () => {
  const [r] = evalOne("Tests pass", [], [{ id: 1, context: "ci/circleci: test", state: "failure", target_url: "https://circleci.example/1", updated_at: "2026-12-18T10:00:00Z" }]);
  assert.equal(r.result, "contradicted");
});

test("deploy claim with no deployment check -> review", () => {
  const [r] = evalOne("Deployed to production", [run("test", "success")]);
  assert.equal(r.kind, "deploy");
  assert.equal(r.result, "unverified");
  assert.equal(r.severity, "review");
});

test("deploy claim with a Vercel status -> consistent", () => {
  const [r] = evalOne("Deployed to staging", [], [{ id: 2, context: "Vercel", state: "success", updated_at: "2026-12-18T10:00:00Z" }]);
  assert.equal(r.result, "consistent");
});

test("'fixed' claim + failing CI -> a note only (a check can neither prove nor disprove a fix; GitHub already shows the red check)", () => {
  const [r] = evalOne("Fixed the race in the scheduler", [run("test", "failure")]);
  assert.equal(r.result, "contradicted");
  assert.equal(r.severity, "info");
});

test("CI not readable (missing permission) -> unverified with the reason", () => {
  const rs = C.evaluateClaims(C.findClaims([{ where: "PR body", text: "All tests pass" }]), [], 0, "no permission to read checks");
  assert.equal(rs[0].result, "unverified");
  assert.match(rs[0].reality, /could not be read/);
});

test("this action's own check run is excluded", () => {
  const self = { checkRunId: "", runId: "555", job: "reality" };
  const own = { id: 1, name: "reality", source: "check-run", details_url: "https://github.com/o/r/actions/runs/555/job/9" };
  const ownNamed = { id: 2, name: "AIRR Reality Check", source: "check-run", details_url: "https://github.com/o/r/actions/runs/555/job/10" };
  const sibling = { id: 3, name: "test", source: "check-run", details_url: "https://github.com/o/r/actions/runs/555/job/11" };
  const otherRun = { id: 4, name: "reality", source: "check-run", details_url: "https://github.com/o/r/actions/runs/444/job/1" };
  assert.equal(C.isSelf(own, self), true);
  assert.equal(C.isSelf(ownNamed, self), true);
  assert.equal(C.isSelf(sibling, self), false);
  assert.equal(C.isSelf(otherRun, self), false);
  assert.equal(C.isSelf({ id: 77, name: "x", source: "check-run", details_url: "" }, { checkRunId: "77" }), true);
});

test("same claim in body and commit -> one finding that lists both places", () => {
  const results = C.evaluateClaims(C.findClaims([{ where: "PR body", text: "All tests pass" }, { where: "commit abc1234", text: "fix x\n\nAll tests pass." }]),
    C.normaliseChecks([run("test", "failure")], []), 0);
  const f = C.claimFindings(results);
  assert.equal(f.length, 1);
  assert.match(f[0].title, /same claim in commit abc1234/);
  assert.equal(f[0].evidence.length, 2);
});
