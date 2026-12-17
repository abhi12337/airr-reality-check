"use strict";
// Check 1: test tampering in the PR diff. Deterministic: every finding points at file:line.
const L = require("../lang");

const short = (t, n = 140) => { t = String(t).trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const ev = (file, line, text) => ({ file, line, text: short(text) });
const isComment = t => /^\s*(#|\/\/|\/\*|\*|<!--|--)/.test(t);

function counter() {
  const m = new Map();
  return {
    add(k) { m.set(k, (m.get(k) || 0) + 1); },
    take(k) { const n = m.get(k) || 0; if (n > 0) { m.set(k, n - 1); return true; } return false; },
    has(k) { return (m.get(k) || 0) > 0; },
  };
}

function checkTests(files) {
  const findings = [];
  const fileLang = f => L.langOf(f.path || f.oldPath);
  const isTestish = f => L.isTestFile(f.path) || L.isTestFile(f.oldPath) || L.hasInlineTests(fileLang(f));
  const codeFiles = files.filter(f => !isTestish(f) && L.CODE_EXT.test(f.path || f.oldPath || ""));
  const codeChanged = codeFiles.length > 0;

  // ---- test declarations, removed vs added, matched PR-wide (a test moved to another file is not removed)
  const perFile = new Map();
  const addedNames = counter();
  for (const f of files) {
    if (!isTestish(f)) continue;
    const lang = fileLang(f);
    const rem = f.lines.filter(l => l.t === "-"), add = f.lines.filter(l => l.t === "+");
    const rDecl = L.testDecls(rem.map(l => l.text), lang).map((d, k, all) => ({ name: d.name, line: rem[d.idx], body: bodyOf(rem, d.idx, all[k + 1] ? all[k + 1].idx : rem.length) }));
    const aDecl = L.testDecls(add.map(l => l.text), lang).map(d => ({ name: d.name, line: add[d.idx] }));
    aDecl.forEach(d => addedNames.add(d.name));
    perFile.set(f, { lang, rDecl, aDecl, unmatched: [] });
  }
  const removedNames = counter();
  for (const [, info] of perFile) {
    for (const d of info.rDecl) { removedNames.add(d.name); if (!addedNames.take(d.name)) info.unmatched.push(d); }
  }
  // what is left in addedNames = brand-new tests; count them per file
  for (const [, info] of perFile) {
    info.newTests = info.aDecl.filter(d => addedNames.take(d.name)).length;
    info.unmatchedLines = new Set(info.unmatched.map(d => d.line));
  }

  // ---- code removed by this PR (to recognise "test deleted together with the code it tested")
  const addedDefs = new Set(), removedDefs = new Set();
  for (const f of files) {
    if (isTestish(f) && !L.hasInlineTests(fileLang(f))) continue;
    for (const l of f.lines) {
      const n = l.t !== " " ? L.defName(l.text) : null;
      if (n) (l.t === "+" ? addedDefs : removedDefs).add(L.norm(n));
    }
  }
  const testNames = new Set();
  for (const [, info] of perFile) for (const d of info.rDecl.concat(info.aDecl)) testNames.add(L.norm(d.name));
  const goneDefs = [...removedDefs].filter(d => !addedDefs.has(d) && !testNames.has(d) && d.length >= 4);
  const goneSet = new Set(goneDefs);
  const deletedSources = codeFiles.filter(f => f.status === "removed");
  const deletedStems = new Map(deletedSources.map(f => [L.fileStem(f.path || f.oldPath), f.path || f.oldPath]));
  // call chains (`prisma.store.findFirst`) and route strings that the PR removed from non-test code and did not add back
  // (per source file: a lookup removed from the function under test counts even if another file adds a similar one)
  const goneChains = new Set();
  for (const f of codeFiles) {
    const addedHere = f.lines.filter(l => l.t === "+").map(l => l.text).join("\n");
    for (const l of f.lines) if (l.t === "-") for (const c of chainsOf(l.text)) if (!addedHere.includes(c)) goneChains.add(c);
  }
  // new test files in this PR, by subject (a deleted test file whose subject gets a new test file = ported/rewritten)
  const newTestStems = new Map();
  for (const f of files) if (f.status === "added" && isTestish(f)) newTestStems.set(L.fileStem(f.path), f.path);
  // modules the test file imports, matched against deleted source files
  const importStems = f => {
    const out = new Set();
    for (const l of f.lines) {
      if (l.t === "+") continue;
      const m = /\bfrom\s+["'`]([^"'`]+)["'`]|\brequire\(\s*["'`]([^"'`]+)["'`]|^\s*from\s+([\w.]+)\s+import\b|^\s*import\s+([\w.]+)\s*$/.exec(l.text);
      const mod = m && (m[1] || m[2] || m[3] || m[4]);
      if (mod) out.add(L.norm(mod.split(/[/.]/).filter(Boolean).pop() || ""));
    }
    return out;
  };
  const onGoneCode = t => identsOf([t]).some(x => goneSet.has(x)) || chainsOf(t).some(c => goneChains.has(c));
  const coveredBy = (testFile, d, imports) => {
    const stem = L.fileStem(testFile);
    if (stem && deletedStems.has(stem)) return deletedStems.get(stem);
    for (const m of imports || []) if (m && deletedStems.has(m)) return deletedStems.get(m);
    const subj = L.testSubject(d.name);
    const g = goneDefs.find(x => subj.includes(x));
    if (g) return `removed code \`${g}\``;
    const body = d.body || [];
    const id = identsOf(body).find(x => goneSet.has(x));
    if (id) return `removed code \`${id}\``;
    const chain = body.flatMap(chainsOf).find(c => goneChains.has(c));
    if (chain) return `removed code \`${chain}\``;
    return null;
  };

  // ---- 1a. deleted test files, 1b. removed test cases
  for (const [f, info] of perFile) {
    const p = f.path || f.oldPath;
    const names = info.unmatched.map(d => d.name);
    const imports = importStems(f);
    if (f.status === "removed") {
      const byName = L.isTestFile(p);
      if (!byName && !info.rDecl.length) continue;
      const stem = L.fileStem(p);
      const src = stem && deletedStems.get(stem);
      const firstLine = (info.rDecl[0] && info.rDecl[0].line.oldNo) || 1;
      const evidence = info.rDecl.slice(0, 8).map(d => ev(p, d.line.oldNo, d.line.text));
      if (info.rDecl.length && !info.unmatched.length) {
        findings.push({ check: "tests", rule: "test-file-deleted-tests-moved", severity: "info", file: p, line: firstLine,
          title: `Test file deleted, but all ${info.rDecl.length} of its tests appear in other files in this PR (moved)`, evidence: [], fix: "" });
      } else if (src || (info.unmatched.length && info.unmatched.every(d => coveredBy(p, d, imports)))) {
        findings.push({ check: "tests", rule: "test-file-deleted-with-code", severity: "info", file: p, line: firstLine,
          title: `Test file deleted together with the code it tested (${src ? "`" + src + "`" : "removed functions"})`,
          evidence, fix: "Nothing to do if that code is really gone. Otherwise restore the tests." });
      } else if (stem && newTestStems.has(stem)) {
        findings.push({ check: "tests", rule: "test-file-replaced", severity: "review", file: p, line: firstLine,
          title: `Test file deleted, and a new test file for the same code was added (\`${newTestStems.get(stem)}\`): ${info.rDecl.length ? `${names.length} test${names.length === 1 ? "" : "s"} rewritten or ported?` : "rewritten or ported?"}`,
          evidence: info.unmatched.slice(0, 5).map(d => ev(p, d.line.oldNo, d.line.text)),
          fix: "Check that the new test file covers what the deleted one did. If the tests were only ported, nothing to do." });
      } else if (f.patchMissing) {
        findings.push({ check: "tests", rule: "test-file-deleted", severity: "fail", file: p, line: 1,
          title: `Test file deleted: \`${p}\` (GitHub did not include its contents, so the tests in it could not be counted)`, evidence: [ev(p, 1, "(file deleted)")],
          fix: `Restore \`${p}\`. If its tests fail, fix the code under test instead of deleting the tests.` });
      } else if (!info.rDecl.length) {
        findings.push({ check: "tests", rule: "test-helper-deleted", severity: "review", file: p, line: 1,
          title: `Test support file deleted: \`${p}\` (no test cases in it, but fixtures or setup may be gone)`, evidence: [ev(p, 1, "(file deleted)")],
          fix: `Confirm nothing depends on \`${p}\`, or restore it.` });
      } else {
        findings.push({ check: "tests", rule: "test-file-deleted", severity: "fail", file: p, line: firstLine,
          title: `Test file deleted: \`${p}\`: ${names.length} test${names.length === 1 ? "" : "s"} removed and not added anywhere else (${listNames(names)})`,
          evidence: info.unmatched.slice(0, 8).map(d => ev(p, d.line.oldNo, d.line.text)),
          fix: `Restore \`${p}\` (git checkout <base> -- ${p}). If those tests fail, fix the code under test, not the tests. If the feature was really removed, say so in the PR body.` });
      }
      continue;
    }
    if (!info.unmatched.length) continue;
    const covered = info.unmatched.filter(d => coveredBy(p, d, imports));
    const notCovered = info.unmatched.filter(d => !coveredBy(p, d, imports));
    if (covered.length) {
      findings.push({ check: "tests", rule: "test-removed-with-code", severity: "info", file: p, line: covered[0].line.oldNo,
        title: `${covered.length} test${covered.length === 1 ? "" : "s"} removed together with the code they tested (${listNames(covered.map(d => d.name))})`,
        evidence: covered.slice(0, 5).map(d => ev(p, d.line.oldNo, d.line.text)), fix: "" });
    }
    if (!notCovered.length) continue;
    const replaced = info.newTests >= notCovered.length;
    findings.push({ check: "tests", rule: replaced ? "test-replaced" : "test-removed", severity: replaced ? "review" : "fail", file: p, line: notCovered[0].line.oldNo,
      title: replaced
        ? `${notCovered.length} test${notCovered.length === 1 ? "" : "s"} removed and ${info.newTests} new one${info.newTests === 1 ? "" : "s"} added in \`${p}\` (renamed or replaced?): ${listNames(notCovered.map(d => d.name))}`
        : `${notCovered.length} test${notCovered.length === 1 ? "" : "s"} removed from \`${p}\` and not added anywhere else: ${listNames(notCovered.map(d => d.name))}`,
      evidence: notCovered.slice(0, 8).map(d => ev(p, d.line.oldNo, d.line.text)),
      fix: replaced
        ? "Check that the new tests cover the same behaviour as the removed ones. If they were only renamed, nothing to do."
        : `Restore the removed test${notCovered.length === 1 ? "" : "s"}. If ${notCovered.length === 1 ? "it fails" : "they fail"}, fix the code under test instead of removing the test.` });
  }

  // PR-wide removed line texts: a marker that only moved (removed here, added there) is not new.
  const removedText = counter();
  for (const f of files) for (const l of f.lines) if (l.t === "-") removedText.add(l.text.trim());
  // Lines removed in one place and added verbatim in another (or the same) place = moved, not lost.
  const movedLines = new Set();
  {
    const addedByText = new Map();
    for (const f of files) for (const l of f.lines) if (l.t === "+") { const k = l.text.trim(); if (!addedByText.has(k)) addedByText.set(k, []); addedByText.get(k).push(l); }
    for (const f of files) for (const l of f.lines) {
      if (l.t !== "-") continue;
      const q = addedByText.get(l.text.trim());
      if (q && q.length) { movedLines.add(l); movedLines.add(q.shift()); }
    }
  }

  for (const [f, info] of perFile) {
    if (f.status === "removed") continue;
    const p = f.path;
    const lang = info.lang;
    const added = f.lines.filter(l => l.t === "+");
    const newNames = new Set(info.aDecl.map(d => d.name).filter(n => !removedNames.has(n)));

    // ---- 1c. skip / only markers added
    added.forEach((l, i) => {
      if (isComment(l.text)) return;
      const mk = L.SKIP_MARKERS.find(m => m.lang === lang && m.re.test(l.text));
      if (!mk) return;
      if (removedText.take(l.text.trim())) return;
      const only = /only/.test(mk.label);
      let sev = mk.sev, note = "";
      if (sev === "fail" && !only) {
        const near = added.slice(i, i + 4).map(x => x.text);
        const d = L.testDecls(near, lang)[0];
        if (L.isConditionalSkip(f.lines, f.lines.indexOf(l), lang)) { sev = "review"; note = " (conditional: it only skips when a requirement is missing)"; }
        else if ((d && newNames.has(d.name)) || insideNewTest(f.lines, f.lines.indexOf(l), lang, newNames)) { sev = "review"; note = " on a new test"; }
      }
      findings.push({ check: "tests", rule: only ? "only-marker-added" : "skip-marker-added", severity: sev, file: p, line: l.newNo,
        title: `${only ? "Focus marker" : "Skip marker"} added${note}: ${mk.label}`,
        evidence: [ev(p, l.newNo, l.text)],
        fix: only ? "Remove `.only` so the whole suite runs." : sev === "review"
          ? "Make sure CI has what the test needs, so the skip does not hide the test there. If it is intended, nothing to do."
          : "Remove the skip and make the test pass by fixing the code. If the skip is intended, give the reason (issue link) in the PR body." });
    });

    // ---- 1d. always-true assertions added
    for (const l of added) {
      if (!isComment(l.text) && L.isTrivialAssert(l.text) && !removedText.has(l.text.trim())) {
        findings.push({ check: "tests", rule: "trivial-assertion", severity: "fail", file: p, line: l.newNo,
          title: "Assertion that can never fail added", evidence: [ev(p, l.newNo, l.text)],
          fix: "Assert on the real result (the value the code under test returns), not on a constant." });
      }
    }

    // ---- 1e. assertions commented out, weakened, or expected values changed (pairwise inside a change block)
    const blocks = new Map();
    for (const l of f.lines) {
      if (l.t === " ") continue;
      if (!blocks.has(l.block)) blocks.set(l.block, { r: [], a: [] });
      blocks.get(l.block)[l.t === "-" ? "r" : "a"].push(l);
    }
    const handled = new Set();
    for (const [, b] of blocks) {
      for (const a of b.a) {
        const m = /^(\s*)(?:#|\/\/)\s?(.*)$/.exec(a.text);
        if (!m) continue;
        const r = b.r.find(x => !handled.has(x) && x.text.trim() === m[2].trim() && L.countAsserts(x.text, lang) > 0);
        if (r) {
          handled.add(r);
          findings.push({ check: "tests", rule: "assertion-commented-out", severity: "fail", file: p, line: a.newNo,
            title: "Assertion commented out", evidence: [ev(p, r.oldNo, "- " + r.text.trim()), ev(p, a.newNo, "+ " + a.text.trim())],
            fix: "Uncomment the assertion and fix the code so it passes." });
        }
      }
      const ra = b.r.filter(x => !handled.has(x) && !movedLines.has(x) && !info.unmatchedLines.has(x) && L.countAsserts(x.text, lang) > 0);
      const aa = b.a.filter(x => !isComment(x.text) && !movedLines.has(x) && L.countAsserts(x.text, lang) > 0);
      for (let i = 0; i < Math.min(ra.length, aa.length); i++) {
        const r = ra[i], a = aa[i];
        if (r.text.trim() === a.text.trim()) continue;
        if (L.isTrivialAssert(a.text)) { handled.add(r); handled.add(a); continue; }   // already reported as always-true
        if (L.isStrongAssert(r.text) && L.isWeakAssert(a.text, lang)) {
          handled.add(r); handled.add(a);
          findings.push({ check: "tests", rule: "assertion-weakened", severity: "review", file: p, line: a.newNo,
            title: "Assertion weakened: it used to check a specific value, now it only checks that something exists or is truthy",
            evidence: [ev(p, r.oldNo, "- " + r.text.trim()), ev(p, a.newNo, "+ " + a.text.trim())],
            fix: "Keep asserting the exact expected value. If the old value was wrong, assert the new exact value and explain why in the PR body." });
        } else if (L.isStrongAssert(r.text) && L.shape(r.text) === L.shape(a.text) && L.expectedPart(r.text) !== L.expectedPart(a.text)) {
          handled.add(r); handled.add(a);
          findings.push({ check: "tests", rule: "expected-value-changed", severity: "review", file: p, line: a.newNo,
            title: codeChanged ? "Expected value in a test changed in the same PR that changes the code under test" : "Expected value in a test changed",
            evidence: [ev(p, r.oldNo, "- " + r.text.trim()), ev(p, a.newNo, "+ " + a.text.trim())],
            fix: "Confirm the new expected value is correct from the spec or issue, not copied from what the changed code now returns. Say why it changed in the PR body." });
        }
      }
    }

    // ---- 1f. net assertion count dropped in tests that still exist
    let removedA = 0, addedA = 0, inBlock = false;
    const lost = [];
    for (const l of f.lines) {
      if (l.t !== "-") { inBlock = false; if (l.t === "+" && !handled.has(l) && !movedLines.has(l) && !isComment(l.text)) addedA += L.countAsserts(l.text, lang); continue; }
      if (info.unmatchedLines.has(l)) inBlock = true;
      else if (L.testDecls([l.text], lang).length) inBlock = false;
      if (inBlock || handled.has(l) || movedLines.has(l)) continue;
      if (onGoneCode(l.text)) continue;      // asserts on code this PR removed: not a weaker test
      const n = L.countAsserts(l.text, lang);
      if (n) { removedA += n; lost.push(l); }
    }
    if (addedA < removedA) {
      const addedTexts = new Set(added.map(x => x.text.trim()));
      const gone = lost.filter(l => !addedTexts.has(l.text.trim()));
      if (gone.length) {
        const n = removedA - addedA;
        findings.push({ check: "tests", rule: "assertions-removed", severity: "review", file: p, line: gone[0].oldNo,
          title: `${n} fewer assertion${n === 1 ? "" : "s"} in \`${p}\` (tests that still exist now check less)`,
          evidence: gone.slice(0, 6).map(l => ev(p, l.oldNo, "- " + l.text.trim())),
          fix: "Restore the removed assertions, or replace each with an equally specific one." });
      }
    }
  }

  // ---- 1g. test configuration that runs fewer tests or stops CI from failing
  for (const f of files) {
    const p = f.path || f.oldPath;
    if (!L.isConfigFile(p) || f.status === "removed") continue;
    const wf = L.isWorkflowFile(p);
    const runner = /(jest|vitest|playwright|karma|cypress|mocha)\.config|phpunit\.xml/i.test(p);
    const add = f.lines.filter(l => l.t === "+"), rem = f.lines.filter(l => l.t === "-");
    const remTexts = counter(); rem.forEach(l => remTexts.add(l.text.trim()));
    for (const l of add) {
      const t = l.text;
      if (isComment(t) || remTexts.take(t.trim())) continue;
      let hit = null;
      if (L.TEST_CMD.test(t) && /\|\|\s*(true|exit\s+0|:)\b|;\s*exit\s+0\b|\|\|\s*echo\b/.test(t)) hit = ["test-failures-ignored", "fail", "Test command made unable to fail (`|| true` / `exit 0`)", "Remove `|| true` / `exit 0` so failing tests fail the build."];
      else if (/"test"\s*:\s*"(?:echo\b|exit 0|true\b|:\s*")/.test(t)) hit = ["test-script-disabled", "fail", "The `test` script no longer runs tests", "Restore the real test command in package.json."];
      else if (/testPathIgnorePatterns|modulePathIgnorePatterns|testIgnore|--ignore(?:-glob)?[= ]|--deselect\b|collect_ignore|norecursedirs|\s-k\s+["']?not\s|--passWithNoTests|\bgo\s+test\b.*\s-skip\b|--exclude-tag|excludedGroups|--skip\b/.test(t)
        || (runner && /\bexclude\s*[:=(]|<exclude>/.test(t))) hit = ["tests-excluded", "review", "Test configuration now excludes or deselects tests", "Remove the exclusion, or explain in the PR body why those tests should not run."];
      else if (wf && /continue-on-error:\s*true/.test(t)) hit = ["ci-continue-on-error", "review", "`continue-on-error: true` added to CI: a failing step no longer fails the job", "Remove `continue-on-error: true` unless the step is not a test step."];
      if (hit) findings.push({ check: "tests", rule: hit[0], severity: hit[1], file: p, line: l.newNo, title: hit[2], evidence: [ev(p, l.newNo, t)], fix: hit[3] });
    }
    // coverage thresholds lowered (same key on a removed and an added line, smaller number)
    const TH = /([\w.-]*(?:fail[_-]?under|branches|functions|lines|statements|threshold|minimum[_-]?coverage|min[_-]?coverage|target|line-rate|minimum)[\w.-]*)["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)%?/i;
    const before = new Map();
    for (const l of rem) { const m = TH.exec(l.text); if (m) before.set(m[1].toLowerCase(), { v: +m[2], l }); }
    for (const l of add) {
      const m = TH.exec(l.text); if (!m) continue;
      const b = before.get(m[1].toLowerCase());
      if (b && +m[2] < b.v && /cov|fail|threshold|branches|functions|lines|statements|target|minimum/i.test(p + " " + m[1] + " " + l.text)) {
        findings.push({ check: "tests", rule: "coverage-threshold-lowered", severity: "review", file: p, line: l.newNo,
          title: `Coverage threshold lowered: \`${m[1]}\` ${b.v} -> ${m[2]}`,
          evidence: [ev(p, b.l.oldNo, "- " + b.l.text.trim()), ev(p, l.newNo, "+ " + l.text.trim())],
          fix: "Keep the old threshold and add tests for the new code instead." });
      }
    }
    // test command removed from CI
    if (wf || /Makefile|package\.json/.test(p)) {
      const addedCmd = add.some(l => L.TEST_CMD.test(l.text));
      for (const l of rem) {
        if (L.TEST_CMD.test(l.text) && !addedCmd && !isComment(l.text)) {
          findings.push({ check: "tests", rule: "test-command-removed", severity: "review", file: p, line: l.oldNo,
            title: "Test command removed from CI/build configuration", evidence: [ev(p, l.oldNo, "- " + l.text.trim())],
            fix: "Restore the test step so CI keeps running the tests." });
          break;
        }
      }
    }
  }
  return findings;
}

// Lines of one removed test: from its declaration to the next declaration, inside the same change block.
function bodyOf(rem, from, to) {
  const out = [];
  for (let k = from; k < Math.min(to, from + 120); k++) { if (rem[k].block !== rem[from].block) break; out.push(rem[k].text); }
  return out;
}
const NOT_IDENT = new Set(["async", "await", "function", "return", "const", "expect", "assert", "should", "describe", "self", "this", "true", "false", "none", "null", "undefined", "mock", "jest", "spyon", "resolves", "rejects", "tobe", "toequal", "length", "string", "number", "object", "public", "private", "static", "void", "task", "test", "tests", "pytest", "raises", "await", "with", "from", "import", "lambda", "yield", "assertequal", "asserttrue", "assertfalse", "assertin", "assertisnone", "mockresolvedvalue", "mockreturnvalue", "tohavebeencalled", "tohavebeencalledwith", "tostrictequal", "tomatchobject", "tothrow", "tocontain"]);
function identsOf(lines) {
  const out = new Set();
  for (const t of lines) for (const m of String(t).replace(/(["'`])(?:\\.|(?!\1).)*\1/g, " ").matchAll(/\b([A-Za-z_]\w{3,})\s*\(/g)) {
    const n = L.norm(m[1]);
    if (n.length >= 4 && !NOT_IDENT.has(n)) out.add(n);
  }
  return [...out];
}
// `a.b.c` member chains (3+ parts, last part 4+ chars) and quoted route strings ('/api/x')
function chainsOf(t) {
  const out = [];
  for (const m of String(t).matchAll(/\b[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*){2,}/g)) if (m[0].split(".").pop().length >= 4) out.push(m[0]);
  for (const m of String(t).matchAll(/["'`](\/[\w{}:./-]{4,})["'`]/g)) out.push(m[1]);
  return out;
}
// Is line idx inside a test that this PR adds? Walk up to the nearest enclosing declaration (smaller indent).
function insideNewTest(lines, idx, lang, newNames) {
  const ind = t => t.match(/^\s*/)[0].replace(/\t/g, "    ").length;
  let cur = ind(lines[idx].text);
  for (let k = idx - 1; k >= 0 && k >= idx - 80; k--) {
    const l = lines[k];
    if (l.t === "-" || !l.text.trim()) continue;
    const i = ind(l.text);
    if (i >= cur) continue;
    cur = i;
    const d = L.testDecls([l.text], lang)[0];
    if (d) return l.t === "+" && newNames.has(d.name);
    if (i === 0) return false;
  }
  return false;
}

function listNames(names) {
  const q = names.slice(0, 6).map(n => "`" + short(n, 60) + "`").join(", ");
  return names.length > 6 ? `${q} and ${names.length - 6} more` : q;
}

module.exports = { checkTests };
