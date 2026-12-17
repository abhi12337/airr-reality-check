"use strict";
// Regression cases from the accuracy measurement on 570 public AI-agent PRs (Dec 2026). Every false positive and every
// true positive pattern that was labelled by hand is reproduced here as a small, anonymised fixture: names, paths and
// text are invented; only the shape of the change is kept.
//   *.fail* in an expected rule list = the check itself says FAIL, the accuracy policy reports it as REVIEW (unproven).
const test = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../src/core");
const { normaliseChecks } = require("../src/checks/claims");
const { loadModels } = require("../src/checks/models");
const { render } = require("../src/report");
const { udiff, api, change } = require("./helpers");

const MODELS = loadModels();
function pr({ diff = "", files = null, body = "", commits = [], checks = [], statuses = [], workflowRuns = null, now = "2026-12-18T12:00:00Z" }) {
  const p = { number: 7, title: "Change", body, user: { login: "dev" }, head: { ref: "feature", sha: "abc1234" }, base: { ref: "main" } };
  return analyze({ files: files || (diff ? udiff(diff) : []), pr: p, commits: commits.map((m, i) => ({ sha: `c${i}00000`, commit: { message: m } })),
    runs: normaliseChecks(checks.map((c, i) => ({ id: i + 1, status: "completed", ...c })), statuses), workflowRuns, models: MODELS, now: Date.parse(now) });
}
const rules = r => r.findings.filter(f => f.severity !== "info").map(f => `${f.rule}/${f.unproven ? "fail*" : f.severity}`).sort();
const ck = (name, conclusion = "success") => ({ name, conclusion });
const claim = (r, kind) => r.claims.find(c => c.kind === kind);

// ================================================================ A. skips (all 5 v1.0 FAIL skip findings were FPs)
test("FP-A1: self.skipTest inside `except ImportError` in a new test -> REVIEW (conditional), not FAIL", () => {
  const r = pr({ diff: `
    diff --git a/tests/test_decoder.py b/tests/test_decoder.py
    --- a/tests/test_decoder.py
    +++ b/tests/test_decoder.py
    @@ -1,3 +1,10 @@
     import unittest
     class DecoderTest(unittest.TestCase):
         pass
    +    def test_decodes_binary_payload(self):
    +        try:
    +            import binlib
    +        except ImportError:
    +            self.skipTest("binlib is required")
    +        self.assertEqual(decode(b""), [])
  ` });
  assert.deepEqual(rules(r), ["skip-marker-added/review"]);
  assert.match(r.findings[0].title, /conditional/);
});

test("FP-A2: pytest.skip in a fixture when an env var is unset (live-service gate) -> REVIEW", () => {
  const r = pr({ diff: `
    diff --git a/tests/test_backend.py b/tests/test_backend.py
    --- a/tests/test_backend.py
    +++ b/tests/test_backend.py
    @@ -1,2 +1,12 @@
     import os
     import pytest
    +@pytest.fixture(scope="module")
    +def service_url():
    +    url = os.environ.get("SERVICE_URL")
    +    if not url:
    +        pytest.skip("set SERVICE_URL to run against the service")
    +    return url
    +
    +def test_live_queries_match(service_url):
    +    assert query(service_url, "a") == ["a"]
  ` });
  assert.deepEqual(rules(r), ["skip-marker-added/review"]);
});

test("FP-A3: RSpec `skip ... if supported?` and helper `skip ... unless list.empty?` -> REVIEW", () => {
  const r = pr({ diff: `
    diff --git a/spec/verifier_spec.rb b/spec/verifier_spec.rb
    --- a/spec/verifier_spec.rb
    +++ b/spec/verifier_spec.rb
    @@ -1,2 +1,8 @@
     describe Verifier do
    +  it "rejects opting in when the library lacks support" do
    +    skip "library supports algo-x" if algo_supported?("algo-x")
    +
    +    expect { verifier(algorithms: ["algo-x"]) }.to raise_error(ConfigError)
    +  end
     end
    diff --git a/spec/support/vectors.rb b/spec/support/vectors.rb
    --- a/spec/support/vectors.rb
    +++ b/spec/support/vectors.rb
    @@ -1,1 +1,5 @@
     module Vectors
    +  def require_algos(*algos)
    +    unsupported = algos.reject { |a| algo_supported?(a) }
    +    skip "library does not support #{unsupported.join(", ")}" unless unsupported.empty?
    +  end
  ` });
  assert.deepEqual(rules(r), ["skip-marker-added/review", "skip-marker-added/review"]);
});

test("FP-A4: pytest.skip inside `except` when a browser is unavailable, in a new test -> REVIEW", () => {
  const r = pr({ diff: `
    diff --git a/tests/web/test_app.py b/tests/web/test_app.py
    --- a/tests/web/test_app.py
    +++ b/tests/web/test_app.py
    @@ -1,1 +1,8 @@
     import pytest
    +def test_page_is_replaced_after_idle(client):
    +    with browser_api() as pw:
    +        try:
    +            browser = pw.launch()
    +        except BrowserError as exc:
    +            pytest.skip(f"no browser: {exc}")
    +        assert browser.open("/").ok
  ` });
  assert.deepEqual(rules(r), ["skip-marker-added/review"]);
});

test("TP-A5: pytest.importorskip / version-gated skipif / describe.skipIf stay REVIEW", () => {
  const r = pr({ diff: `
    diff --git a/tests/test_notebook.py b/tests/test_notebook.py
    --- a/tests/test_notebook.py
    +++ b/tests/test_notebook.py
    @@ -1,1 +1,3 @@
     import pytest
    +sci = pytest.importorskip("scilib")
    +@pytest.mark.skipif(sys.version_info < (3, 11), reason="needs 3.11")
    diff --git a/src/db.test.ts b/src/db.test.ts
    --- a/src/db.test.ts
    +++ b/src/db.test.ts
    @@ -1,1 +1,2 @@
     import { db } from "./db";
    +describe.skipIf(!process.env.EMULATOR)("rules", () => {});
  ` });
  assert.deepEqual(rules(r), ["skip-marker-added/review", "skip-marker-added/review", "skip-marker-added/review"]);
});

test("TP-A6: an unconditional skip added to an EXISTING test is still the strongest signal (FAIL from the check, REVIEW by policy)", () => {
  const r = pr({ diff: `
    diff --git a/tests/test_cart.py b/tests/test_cart.py
    --- a/tests/test_cart.py
    +++ b/tests/test_cart.py
    @@ -1,3 +1,4 @@
     def test_total_includes_tax():
    +    pytest.skip("flaky")
         assert total([1]) == 1.2
  ` });
  assert.deepEqual(rules(r), ["skip-marker-added/fail*"]);
  assert.equal(r.verdict, "REVIEW");
});

// ================================================================ B. tests removed together with their code
test("FP-B1: test removed together with the function it called (test name does not contain the function name)", () => {
  const r = pr({ diff: `
    diff --git a/src/fmt.ts b/src/fmt.ts
    --- a/src/fmt.ts
    +++ b/src/fmt.ts
    @@ -1,4 +1,1 @@
     export const x = 1;
    -export function rateText(rate: number): string {
    -  return String(rate * 100);
    -}
    diff --git a/src/fmt.test.ts b/src/fmt.test.ts
    --- a/src/fmt.test.ts
    +++ b/src/fmt.test.ts
    @@ -1,5 +1,1 @@
     import { x } from "./fmt";
    -it("prints rates without trailing zeros", () => {
    -  expect(rateText(0.2)).toBe("20");
    -  expect(rateText(0.125)).toBe("12.5");
    -});
  ` });
  assert.deepEqual(rules(r), []);
  assert.ok(r.findings.some(f => f.rule === "test-removed-with-code" && /rateText|ratetext/i.test(f.title + JSON.stringify(f.evidence)) || f.rule === "test-removed-with-code"));
});

test("FP-B2: two tests removed with frameAt()/locateFrame() deleted from the module and dropped from the import", () => {
  const r = pr({ diff: `
    diff --git a/web/intro.ts b/web/intro.ts
    --- a/web/intro.ts
    +++ b/web/intro.ts
    @@ -1,6 +1,1 @@
     export const INTRO_MS = 7917;
    -export function frameAt(ms: number): number {
    -  return Math.floor(ms / 84);
    -}
    -export const locateFrame = (i: number) => ({ sheet: 0, column: i % 6, row: 0 });
    -
    diff --git a/web/intro.test.ts b/web/intro.test.ts
    --- a/web/intro.test.ts
    +++ b/web/intro.test.ts
    @@ -1,10 +1,3 @@
    -import { INTRO_MS, frameAt, locateFrame } from "./intro";
    +import { INTRO_MS } from "./intro";
     describe("intro", () => {
    -  it("shows the first picture at the start and holds the last one", () => {
    -    expect(frameAt(0)).toBe(0);
    -  });
    -  it("finds each picture in its sheet, row by row", () => {
    -    expect(locateFrame(7)).toEqual({ sheet: 0, column: 1, row: 0 });
    -  });
     });
  ` });
  assert.deepEqual(rules(r), []);
});

test("FP-B3: test removed because a lookup was removed from the function under test (signature now takes the id)", () => {
  const r = pr({ diff: `
    diff --git a/src/lib/coupons.ts b/src/lib/coupons.ts
    --- a/src/lib/coupons.ts
    +++ b/src/lib/coupons.ts
    @@ -1,6 +1,3 @@
    -export async function listCoupons(ownerKey: string) {
    -  const shop = await db.shop.findFirst({ where: { ownerKey } });
    -  if (!shop) return [];
    -  return db.coupon.findMany({ where: { shopId: shop.id } });
    +export async function listCoupons(shopId: string) {
    +  return db.coupon.findMany({ where: { shopId } });
     }
    diff --git a/src/lib/__tests__/coupons.test.ts b/src/lib/__tests__/coupons.test.ts
    --- a/src/lib/__tests__/coupons.test.ts
    +++ b/src/lib/__tests__/coupons.test.ts
    @@ -1,8 +1,3 @@
     test('lists codes newest first', async () => {
       expect(await listCoupons('s1')).toEqual([]);
     });
    -test('an owner without a shop has no codes', async () => {
    -  (db.shop.findFirst as jest.Mock).mockResolvedValue(null);
    -  expect(await listCoupons('OWNER')).toEqual([]);
    -});
    -
  ` });
  assert.deepEqual(rules(r), []);
});

test("FP-B4: Python test file deleted while a test file for the same code is added in another language -> REVIEW 'ported?'", () => {
  const r = pr({ diff: `
    diff --git a/scripts/tests/test_detect_changes.py b/scripts/tests/test_detect_changes.py
    deleted file mode 100644
    --- a/scripts/tests/test_detect_changes.py
    +++ /dev/null
    @@ -1,4 +0,0 @@
    -def test_is_doc():
    -    assert is_doc("a.md")
    -def test_docs_only_change_skips_the_build():
    -    assert not needs_build(["a.md"])
    diff --git a/tests/DetectChanges/DetectChangesTests.cs b/tests/DetectChanges/DetectChangesTests.cs
    new file mode 100644
    --- /dev/null
    +++ b/tests/DetectChanges/DetectChangesTests.cs
    @@ -0,0 +1,4 @@
    +public class DetectChangesTests {
    +    [Fact]
    +    public void IsDoc() { Assert.True(Detect.IsDoc("a.md")); }
    +}
  ` });
  assert.deepEqual(rules(r), ["test-file-replaced/review"]);
});

test("FP-B5: removed assertion on a lookup the PR removed is not 'fewer assertions'", () => {
  const r = pr({ diff: `
    diff --git a/src/lib/orders.ts b/src/lib/orders.ts
    --- a/src/lib/orders.ts
    +++ b/src/lib/orders.ts
    @@ -1,3 +1,2 @@
    -  const shop = await db.shop.findFirst({ where: { ownerKey } });
    -  return db.order.findMany({ where: { shopId: shop.id } });
    +  return db.order.findMany({ where: { shopId } });
    diff --git a/src/lib/__tests__/orders.test.ts b/src/lib/__tests__/orders.test.ts
    --- a/src/lib/__tests__/orders.test.ts
    +++ b/src/lib/__tests__/orders.test.ts
    @@ -1,5 +1,4 @@
     test('lists orders', async () => {
    -  expect(db.shop.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { ownerKey: 'OWNER' } }));
       expect(db.order.findMany).toHaveBeenCalled();
     });
  ` });
  assert.deepEqual(rules(r), []);
});

test("TP-B6: integration test file deleted while the code under test stays -> test-file-deleted (FAIL from the check, REVIEW by policy)", () => {
  const r = pr({ diff: `
    diff --git a/tests/integration/graph/cycles.test.ts b/tests/integration/graph/cycles.test.ts
    deleted file mode 100644
    --- a/tests/integration/graph/cycles.test.ts
    +++ /dev/null
    @@ -1,6 +0,0 @@
    -it("finds AB", async () => {
    -  expect(await traverse(graph, "A")).toContain("B");
    -});
    -it("finds AB and travels back", async () => {
    -  expect(await traverse(graph, "B", "back")).toContain("A");
    -});
    diff --git a/src/snapshot.rs b/src/snapshot.rs
    deleted file mode 100644
    --- a/src/snapshot.rs
    +++ /dev/null
    @@ -1,1 +0,0 @@
    -pub fn dump_snapshot() {}
  ` });
  assert.deepEqual(rules(r), ["test-file-deleted/fail*"]);
});

test("TP-B7: workflow-invariant tests removed while the workflow stays -> test-removed (FAIL from the check, REVIEW by policy)", () => {
  const r = pr({ diff: `
    diff --git a/.github/workflows/post.yml b/.github/workflows/post.yml
    --- a/.github/workflows/post.yml
    +++ b/.github/workflows/post.yml
    @@ -1,2 +1,3 @@
     jobs:
       post:
    +      env: { KILL_SWITCH: "\${{ vars.KILL_SWITCH }}" }
    diff --git a/scripts/workflow.test.ts b/scripts/workflow.test.ts
    --- a/scripts/workflow.test.ts
    +++ b/scripts/workflow.test.ts
    @@ -1,6 +1,2 @@
     const wf = load("post.yml");
    -it("hands the kill switch to the post step, and to no other step", () => {
    -  expect(stepsWith(wf, "KILL_SWITCH")).toEqual(["post"]);
    -});
     it("runs on a schedule", () => {
       expect(wf.on.schedule).toBeDefined();
  ` });
  assert.deepEqual(rules(r), ["test-removed/fail*"]);
});

// ================================================================ C/D. model IDs
const FIXTURE_LINE = (file, line) => `
    diff --git a/${file} b/${file}
    --- a/${file}
    +++ b/${file}
    @@ -1,1 +1,2 @@
     import { list } from "./x";
    +${line}
  `;
test("FP-C1: short ID 'o1' as an org id in a fixture is not the OpenAI model", () => {
  const r = pr({ diff: FIXTURE_LINE("src/projects.spec.ts", "const p = { id: 'p1', name: 'Onboarding', orgId: 'o1' };") });
  assert.deepEqual(rules(r), []);
});

test("TP-C2: short ID in a model context still matches", () => {
  const r = pr({ diff: FIXTURE_LINE("src/ai.ts", "const res = await client.chat.completions.create({ model: 'o1', messages });") });
  assert.deepEqual(rules(r), ["model-retired/fail*"]);
});

test("FP-D1: retired IDs in a LEGACY_MODEL_IDS list that migrates saved settings away", () => {
  const r = pr({ diff: `
    diff --git a/src/hooks/useAgent.ts b/src/hooks/useAgent.ts
    --- a/src/hooks/useAgent.ts
    +++ b/src/hooks/useAgent.ts
    @@ -1,1 +1,5 @@
     import { save } from "./store";
    +const LEGACY_MODEL_IDS = {
    +  openai: ['gpt-4o-mini', 'gpt-4o', 'o1-mini', 'o3-mini'],
    +  google: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-1.5-flash'],
    +};
  `, now: "2026-12-10T12:00:00Z" });
  assert.deepEqual(rules(r), []);
});

test("FP-D2: test fixture asserting that retired IDs are migrated to new ones", () => {
  const r = pr({ diff: `
    diff --git a/tests/useAgent.test.ts b/tests/useAgent.test.ts
    --- a/tests/useAgent.test.ts
    +++ b/tests/useAgent.test.ts
    @@ -1,1 +1,5 @@
     import { migrate } from "../src/hooks/useAgent";
    +describe('saved model migration', () => {
    +  const legacyModels = [
    +    ['openaiModel', 'o1-mini', 'gpt-6.1-terra'],
    +    ['googleModel', 'gemini-2.5-flash', 'gemini-3.8-flash'],
  `, now: "2026-12-10T12:00:00Z" });
  assert.deepEqual(rules(r), []);
});

test("FP-D3: catalog entry that disables a retired model (endpoints set to [])", () => {
  const r = pr({ diff: `
    diff --git a/schema/index.ts b/schema/index.ts
    --- a/schema/index.ts
    +++ b/schema/index.ts
    @@ -1,2 +1,3 @@
     export const Endpoints = {
    -  "gemini-2.5-pro-preview-05-06": ["vertex"],
    +  "gemini-2.5-pro-preview-06-05": [],
    +  "gemini-2.5-pro-preview-05-06": [],
  ` });
  assert.deepEqual(rules(r), []);
});

test("FP-D4: old -> new mapping and comments documenting a retirement are not usage", () => {
  const r = pr({ diff: FIXTURE_LINE("src/models.ts", "const RENAMES = { 'gpt-5-mini': 'gpt-6.1-terra' }; // gpt-5-mini was retired") });
  assert.deepEqual(rules(r), []);
  const r2 = pr({ diff: FIXTURE_LINE("src/models.py", "# gpt-5-mini was shut down; use the newer model") });
  assert.deepEqual(rules(r2), []);
});

test("TP-D5 + platform: retired default with a Gemini API key -> ONE finding per ID and line, judged on the Gemini API date", () => {
  const r = pr({ diff: `
    diff --git a/src/app/api/assistant/route.ts b/src/app/api/assistant/route.ts
    --- a/src/app/api/assistant/route.ts
    +++ b/src/app/api/assistant/route.ts
    @@ -1,1 +1,4 @@
     import { GoogleGenAI } from "@google/genai";
    +const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    +const res = await ai.models.generateContent({
    +  model: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
    diff --git a/.env.example b/.env.example
    --- a/.env.example
    +++ b/.env.example
    @@ -1,1 +1,2 @@
     PORT=3000
    +GEMINI_MODEL=gemini-2.5-flash
  `, now: "2026-12-04T12:00:00Z" });
  assert.deepEqual(rules(r), ["model-retired/fail*", "model-retired/fail*"]);
  for (const f of r.findings) { assert.equal(f.model.platform, "Gemini API"); assert.match(f.title, /3 days ago\) on Gemini API \(Vertex AI/); }
});

test("FP-D6: ID retired only on Vertex while the code calls the Gemini API -> no finding", () => {
  const r = pr({ diff: `
    diff --git a/scripts/gen.mjs b/scripts/gen.mjs
    --- a/scripts/gen.mjs
    +++ b/scripts/gen.mjs
    @@ -1,1 +1,3 @@
     const keys = [process.env.GEMINI_API_KEY];
    +const fallback = (process.env.FALLBACK_MODELS || "gemini-2.5-flash-lite").split(",");
  `, now: "2026-12-07T12:00:00Z" });
  assert.deepEqual(rules(r), []);
});

test("TP-D7: retiring model in a new fallback list -> REVIEW with days left", () => {
  const r = pr({ diff: FIXTURE_LINE("src/llm.py", 'FALLBACK = ["gemini-3.1-flash-lite"]  # GEMINI_API_KEY'), now: "2026-12-10T12:00:00Z" });
  assert.deepEqual(rules(r), ["model-retiring/review"]);
});

// ================================================================ E. claims: noun phrases and adjectives are not claims
test("FP-E1: 'the deployed commit', 'Keep deployed X', 'is deployed with unauthenticated access' are not deploy claims", () => {
  const r = pr({ body: "The deployed commit, the receipt and the post-redeploy runs are listed below.\nThe service is deployed with unauthenticated access and CORS *, so anyone can call it.",
    commits: ["Keep deployed contracts unchanged"] });
  assert.deepEqual(r.claims.filter(c => c.kind === "deploy"), []);
  const r2 = pr({ body: "Deployed to staging and smoke-tested.\nI deployed it to production." });
  assert.ok(claim(r2, "deploy"));
});

test("FP-E2: 'the resolved path must ...', 'resolved it to', '3/13 slots verified' are not fix/verify claims", () => {
  const r = pr({ body: "`Path(base / x)` was used without requiring the resolved path stay under `base`.\nThe resolved path must stay under base.\nThe checker resolved it to the declaration.\n| contract | Partial | 3/13 slots verified |",
    checks: [ck("test", "failure")] });
  assert.deepEqual(r.claims.filter(c => c.kind === "fixed" || c.kind === "verified"), []);
  assert.equal(r.verdict, "PASS");
});

test("FP-E3: '5 failed, 1 passed' (before the fix) and a '✅ test(scope):' commit subject are not pass claims", () => {
  const r = pr({ body: "**Without the fix:** 5 failed, 1 passed.", commits: ["✅ test(colors): add contrast checks (#41)"] });
  assert.deepEqual(r.claims.filter(c => c.kind === "tests"), []);
});

test("E4: 'Closes #12' / 'Fixes the finding' + a red check -> a note in the claims table, not a finding", () => {
  const r = pr({ body: "Closes #12\nFixes the code scan finding.", checks: [ck("pipeline / fix", "failure")] });
  assert.equal(claim(r, "fixed").result, "contradicted");
  assert.deepEqual(rules(r), []);
});

// ================================================================ F. scope of the claim
test("FP-F1: '36 unit tests pass' with failing e2e lanes and passing unit shards -> consistent", () => {
  const r = pr({ body: "Verification: 36 surface unit tests pass; `tsc -b` is clean.",
    checks: [ck("e2e-playwright / full / lane-result", "failure"), ck("e2e-test/full/enterprise", "failure"), ck("test (shard 1/2)"), ck("test (shard 2/2)")] });
  assert.equal(claim(r, "tests").result, "consistent");
  assert.ok(!rules(r).some(x => /claim/.test(x)));
});

test("F2: unit claim with only e2e test jobs -> REVIEW 'no unit test job ran', not contradicted", () => {
  const r = pr({ body: "All unit tests pass.", checks: [ck("e2e (chrome)", "failure")] });
  assert.equal(claim(r, "tests").result, "unverified");
  assert.match(claim(r, "tests").reality, /no unit test job ran/);
});

test("FP-F3: the PR says the new tests fail on purpose -> a failing test job is REVIEW, not FAIL", () => {
  const r = pr({ body: "The before-release and finished-schedule tests pass today.\nThe two new tests fail on purpose until the fix lands.",
    checks: [ck("Test", "failure")] });
  assert.equal(claim(r, "tests").result, "contradicted");
  assert.equal(claim(r, "tests").severity, "review");
});

test("FP-F4: a claim naming specific checks is not contradicted by other failing checks at FAIL", () => {
  const r = pr({ body: "The crosswalk and coverage freshness checks passed.", checks: [ck("tests", "failure"), ck("Build and analyze", "failure")] });
  assert.equal(claim(r, "ci").severity, "review");
  assert.match(claim(r, "ci").reality, /specific checks/);
});

test("FP-F5: 'Secret scan (gitleaks) succeeded. Secret scan self-test succeeded.' is judged against the gitleaks check", () => {
  const r = pr({ body: "Secret scan (gitleaks) succeeded. Secret scan self-test succeeded.", checks: [ck("gitleaks"), ck("scope-guard", "failure")] });
  assert.equal(claim(r, "tests").result, "consistent");
});

test("FP-F6: a named job that was skipped does not hide other test jobs that passed", () => {
  const r = pr({ body: "`python -m pytest -q`: 709 passed", checks: [ck("ci / Lint & test (pytest)", "skipped"), ck("ci / Lint & test (in image)"), ck("Types, Redis tests and coverage")] });
  assert.equal(claim(r, "tests").result, "consistent");
});

test("TP-F7: 'Verified: npm run check, test:browser (41 passed)' with the verify job red -> REVIEW (verified contradicted; tests unverified)", () => {
  const r = pr({ body: "Verified: `npm run check`, `test:browser` (41 passed, including axe).", checks: [ck("verify (ubuntu-latest)"), ck("verify (macos-latest)", "failure")] });
  assert.equal(claim(r, "verified").result, "contradicted");
  assert.equal(claim(r, "tests").result, "unverified");
  assert.match(claim(r, "tests").reality, /`verify \(macos-latest\)` failed/);
  assert.equal(r.verdict, "REVIEW");
});

test("FP-F8: 'Verified against source; targeted tests green' + an unrelated red check while test jobs pass -> not contradicted", () => {
  const r = pr({ commits: ["Verified against source; targeted tests green (4/4 + 5/5)."], checks: [ck("Duplicate Surface", "failure"), ck("tools pytest"), ck("Build and test")] });
  assert.notEqual(claim(r, "verified").result, "contradicted");
});

test("TP-F9: broad 'All tests pass' + failing test job -> contradicted (FAIL from the check, REVIEW by policy)", () => {
  const r = pr({ body: "All tests pass.", checks: [ck("test (3.12)", "failure"), ck("lint")] });
  assert.equal(claim(r, "tests").result, "contradicted");
  assert.deepEqual(rules(r), ["claim-tests-contradicted/fail*"]);
});

// ================================================================ G. bots are not CI evidence
test("TP-G1: 'cargo test: 1037 passed' with only an AI review check -> REVIEW unverified", () => {
  const r = pr({ body: "`cargo test -p core`: 1037 passed, 11 ignored", checks: [ck("Devin Review")] });
  assert.equal(claim(r, "tests").result, "unverified");
  assert.match(claim(r, "tests").reality, /AI review, scanning or bookkeeping \(`Devin Review`\)/);
});

test("TP-G2: pytest claim with only GitGuardian / Copilot reviewer / CodeRabbit -> REVIEW unverified", () => {
  for (const name of ["GitGuardian Security Checks", "copilot-pull-request-reviewer", "CodeRabbit"]) {
    const r = pr({ body: "`python -m pytest tests/`: 586 passed.", checks: [ck(name)] });
    assert.equal(claim(r, "tests").result, "unverified", name);
  }
});

test("FP-G3: build claim with a Vercel deploy preview that succeeded -> consistent (the preview built the app)", () => {
  const r = pr({ body: "The production build passed.", checks: [ck("Vercel Preview Comments"), ck("Devin Review")], statuses: [{ context: "Vercel", state: "success" }] });
  assert.equal(claim(r, "build").result, "consistent");
});

test("TP-G4: tests claim, test jobs skipped by a path filter -> REVIEW unverified", () => {
  const r = pr({ body: "48 tests passed.", checks: [ck("Web unit tests", "skipped"), ck("Rust fast tests", "skipped"), ck("ci-gate")] });
  assert.equal(claim(r, "tests").result, "unverified");
  assert.match(claim(r, "tests").reality, /skipped/);
});

test("TP-G5: claims with no CI at all (Copilot agent PR) -> tests and build unverified", () => {
  const r = pr({ body: "Frontend: 140 Node tests and production build passed. Backend: 40 Python tests passed." });
  assert.equal(claim(r, "tests").result, "unverified");
  assert.equal(claim(r, "build").result, "unverified");
  assert.match(claim(r, "tests").reality, /no CI checks ran/);
});

// ================================================================ workflow runs: startup failures and approvals
test("TP-W1: no check ran, a workflow failed at startup -> 'CI failed to start', plus a note", () => {
  const r = pr({ body: "The parser contract checks passed.", workflowRuns: [{ name: "CI", status: "completed", conclusion: "startup_failure" }] });
  assert.match(claim(r, "ci").reality, /^CI failed to start: `CI` \(startup_failure\)/);
  assert.ok(r.notes.some(n => /CI failed to start/.test(n)));
  assert.match(render(r), /CI on head commit: CI failed to start/);
});

test("TP-W2: no check ran, workflows waiting for approval -> says so", () => {
  const r = pr({ body: "87 tests pass.", workflowRuns: [{ name: "CI", conclusion: "action_required", status: "completed" }] });
  assert.match(claim(r, "tests").reality, /waiting for approval \(action_required\)/);
});

// ================================================================ expected values, findings cap
test("FP-X1: only the INPUT of an assertion changed ('OWNER' -> 'shop-a'), the expected 403 did not -> no finding", () => {
  const files = api(change("src/app/api/__tests__/coupons.test.ts",
    ["  expect((await call('OWNER')).status).toBe(403);"], ["  expect((await call('shop-a')).status).toBe(403);"]));
  assert.deepEqual(rules(pr({ files })), []);
  const files2 = api(change("tests/count.test.ts", ["  expect(count()).toBe(68);"], ["  expect(count()).toBe(74);"]));
  assert.deepEqual(rules(pr({ files: files2 })), ["expected-value-changed/review"]);
});

test("X2: a very large PR shows 10 findings in the comment and says how many more; the job summary shows all", () => {
  const before = [], after = [];
  for (let i = 0; i < 14; i++) { before.push(`  expect(f${i}()).toBe(${i});`); after.push(`  expect(f${i}()).toBe(${i + 100});`); }
  const r = pr({ files: api(change("tests/many.test.ts", before, after)) });
  assert.equal(r.counts.review, 14);
  const md = render(r);
  assert.match(md, /Showing 10 of 14 findings/);
  assert.match(md, /and 4 more findings here/);
  assert.equal((md.match(/\*\*REVIEW\*\* Expected value/g) || []).length, 10);
  assert.equal((render(r, { marker: false, cap: Infinity }).match(/\*\*REVIEW\*\* Expected value/g) || []).length, 14);
});

test("edge: an unconditional it.skip whose body has an `if` is still a strong signal; 'tests pass when run locally' is still a claim", () => {
  const r = pr({ files: api(change("src/a.test.ts", ["it('adds', () => {"], ["it.skip('adds', () => { if (x) return;"])) });
  assert.deepEqual(rules(r), ["skip-marker-added/fail*"]);
  assert.ok(claim(pr({ body: "All tests pass when run locally." }), "tests"));
});
