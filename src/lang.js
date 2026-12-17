"use strict";
// Language knowledge: which files are tests, how tests are declared, skip markers, assertions.
// Everything is a plain regular expression so every finding can be explained line by line.

const CODE_EXT = /\.(py|pyi|js|mjs|cjs|jsx|ts|mts|cts|tsx|go|java|kt|kts|scala|rb|rs|cs|php|swift|dart|ex|exs|c|cc|cpp|h|hpp|m|vue|svelte)$/i;

const TEST_NAME_PATTERNS = [
  /(^|\/)test_[^/]*\.py$/i, /_tests?\.py$/i, /(^|\/)conftest\.py$/i,
  /\.(test|spec)\.[cm]?[jt]sx?$/i, /\.(test|spec)\.(vue|svelte)$/i,
  /_test\.go$/,
  /(Test|Tests|IT|Spec)\.(java|kt|kts|scala|cs|swift|php)$/,
  /_spec\.rb$/, /_test\.rb$/, /_test\.exs$/, /_test\.dart$/,
];
const TEST_DIR = /(^|\/)(tests?|__tests__|specs?|testing|e2e|integration_tests|src\/test)\//i;

function isTestFile(p) {
  if (!p || !CODE_EXT.test(p)) return false;
  if (TEST_NAME_PATTERNS.some(r => r.test(p))) return true;
  return TEST_DIR.test(p) && !/(^|\/)(fixtures?|testdata|__snapshots__|mocks?|__mocks__)\//i.test(p);
}

// Files whose job is to configure which tests run (or whether CI blocks on them).
const CONFIG_FILE = /(^|\/)((jest|vitest|karma|playwright|cypress|mocha|ava|jasmine|vite)\.config\.[cm]?[jt]s|\.mocharc(\.\w+)?|\.nycrc(\.json)?|pytest\.ini|tox\.ini|setup\.cfg|pyproject\.toml|noxfile\.py|\.coveragerc|\.?codecov\.ya?ml|phpunit\.xml(\.dist)?|package\.json|Makefile|justfile|Taskfile\.ya?ml|build\.gradle(\.kts)?|pom\.xml|Cargo\.toml)$|(^|\/)\.github\/workflows\/[^/]+\.ya?ml$|(^|\/)\.gitlab-ci\.yml$|(^|\/)\.circleci\/config\.yml$/i;
const isConfigFile = p => !!p && CONFIG_FILE.test(p);
const isWorkflowFile = p => /(^|\/)(\.github\/workflows\/[^/]+|\.gitlab-ci|\.circleci\/config)\.ya?ml$/i.test(p || "");

function langOf(p) {
  const m = /\.([a-z0-9]+)$/i.exec(p || "");
  const e = m ? m[1].toLowerCase() : "";
  if (e === "py" || e === "pyi") return "py";
  if (["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "vue", "svelte"].includes(e)) return "js";
  if (e === "go") return "go";
  if (["java", "kt", "kts", "scala"].includes(e)) return "jvm";
  if (e === "rb") return "rb";
  if (e === "rs") return "rs";
  if (e === "cs") return "cs";
  if (e === "php") return "php";
  if (e === "swift") return "swift";
  if (e === "ex" || e === "exs") return "ex";
  if (e === "dart") return "dart";
  return "other";
}

// --- test declarations -------------------------------------------------------------------
// Returns the test names declared in an ordered list of line texts.
// Annotation-style languages (JVM, C#, Rust) need the annotation and the method on the next line(s).
const JS_TEST = /(?:^|[^.\w$])[xf]?(it|test|specify)(?:\.(?:only|skip|todo|concurrent|failing|each\s*\([^)]*\)|each`[^`]*`))*\s*\(\s*(['"`])((?:\\.|(?!\2).)*)\2/;
const DECL = {
  py: [/^\s*(?:async\s+)?def\s+(test\w*)\s*\(/],
  go: [/^\s*func\s+(Test\w*|Fuzz\w+)\s*\(\s*\w+\s+\*testing\.[TF]\b/],
  rb: [/^\s*def\s+(test_\w+)/, /^\s*(?:it|specify|scenario|example)\s*\(?\s*(['"])(.*?)\1/],
  php: [/function\s+(test\w+)\s*\(/],
  swift: [/func\s+(test\w+)\s*\(/],
  ex: [/^\s*test\s+"([^"]+)"/],
  dart: [/^\s*test(?:Widgets)?\s*\(\s*(['"])(.*?)\1/],
};
const ANNOTATION = {
  jvm: { mark: /^\s*@(Test|ParameterizedTest|RepeatedTest|TestFactory)\b/, name: /(?:void|fun|def)\s+`?([\w ]+?)`?\s*\(/ },
  cs: { mark: /^\s*\[(Fact|Theory|Test|TestMethod|TestCase)\b/, name: /\b(?:void|Task)\s+(\w+)\s*\(/ },
  rs: { mark: /^\s*#\[(test|tokio::test|rstest)\b/, name: /\bfn\s+(\w+)\s*\(/ },
};

function testDecls(texts, lang) {
  const out = [];  // { name, idx }
  if (lang === "js") {
    texts.forEach((t, i) => { const m = JS_TEST.exec(t); if (m) out.push({ name: m[3], idx: i }); });
    return out;
  }
  if (DECL[lang]) {
    texts.forEach((t, i) => {
      for (const r of DECL[lang]) { const m = r.exec(t); if (m) { out.push({ name: m[m.length - 1], idx: i }); break; } }
    });
    return out;
  }
  const a = ANNOTATION[lang];
  if (a) {
    for (let i = 0; i < texts.length; i++) {
      if (!a.mark.test(texts[i])) continue;
      for (let j = i; j < Math.min(texts.length, i + 6); j++) {
        const m = a.name.exec(texts[j]);
        if (m) { out.push({ name: m[1].trim(), idx: i }); break; }
      }
    }
  }
  return out;
}

// Rust keeps unit tests inside normal source files, so #[test] counts anywhere in .rs files.
const hasInlineTests = lang => lang === "rs";

// --- skip / only markers -----------------------------------------------------------------
// severity: fail = the test silently stops running; review = conditional or explained skip.
const SKIP_MARKERS = [
  { lang: "py", re: /@pytest\.mark\.(skip|xfail)\b(?!if)/, label: "pytest skip/xfail marker", sev: "fail" },
  { lang: "py", re: /@pytest\.mark\.skipif\b/, label: "pytest skipif marker", sev: "review" },
  { lang: "py", re: /@unittest\.(skip|expectedFailure)\b(?!If|Unless)/, label: "unittest skip", sev: "fail" },
  { lang: "py", re: /@unittest\.skip(If|Unless)\b/, label: "unittest conditional skip", sev: "review" },
  { lang: "py", re: /\bpytest\.importorskip\s*\(/, label: "pytest.importorskip (skips when a package is missing)", sev: "review" },
  { lang: "py", re: /\bpytest\.skip\s*\(|\bself\.skipTest\s*\(|\braise\s+(?:unittest\.)?SkipTest\b/, label: "skip call inside a test", sev: "fail" },
  { lang: "js", re: /(?:^|[^.\w$])(?:it|test|describe|context|suite|specify)\.only\s*\(|(?:^|[^.\w$])f(?:it|describe)\s*\(/, label: ".only (every other test in the file stops running)", sev: "fail" },
  { lang: "js", re: /(?:^|[^.\w$])(?:it|test|describe|context|suite|specify)\.(?:skip|todo)\s*\(|(?:^|[^.\w$])x(?:it|test|describe|context|specify)\s*\(/, label: "skipped test (.skip / x-prefix)", sev: "fail" },
  { lang: "js", re: /(?:^|[^.\w$])(?:it|test|describe)\.skipIf\s*\(/, label: "conditional skip (.skipIf)", sev: "review" },
  { lang: "go", re: /\bt\.Skip(?:f|Now)?\s*\(/, label: "t.Skip()", sev: "fail" },
  { lang: "jvm", re: /^\s*@(Disabled|Ignore)\b/, label: "@Disabled / @Ignore", sev: "fail" },
  { lang: "cs", re: /\[(Ignore)\b|\bSkip\s*=\s*"/, label: "[Ignore] / Skip=", sev: "fail" },
  { lang: "rs", re: /^\s*#\[ignore\b/, label: "#[ignore]", sev: "fail" },
  { lang: "rb", re: /^\s*(?:xit|xdescribe|xcontext|xspecify)\b|^\s*skip\b|^\s*pending\b/, label: "skip / xit / pending", sev: "fail" },
  { lang: "php", re: /markTestSkipped\s*\(|markTestIncomplete\s*\(/, label: "markTestSkipped()", sev: "fail" },
  { lang: "swift", re: /\bthrow\s+XCTSkip\b|XCTSkip(?:If|Unless)\s*\(/, label: "XCTSkip", sev: "fail" },
  { lang: "ex", re: /@tag\s+:skip\b|@moduletag\s+:skip\b/, label: "@tag :skip", sev: "fail" },
  { lang: "dart", re: /\bskip:\s*(true|['"])/, label: "skip:", sev: "fail" },
];

// A runtime skip that only fires when something is missing: `if not ES_URL: pytest.skip()`,
// `except ImportError: self.skipTest()`, `skip "..." if cond` (Ruby), `if testing.Short() { t.Skip() }`.
// Looks at the line itself and at the nearest enclosing line (smaller indent) above it.
const CONTROL = /^\s*(?:\}\s*)?(?:if|elif|else|except|try|unless|rescue|catch|when|case|switch|with|guard)\b|^\s*\}?\s*(?:else\s+)?if\s*\(|\bcatch\s*\(|^\s*(?:if|unless)\b|\bif\s+.+\{\s*$|\?\s*$/;
function isConditionalSkip(lines, idx, lang) {
  const l = lines[idx];
  if (!l) return false;
  const t = l.text;
  // same line: `skip "x" if cond` (Ruby), `if not x: pytest.skip()`. Not for static JS markers (`it.skip(..., () => { if ...`).
  if (lang !== "js" && /^\s*(?:if|elif|unless)\b.*[:{]|\b(?:if|unless)\b\s+\S/.test(t.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "S")) && !/^\s*@/.test(t)) return true;
  if (/\bskipif\b|skipIf|skipUnless|\bimportorskip\b|XCTSkip(?:If|Unless)/.test(t)) return true;
  const ind = x => x.match(/^\s*/)[0].replace(/\t/g, "    ").length;
  const mine = ind(t);
  for (let k = idx - 1; k >= 0 && k >= idx - 40; k--) {
    const p = lines[k];
    if (p.t === "-" || !p.text.trim() || /^\s*(#|\/\/)/.test(p.text)) continue;
    if (ind(p.text) >= mine) continue;
    return CONTROL.test(p.text);
  }
  return false;
}

// The expected side of an assertion: `.toBe(x)` -> "x", `a == b` -> "b". Null when there is no clear expected side.
function expectedPart(t) {
  const s = String(t).trim();
  const js = /\.(?:toBe|toEqual|toStrictEqual|toMatchObject|toHaveLength|toHaveBeenCalledWith|toHaveBeenNthCalledWith|toThrow|toContain|toMatch|toHaveProperty)\s*\(([\s\S]*)$/.exec(s);
  if (js) return js[1].replace(/\s+/g, " ").trim();
  const eq = /^(?:assert\s+|.*\b(?:assert|expect)\w*\s*\(?).*?[^=!<>]==\s*([\s\S]*)$/.exec(s);
  if (eq) return eq[1].replace(/\s+/g, " ").trim();
  return s;   // unknown shape: compare the whole line
}

// --- assertions --------------------------------------------------------------------------
const ASSERT = {
  py: /\bassert\b|\bself\.assert\w*\s*\(|\bpytest\.raises\s*\(|\bself\.fail\s*\(/g,
  js: /\bexpect\s*\(|\bassert(?:\.\w+)?\s*\(|\.should\b|\bexpectTypeOf\s*\(/g,
  go: /\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\b|\b(?:assert|require)\.\w+\s*\(/g,
  jvm: /\bassert\w*\s*\(|\bassertThat\s*\(|\bverify\s*\(|\bshould\w*\b|\bexpect\s*\(/g,
  rb: /\bexpect\s*[({]|\bassert\w*\b|\.should\b|\brefute\w*\b/g,
  rs: /\b(?:assert|assert_eq|assert_ne|debug_assert\w*)!\s*\(/g,
  cs: /\bAssert\.\w+\s*\(|\.Should\(\)/g,
  php: /\$this->assert\w+\s*\(|\bassert\w*\s*\(|->expect\w*\s*\(/g,
  swift: /\bXCTAssert\w*\s*\(|#expect\s*\(/g,
  ex: /\bassert\b|\brefute\b/g,
  dart: /\bexpect\s*\(/g,
};
function countAsserts(text, lang) {
  const re = ASSERT[lang];
  if (!re) return 0;
  const t = text.replace(/^\s*(#|\/\/).*$/, "");
  const m = t.match(re);
  return m ? m.length : 0;
}

// Always-true assertions: they can never fail.
const TRIVIAL = [
  /^\s*assert\s+(?:True|1|not\s+False|not\s+None)\s*(?:,.*)?(?:#.*)?$/,
  /\bself\.assert(?:True)\s*\(\s*(?:True|1)\s*\)/,
  /\bself\.assert(?:Equal|Equals)\s*\(\s*([\w.]+)\s*,\s*\1\s*\)/,
  /^\s*assert\s+([\w.]+)\s*==\s*\1\s*(?:#.*)?$/,
  /\bexpect\s*\(\s*(?:true|1|!0)\s*\)\s*\.\s*(?:toBe|toEqual|toStrictEqual)\s*\(\s*(?:true|1)\s*\)/,
  /\bexpect\s*\(\s*(?:true|1)\s*\)\s*\.\s*toBeTruthy\s*\(\s*\)/,
  /\bexpect\s*\(\s*([\w.]+)\s*\)\s*\.\s*(?:toBe|toEqual|toStrictEqual)\s*\(\s*\1\s*\)/,
  /\bassert(?:\.ok)?\s*\(\s*true\s*\)/,
  /\bassert!\s*\(\s*true\s*\)/,
  /\bassertTrue\s*\(\s*true\s*\)/,
  /\bXCTAssertTrue\s*\(\s*true\s*\)/,
  /\bAssert\.(?:IsTrue|True)\s*\(\s*true\s*\)/,
];
// `assert total == 42 or True`, `expect(ok || true).toBe(true)`, `assert.ok(x || true)`: the tail makes it always pass.
const ASSERTISH = /\bassert\w*!?\b|\bexpect\s*\(|\bAssert\.|\bXCTAssert|\b(?:require|assert)\.\w+\s*\(|\bself\.assert/;
const ALWAYS_TRUE_TAIL = /\bor\s+(?:True|1)\b|\|\|\s*(?:true|1|!0)\b/;
const stripStrings = t => t.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "S").replace(/\s(#|\/\/).*$/, "");
const isTrivialAssert = t => TRIVIAL.some(r => r.test(t)) || (ASSERTISH.test(t) && ALWAYS_TRUE_TAIL.test(stripStrings(t)));

// Strong = checks a specific value. Weak = only checks that something exists / is truthy.
const STRONG = /\btoBe\s*\(|\btoEqual\s*\(|\btoStrictEqual\s*\(|\btoMatchObject\s*\(|\btoHaveBeenCalledWith\s*\(|\btoHaveLength\s*\(|\btoThrow\s*\(\s*\S|\bassert(?:Equal|Equals|Same|CountEqual|DictEqual|ListEqual|Raises|In|Is)\s*\(|\bassert_eq!|==|\bassert\.(?:strict)?(?:Deep)?(?:Strict)?Equal\s*\(|\b(?:require|assert)\.(?:Equal|EqualValues|ErrorIs|Len)\s*\(|\.to\.(?:equal|eql|deep\.equal)\s*\(|\bAssert\.(?:Equal|AreEqual)\s*\(|\bassertThat\s*\(.*\bisEqualTo\s*\(|\bXCTAssertEqual\s*\(/;
const WEAK = /\btoBeTruthy\s*\(|\btoBeDefined\s*\(|\bnot\s*\.\s*toBe(?:Null|Undefined|NaN)\s*\(|\btoBeFalsy\s*\(|\btoHaveBeenCalled\s*\(\s*\)|\btoThrow\s*\(\s*\)|\bassert(?:IsNotNone|True|False|IsNotNull)\s*\(|\bassert\.ok\s*\(|\bis\s+not\s+None\b|\b(?:require|assert)\.(?:NotNil|NoError|True|NotEmpty)\s*\(|\.to\.(?:exist|be\.ok)\b|\bXCTAssertNotNil\s*\(|\bAssert\.(?:NotNull|IsNotNull|True)\s*\(|\bassert!\s*\(/;
function isStrongAssert(t) { return STRONG.test(t); }
function isWeakAssert(t, lang) {
  if (STRONG.test(t)) return false;
  if (WEAK.test(t)) return true;
  if (lang === "py" && /^\s*assert\s+[\w.\[\]()'"]+\s*(?:#.*)?$/.test(t)) return true;   // `assert result`
  return false;
}

// Mask literals so `expect(f(2)).toBe(4)` and `expect(f(2)).toBe(5)` have the same shape.
function shape(t) {
  return t.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "S").replace(/\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b/gi, "N").replace(/\s+/g, " ").trim();
}

// --- definitions in source code (to tell "test removed with its code" from "test removed") ---
const DEFS = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:def|function\*?|class|interface|struct|module|fn|pub(?:\(crate\))?\s+(?:async\s+)?fn|pub\s+struct)\s+(\w{3,})/,
  /^\s*func\s+(?:\([^)]*\)\s*)?(\w{3,})\s*\(/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+(\w{3,})\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|\w+\s*=>)/,
  /^\s*(?:(?:public|private|protected|internal|static|final|override|virtual|async|open)\s+)+[\w<>\[\],?]+\s+(\w{3,})\s*\(/,
];
function defName(t) { for (const r of DEFS) { const m = r.exec(t); if (m) return m[1]; } return null; }

const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
// "test_parse_date_leap_year" -> "parsedateleapyear"; "TestParseDate" -> "parsedate"
function testSubject(name) { return norm(name).replace(/^test/, ""); }
// "tests/test_billing.py" -> "billing"; "src/__tests__/cart.spec.ts" -> "cart"; "pkg/cart_test.go" -> "cart"
function fileStem(p) {
  const base = String(p).split("/").pop().replace(/\.[^.]+$/, "").replace(/\.(test|spec)$/i, "");
  return norm(base.replace(/^test_|_test$|_spec$|Tests?$|Spec$|IT$/g, ""));
}

const TEST_CMD = /\b(pytest|py\.test|jest|vitest|mocha|ava|karma|playwright\s+test|cypress\s+run|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|go\s+test|cargo\s+(?:test|nextest)|mvn\s+(?:\S+\s+)*(?:test|verify)\b|gradlew?\s+(?:\S+\s+)*test\b|phpunit|rspec|rake\s+test|tox\b|nox\b|dotnet\s+test|swift\s+test|mix\s+test|flutter\s+test|dart\s+test|make\s+test|ctest)\b/i;

module.exports = {
  CODE_EXT, isTestFile, isConfigFile, isWorkflowFile, langOf, testDecls, hasInlineTests, SKIP_MARKERS,
  ASSERT, countAsserts, isTrivialAssert, isConditionalSkip, expectedPart, isStrongAssert, isWeakAssert, shape, defName, norm, testSubject, fileStem, TEST_CMD,
};
