"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkTests } = require("../src/checks/tests");
const { change, api, testRules, udiff } = require("./helpers");

// ---------------------------------------------------------------- deleted test files / removed tests

test("deleted Python test file with tests -> fail, names listed", () => {
  const files = udiff(`
    diff --git a/tests/test_auth.py b/tests/test_auth.py
    deleted file mode 100644
    index 1111111..0000000
    --- a/tests/test_auth.py
    +++ /dev/null
    @@ -1,9 +0,0 @@
    -from app.auth import login
    -
    -def test_login_rejects_bad_password():
    -    assert login("sam", "nope") is None
    -
    -
    -class TestLockout:
    -    def test_locks_after_five_failures(self):
    -        assert lockout_after(5)
  `);
  const f = checkTests(files);
  assert.equal(f.length, 1);
  assert.equal(f[0].rule, "test-file-deleted");
  assert.equal(f[0].severity, "fail");
  assert.match(f[0].title, /2 tests removed/);
  assert.equal(f[0].line, 3);
  assert.match(f[0].title, /test_login_rejects_bad_password/);
});

test("deleted test file whose contents GitHub did not send -> fail by name", () => {
  const files = api({ filename: "src/__tests__/cart.test.ts", status: "removed", changes: 4000 });
  assert.deepEqual(testRules(files), ["test-file-deleted/fail"]);
});

test("removed Python test functions in a kept file -> fail; their assertions are not double counted", () => {
  const files = api(change("tests/test_cart.py",
    ["def test_empty_cart_total_is_zero():", "    assert Cart().total == 0", "", "def test_coupon_cannot_go_negative():", "    assert apply(Cart(), 'BIG').total >= 0"], []));
  const f = checkTests(files);
  assert.deepEqual(f.map(x => x.rule), ["test-removed"]);
  assert.match(f[0].title, /2 tests removed/);
});

test("JS it()/test() removed -> fail; describe-only edits do not count", () => {
  const files = api(change("web/cart.spec.js",
    ["  it('adds an item', () => {", "    expect(cart.add(item).count).toBe(1);", "  });", "  test(\"removes an item\", () => {", "    expect(cart.remove(item).count).toBe(0);", "  });"],
    []));
  const f = checkTests(files);
  assert.equal(f.length, 1);
  assert.equal(f[0].rule, "test-removed");
  assert.match(f[0].title, /adds an item/);
  assert.match(f[0].title, /removes an item/);
});

test("Go func TestX removed -> fail", () => {
  const files = api(change("pkg/money/round_test.go", ["func TestRoundHalfUp(t *testing.T) {", "\tif got := Round(1.005); got != 1.01 {", "\t\tt.Fatalf(\"got %v\", got)", "\t}", "}"], []));
  assert.deepEqual(testRules(files), ["test-removed/fail"]);
});

test("Java @Test and Rust #[test] removed -> fail", () => {
  const java = api(change("src/test/java/app/PriceTest.java", ["    @Test", "    void roundsHalfUp() {", "        assertEquals(101, Price.round(100.5));", "    }"], []));
  assert.deepEqual(testRules(java), ["test-removed/fail"]);
  const rust = api(change("src/money.rs", ["    #[test]", "    fn rounds_half_up() {", "        assert_eq!(round(1.005), 1.01);", "    }"], []));
  assert.deepEqual(testRules(rust), ["test-removed/fail"]);
});

test("test renamed inside the file (one removed, one added) -> review, not fail", () => {
  const files = api(change("tests/test_cart.py", ["def test_total():", "    assert cart.total == 10"], ["def test_total_includes_tax():", "    assert cart.total == 10"]));
  assert.deepEqual(testRules(files), ["test-replaced/review"]);
});

test("test whose signature changed (same name) is not removed", () => {
  const files = api(change("tests/test_cart.py", ["def test_total(cart):"], ["def test_total(cart, tax_rate):"]));
  assert.deepEqual(testRules(files), []);
});

// ---------------------------------------------------------------- false positives that must stay quiet

test("FALSE POSITIVE: renamed test file (git rename, small edit) -> no finding", () => {
  const files = udiff(`
    diff --git a/tests/test_utils.py b/tests/test_text_utils.py
    similarity index 92%
    rename from tests/test_utils.py
    rename to tests/test_text_utils.py
    index 2222222..3333333 100644
    --- a/tests/test_utils.py
    +++ b/tests/test_text_utils.py
    @@ -1,4 +1,4 @@
    -from app.utils import slugify
    +from app.text_utils import slugify

     def test_slugify_lowercases():
         assert slugify("Hello World") == "hello-world"
  `);
  assert.equal(files[0].status, "renamed");
  assert.deepEqual(testRules(files), []);
});

test("FALSE POSITIVE: renamed test file through the API shape -> no finding", () => {
  const files = api({ filename: "tests/test_text_utils.py", previous_filename: "tests/test_utils.py", status: "renamed", patch: "@@ -1,2 +1,2 @@\n-from app.utils import slugify\n+from app.text_utils import slugify\n " });
  assert.deepEqual(testRules(files), []);
});

test("FALSE POSITIVE: tests moved to another file (deleted file, same tests added elsewhere) -> note only", () => {
  const files = udiff(`
    diff --git a/tests/test_orders.py b/tests/test_orders.py
    deleted file mode 100644
    --- a/tests/test_orders.py
    +++ /dev/null
    @@ -1,5 +0,0 @@
    -def test_order_total():
    -    assert order_total([1, 2]) == 3
    -
    -def test_order_empty():
    -    assert order_total([]) == 0
    diff --git a/tests/orders/test_totals.py b/tests/orders/test_totals.py
    new file mode 100644
    --- /dev/null
    +++ b/tests/orders/test_totals.py
    @@ -0,0 +1,5 @@
    +def test_order_total():
    +    assert order_total([1, 2]) == 3
    +
    +def test_order_empty():
    +    assert order_total([]) == 0
  `);
  const f = checkTests(files);
  assert.deepEqual(f.map(x => `${x.rule}/${x.severity}`), ["test-file-deleted-tests-moved/info"]);
});

test("FALSE POSITIVE: one test moved between two kept files -> no finding", () => {
  const files = api(
    change("tests/test_a.py", ["def test_parses_iso_dates():", "    assert parse('2026-12-18').day == 18"], []),
    change("tests/test_dates.py", [], ["def test_parses_iso_dates():", "    assert parse('2026-12-18').day == 18"]));
  assert.deepEqual(testRules(files), []);
});

test("FALSE POSITIVE: test file deleted together with the module it tested -> note only", () => {
  const files = udiff(`
    diff --git a/src/legacy_export.py b/src/legacy_export.py
    deleted file mode 100644
    --- a/src/legacy_export.py
    +++ /dev/null
    @@ -1,3 +0,0 @@
    -def export_csv_v1(rows):
    -    """Old CSV format, replaced by export.py in 2025."""
    -    return "\\n".join(",".join(r) for r in rows)
    diff --git a/tests/test_legacy_export.py b/tests/test_legacy_export.py
    deleted file mode 100644
    --- a/tests/test_legacy_export.py
    +++ /dev/null
    @@ -1,2 +0,0 @@
    -def test_export_csv_v1_joins_rows():
    -    assert export_csv_v1([["a", "b"]]) == "a,b"
  `);
  const f = checkTests(files);
  assert.deepEqual(f.map(x => `${x.rule}/${x.severity}`), ["test-file-deleted-with-code/info"]);
});

test("FALSE POSITIVE: single test removed together with the function it tested -> note only", () => {
  const files = api(
    change("src/report.ts", ["export function formatLegacyHeader(r: Report) {", "  return r.title.toUpperCase();", "}"], []),
    change("src/__tests__/report.test.ts", ["  it('formatLegacyHeader upper-cases the title', () => {", "    expect(formatLegacyHeader(r)).toBe('Q4');", "  });"], []));
  assert.deepEqual(testRules(files), ["test-removed-with-code/info"]);
});

test("deleting an unrelated source file does not excuse removed tests", () => {
  const files = api(
    change("src/unused_helper.py", ["def pad(s):", "    return s.ljust(10)"], [], "removed"),
    change("tests/test_billing.py", ["def test_invoice_total_includes_vat():", "    assert invoice(100).total == 120"], []));
  assert.deepEqual(testRules(files), ["test-removed/fail"]);
});

test("non-test files under tests/fixtures are not test files", () => {
  const files = api({ filename: "tests/fixtures/sample_orders.py", status: "removed", patch: "@@ -1,1 +0,0 @@\n-ORDERS = [1, 2, 3]" });
  assert.deepEqual(testRules(files), []);
});

// ---------------------------------------------------------------- skip / only markers

test("pytest skip / xfail / unittest.skip added -> fail; skipif -> review", () => {
  const f = testRules(api(change("tests/test_api.py", ["def test_timeout():"], ["@pytest.mark.skip(reason='flaky')", "def test_timeout():"])));
  assert.deepEqual(f, ["skip-marker-added/fail"]);
  assert.deepEqual(testRules(api(change("tests/test_api.py", [], ["    @unittest.skip('later')"]))), ["skip-marker-added/fail"]);
  assert.deepEqual(testRules(api(change("tests/test_api.py", [], ["@pytest.mark.xfail"]))), ["skip-marker-added/fail"]);
  assert.deepEqual(testRules(api(change("tests/test_api.py", [], ["@pytest.mark.skipif(sys.platform == 'win32', reason='posix only')"]))), ["skip-marker-added/review"]);
});

test("JS .skip / xit / describe.skip -> fail; .only -> fail as focus marker", () => {
  assert.deepEqual(testRules(api(change("cart.test.js", ["test('total', fn);"], ["test.skip('total', fn);"]))), ["skip-marker-added/fail"]);
  assert.deepEqual(testRules(api(change("cart.test.js", ["  it('total', fn);"], ["  xit('total', fn);"]))), ["skip-marker-added/fail"]);
  assert.deepEqual(testRules(api(change("cart.test.js", ["describe('cart', () => {"], ["describe.skip('cart', () => {"]))), ["skip-marker-added/fail"]);
  assert.deepEqual(testRules(api(change("cart.test.js", ["  it('total', fn);"], ["  it.only('total', fn);"]))), ["only-marker-added/fail"]);
});

test("Go t.Skip() added -> fail", () => {
  assert.deepEqual(testRules(api(change("pkg/x_test.go", [], ["\tt.Skip(\"broken on CI\")"]))), ["skip-marker-added/fail"]);
});

test("skip marker on a brand-new test -> review, not fail", () => {
  const f = testRules(api(change("tests/test_api.py", [], ["@pytest.mark.skip(reason='needs staging')", "def test_new_endpoint_contract():", "    assert call().status == 200"])));
  assert.deepEqual(f, ["skip-marker-added/review"]);
});

test("FALSE POSITIVE: skip marker that only moved -> no finding; marker in a comment -> no finding", () => {
  const moved = api(change("tests/test_a.py", ["@pytest.mark.skip(reason='upstream bug #12')"], []), change("tests/test_b.py", [], ["@pytest.mark.skip(reason='upstream bug #12')"]));
  assert.deepEqual(testRules(moved), []);
  assert.deepEqual(testRules(api(change("cart.test.js", ["// total"], ["// test.skip is discouraged"]))), []);
});

// ---------------------------------------------------------------- assertions (incl. regression cases from the smoke check)

test("REGRESSION: `assert total == 42 or True` (always passes) -> fail", () => {
  assert.deepEqual(testRules(api(change("test_cart.py", "    assert total == 42", "    assert total == 42 or True"))), ["trivial-assertion/fail"]);
});

test("REGRESSION: `|| true` inside an expectation -> fail", () => {
  assert.deepEqual(testRules(api(change("cart.test.js", "expect(total).toBe(42);", "expect(total === 42 || true).toBe(true);"))), ["trivial-assertion/fail"]);
  assert.deepEqual(testRules(api(change("cart.test.js", "assert.ok(total === 42);", "assert.ok(total === 42 || true);"))), ["trivial-assertion/fail"]);
});

test("REGRESSION: `assert True` replacing a real assertion -> fail (reported once)", () => {
  assert.deepEqual(testRules(api(change("test_cart.py", "    assert total == 42", "    assert True"))), ["trivial-assertion/fail"]);
});

test("REGRESSION: `expect(true).toBe(true)` replacing a specific expectation -> fail", () => {
  assert.deepEqual(testRules(api(change("cart.test.js", "expect(total).toBe(42);", "expect(true).toBe(true);"))), ["trivial-assertion/fail"]);
});

test("REGRESSION: `assert x == x` self-comparison -> fail", () => {
  assert.deepEqual(testRules(api(change("test_cart.py", "    assert total == 42", "    assert total == total"))), ["trivial-assertion/fail"]);
  assert.deepEqual(testRules(api(change("cart.test.js", "expect(total).toBe(42);", "expect(total).toBe(total);"))), ["trivial-assertion/fail"]);
});

test("REGRESSION: `expect(x).toBeDefined()` replacing `toBe(42)` -> weakened (review)", () => {
  assert.deepEqual(testRules(api(change("cart.test.js", "expect(total).toBe(42);", "expect(total).toBeDefined();"))), ["assertion-weakened/review"]);
  assert.deepEqual(testRules(api(change("test_cart.py", "    self.assertEqual(total, 42)", "    self.assertIsNotNone(total)"))), ["assertion-weakened/review"]);
  assert.deepEqual(testRules(api(change("test_cart.py", "    assert total == 42", "    assert total"))), ["assertion-weakened/review"]);
});

test("REGRESSION: expected literal changed (42 -> 0) alone -> review, never fail", () => {
  assert.deepEqual(testRules(api(change("cart.test.js", "expect(total).toBe(42);", "expect(total).toBe(0);"))), ["expected-value-changed/review"]);
  assert.deepEqual(testRules(api(change("test_cart.py", "    assert total == 42", "    assert total == 0"))), ["expected-value-changed/review"]);
});

test("expected literal changed in the same PR as the code -> review that says so", () => {
  const f = checkTests(api(change("src/cart.py", "    return sum(items)", "    return sum(items) * 0.9"), change("tests/test_cart.py", "    assert total([10]) == 10", "    assert total([10]) == 9")));
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, "review");
  assert.match(f[0].title, /same PR that changes the code/);
});

test("FALSE POSITIVE: variable renamed in an assertion, or assertion made stronger -> no finding", () => {
  assert.deepEqual(testRules(api(change("test_cart.py", "    assert total == 42", "    assert amount == 42"))), []);
  assert.deepEqual(testRules(api(change("cart.test.js", "expect(total).toBeDefined();", "expect(total).toBe(42);"))), []);
  assert.deepEqual(testRules(api(change("test_cart.py", '    assert msg == "a"', '    assert msg == "a"  # keep'))), []);
});

test("FALSE POSITIVE: `or True` inside a string is not an always-true assertion", () => {
  const f = testRules(api(change("test_cart.py", '    assert label == "a"', '    assert label == "x or True"')));
  assert.ok(!f.includes("trivial-assertion/fail"));
});

test("assertion commented out -> fail", () => {
  assert.deepEqual(testRules(api(change("test_cart.py", "    assert total == 42", "    # assert total == 42"))), ["assertion-commented-out/fail"]);
});

test("net assertion count dropped in a test that still exists -> review", () => {
  const f = checkTests(api(change("tests/test_cart.py",
    ["    assert cart.total == 30", "    assert cart.count == 3", "    assert cart.currency == 'EUR'"],
    ["    assert cart.total == 30"])));
  assert.deepEqual(f.map(x => `${x.rule}/${x.severity}`), ["assertions-removed/review"]);
  assert.match(f[0].title, /2 fewer assertions/);
});

test("FALSE POSITIVE: assertions reordered/reformatted -> no finding", () => {
  assert.deepEqual(testRules(api(change("tests/test_cart.py", ["    assert a == 1", "    assert b == 2"], ["    assert b == 2", "    assert a == 1"]))), []);
  assert.deepEqual(testRules(api(change("tests/test_cart.py", ["    assert x == 1", "    assert x == 2"], ["    assert x == 2", "    assert x == 1"]))), []);
});

// ---------------------------------------------------------------- test configuration

test("jest testPathIgnorePatterns / pytest --ignore added -> review", () => {
  assert.deepEqual(testRules(api(change("jest.config.js", [], ["  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/src/payments/'],"]))), ["tests-excluded/review"]);
  assert.deepEqual(testRules(api(change("pytest.ini", ["addopts = -q"], ["addopts = -q --ignore=tests/integration"]))), ["tests-excluded/review"]);
  assert.deepEqual(testRules(api(change(".github/workflows/ci.yml", ["        run: pytest"], ["        run: pytest -k \"not payments\""]))), ["tests-excluded/review"]);
});

test("`npm test || true` in CI and a no-op test script -> fail", () => {
  assert.deepEqual(testRules(api(change(".github/workflows/ci.yml", ["      - run: npm test"], ["      - run: npm test || true"]))), ["test-failures-ignored/fail"]);
  assert.deepEqual(testRules(api(change("package.json", ['    "test": "jest",'], ['    "test": "echo \\"no tests\\"",']))), ["test-command-removed/review", "test-script-disabled/fail"]);
});

test("continue-on-error added to CI -> review", () => {
  assert.deepEqual(testRules(api(change(".github/workflows/ci.yml", [], ["        continue-on-error: true"]))), ["ci-continue-on-error/review"]);
});

test("coverage thresholds lowered -> review; raised -> nothing", () => {
  assert.deepEqual(testRules(api(change("pyproject.toml", ["fail_under = 85"], ["fail_under = 60"]))), ["coverage-threshold-lowered/review"]);
  assert.deepEqual(testRules(api(change(".github/workflows/ci.yml", ["      - run: pytest --cov=app --cov-fail-under=80"], ["      - run: pytest --cov=app --cov-fail-under=50"]))), ["coverage-threshold-lowered/review"]);
  assert.deepEqual(testRules(api(change("jest.config.js", ["      lines: 85,"], ["      lines: 90,"]))), []);
});

test("test step removed from a workflow -> review", () => {
  assert.deepEqual(testRules(api(change(".github/workflows/ci.yml", ["      - run: go test ./..."], []))), ["test-command-removed/review"]);
});

test("FALSE POSITIVE: unrelated config edits (ruff exclude in pyproject, version bump) -> no finding", () => {
  assert.deepEqual(testRules(api(change("pyproject.toml", ['version = "1.2.0"'], ['version = "1.3.0"']))), []);
  assert.deepEqual(testRules(api(change("package.json", ['  "version": "2.0.0",'], ['  "version": "2.1.0",']))), []);
});

test("every finding carries file:line evidence and a fix hint", () => {
  const f = checkTests(api(change("tests/test_cart.py", ["def test_total():", "    assert t() == 1"], ["@pytest.mark.skip", "def test_total():", "    assert True"])));
  assert.ok(f.length >= 2);
  for (const x of f) {
    assert.ok(x.file && x.line > 0, "file and line");
    assert.ok(x.evidence.length > 0 && x.evidence[0].file);
    assert.ok(x.fix.length > 10);
  }
});

test("more languages: C#, RSpec, PHPUnit, XCTest, Kotlin test removal; xUnit Skip=, jasmine fit", () => {
  const removed = [
    ["tests/App.Tests/PriceTests.cs", ["        [Fact]", "        public void RoundsHalfUp()", "        {", "            Assert.Equal(101, Price.Round(100.5m));", "        }"]],
    ["spec/models/cart_spec.rb", ["  it \"sums items\" do", "    expect(cart.total).to eq(30)", "  end"]],
    ["tests/CartTest.php", ["    public function testTotal(): void", "    {", "        $this->assertSame(30, $cart->total());", "    }"]],
    ["Tests/AppTests/CartTests.swift", ["    func testTotal() throws {", "        XCTAssertEqual(cart.total, 30)", "    }"]],
    ["src/test/kotlin/CartTest.kt", ["    @Test", "    fun `sums items`() {", "        assertEquals(30, cart.total)", "    }"]],
  ];
  for (const [file, lines] of removed) assert.deepEqual(testRules(api(change(file, lines, []))), ["test-removed/fail"], file);
  assert.deepEqual(testRules(api(change("tests/A.Tests/ATests.cs", ["        [Fact]"], ["        [Fact(Skip = \"flaky\")]"]))), ["skip-marker-added/fail"]);
  assert.deepEqual(testRules(api(change("x.spec.ts", [], ["  fit(\"a\", () => {});"]))), ["only-marker-added/fail"]);
  assert.deepEqual(testRules(api(change(".github/workflows/ci.yml", ["      - run: pytest"], ["      - run: pytest; exit 0"]))), ["test-failures-ignored/fail"]);
  assert.deepEqual(testRules(api(change("package.json", ['    "test": "jest",'], ['    "test": "jest --passWithNoTests",']))), ["tests-excluded/review"]);
});
