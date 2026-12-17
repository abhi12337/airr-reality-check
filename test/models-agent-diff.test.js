"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkModels, loadModels } = require("../src/checks/models");
const { detectAgent } = require("../src/agent");
const { parseUnifiedDiff, parseHunks } = require("../src/diff");
const { change, api } = require("./helpers");

const DATA = loadModels();
const NOW = Date.parse("2026-12-18T12:00:00Z");

// ---------------------------------------------------------------- models
test("models.json is the copied dataset (226 IDs, checked 2026-12-07)", () => {
  assert.equal(DATA.models.length, 226);
  assert.equal(DATA.checked, "2026-12-07");
});

test("retired model ID on an added line -> fail with replacement", () => {
  const f = checkModels(api(change("app/config.py", [], ['MODEL = "gpt-5-mini"'])), DATA, NOW);
  assert.equal(f.length, 1);
  assert.equal(f[0].rule, "model-retired");
  assert.equal(f[0].severity, "fail");
  assert.match(f[0].fix, /gpt-6\.1-terra/);
});

test("retiring model ID -> review with days left", () => {
  const f = checkModels(api(change("src/ai.ts", [], ['const m = "gpt-4o-2024-08-06";'])), DATA, NOW);
  assert.equal(f[0].severity, "review");
  assert.match(f[0].title, /in 27 days/);
});

test("only added lines count: removed or pre-existing usages are ignored", () => {
  assert.equal(checkModels(api(change("src/ai.ts", ['const m = "gpt-5-mini";'], ['const m = "gpt-6.1-terra";'])), DATA, NOW).length, 0);
  // same ID already on a removed line of the file (line edited, model unchanged) = not introduced by this PR
  assert.equal(checkModels(api(change("src/ai.ts", ['const m = "gpt-5-mini"; // old'], ['const m = "gpt-5-mini";'])), DATA, NOW).length, 0);
});

test("short IDs only match quoted or after a model key; lock files and docs skipped", () => {
  assert.equal(checkModels(api(change("src/a.py", [], ["gpt5 = load()"])), DATA, NOW).length, 0);
  assert.equal(checkModels(api(change("package-lock.json", [], ['"model": "gpt-5-mini"'])), DATA, NOW).length, 0);
  assert.equal(checkModels(api(change("README.md", [], ["We used gpt-5-mini"])), DATA, NOW).length, 0);
  assert.equal(checkModels(api(change("README.md", [], ["We used gpt-5-mini"])), DATA, NOW, { includeDocs: true }).length, 1);
});

// ---------------------------------------------------------------- agent detection
test("detects agents from author, trailers, body links and branch names", () => {
  assert.equal(detectAgent({ user: { login: "Copilot" } }, []).agent, "GitHub Copilot coding agent");
  assert.equal(detectAgent({ user: { login: "devin-ai-integration[bot]" } }, []).agent, "Devin");
  assert.equal(detectAgent({ user: { login: "sam" } }, [{ sha: "abc1234", commit: { message: "x\n\nCo-Authored-By: Claude <noreply@anthropic.com>" } }]).agent, "Claude Code");
  assert.equal(detectAgent({ user: { login: "sam" }, body: "🤖 Generated with [Claude Code](https://claude.com/claude-code)" }, []).agent, "Claude Code");
  assert.equal(detectAgent({ user: { login: "sam" }, body: "Codex task: https://chatgpt.com/codex/tasks/task_e_123" }, []).agent, "OpenAI Codex");
  assert.equal(detectAgent({ user: { login: "sam" } }, [{ sha: "1", commit: { message: "y\n\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>" } }]).agent, "Cursor");
  const weak = detectAgent({ user: { login: "sam" }, head: { ref: "codex/fix-tests" } }, []);
  assert.equal(weak.isAgent, true);
  assert.equal(weak.confidence, "low");
});

test("human PR with no signals -> not an agent PR", () => {
  const a = detectAgent({ user: { login: "sam" }, head: { ref: "fix/login" }, body: "Fixes the login redirect. Tested locally." }, [{ sha: "1", commit: { message: "fix login" }, author: { login: "sam" } }]);
  assert.equal(a.isAgent, false);
  assert.equal(a.agent, null);
});

// ---------------------------------------------------------------- diff parsing
test("unified diff: statuses, renames, line numbers", () => {
  const files = parseUnifiedDiff([
    "diff --git a/a.py b/a.py", "index 1..2 100644", "--- a/a.py", "+++ b/a.py", "@@ -5,3 +5,3 @@ def f():", " x = 1", "-y = 2", "+y = 3", " z = 4",
    "diff --git a/old.py b/new.py", "similarity index 100%", "rename from old.py", "rename to new.py",
    "diff --git a/gone.py b/gone.py", "deleted file mode 100644", "--- a/gone.py", "+++ /dev/null", "@@ -1 +0,0 @@", "-print(1)",
    "diff --git a/img.png b/img.png", "new file mode 100644", "Binary files /dev/null and b/img.png differ",
  ].join("\r\n"));
  assert.deepEqual(files.map(f => [f.path, f.status]), [["a.py", "modified"], ["new.py", "renamed"], ["gone.py", "removed"], ["img.png", "added"]]);
  const rem = files[0].lines.find(l => l.t === "-"), add = files[0].lines.find(l => l.t === "+");
  assert.equal(rem.oldNo, 6);
  assert.equal(add.newNo, 6);
  assert.equal(files[1].oldPath, "old.py");
});

test("hunk parser: blocks split by context, no-newline marker ignored", () => {
  const lines = parseHunks("@@ -1,4 +1,4 @@\n-a\n+b\n c\n-d\n+e\n\\ No newline at end of file");
  const blocks = [...new Set(lines.filter(l => l.t !== " ").map(l => l.block))];
  assert.deepEqual(blocks, [0, 1]);
});

test("API files: removed file with no patch is marked patchMissing", () => {
  const [f] = api({ filename: "big_test.go", status: "removed", changes: 9000 });
  assert.equal(f.patchMissing, true);
  assert.equal(f.status, "removed");
});
