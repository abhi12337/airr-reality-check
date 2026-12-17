"use strict";
const { parseUnifiedDiff, filesFromApi } = require("../src/diff");
const { checkTests } = require("../src/checks/tests");

// One-hunk change in one file through the GitHub API shape (same path the action uses).
function change(filename, removed, added, status = "modified") {
  const r = [].concat(removed || []), a = [].concat(added || []);
  const patch = `@@ -10,${r.length} +10,${a.length} @@\n` + r.map(l => "-" + l).join("\n") + (r.length && a.length ? "\n" : "") + a.map(l => "+" + l).join("\n");
  return { filename, status, patch };
}
const api = (...entries) => filesFromApi(entries);
const rules = findings => findings.map(f => `${f.rule}/${f.severity}`).sort();
const testRules = files => rules(checkTests(files));
// Template literal -> unified diff (strips the common indent of the template, keeps diff markers).
function udiff(s) {
  const lines = s.replace(/^\n/, "").split("\n");
  const ind = Math.min(...lines.filter(l => l.trim()).map(l => l.match(/^ */)[0].length));
  return parseUnifiedDiff(lines.map(l => l.slice(ind)).join("\n"));
}

module.exports = { change, api, rules, testRules, udiff };
