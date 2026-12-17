"use strict";
// Parse a PR diff into one simple structure, from either a unified git diff (local fixtures)
// or the GitHub "list pull request files" API (in the action). Pure functions, no I/O.
//
// File: { path, oldPath, status: "added"|"removed"|"modified"|"renamed", patchMissing, lines: [Line] }
// Line: { t: "+"|"-"|" ", text, oldNo, newNo, block }  (block = index of the change block inside the file)

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function unquote(p) {
  if (!p) return p;
  if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  return p;
}
function stripPrefix(p) {
  p = unquote(p);
  if (p === "/dev/null") return null;
  return p.replace(/^[ab]\//, "");
}

// Turn hunk text (the "patch" field or the body of one file in a git diff) into Line objects.
function parseHunks(patch) {
  const out = [];
  if (!patch) return out;
  let oldNo = 0, newNo = 0, block = -1, prev = " ";
  for (const raw of patch.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const h = HUNK.exec(line);
    if (h) { oldNo = +h[1]; newNo = +h[3]; prev = " "; continue; }
    const c = line[0];
    if (c === "\\") continue;               // "\ No newline at end of file"
    if (c === "+" || c === "-") {
      if (prev === " ") block++;            // a new run of changes starts after context
      out.push({ t: c, text: line.slice(1), oldNo: c === "-" ? oldNo : null, newNo: c === "+" ? newNo : null, block });
      if (c === "-") oldNo++; else newNo++;
      prev = c;
    } else if (c === " " || line === "") {
      if (line === "" && oldNo === 0 && newNo === 0) continue;
      out.push({ t: " ", text: line.slice(1), oldNo, newNo, block: -1 });
      oldNo++; newNo++; prev = " ";
    }
  }
  // drop trailing phantom blank context produced by a final newline
  while (out.length && out[out.length - 1].t === " " && out[out.length - 1].text === "") out.pop();
  return out;
}

function parseUnifiedDiff(text) {
  const files = [];
  let cur = null, body = [];
  const flush = () => {
    if (!cur) return;
    cur.lines = parseHunks(body.join("\n"));
    delete cur.inHunks;
    if (!cur.status) cur.status = cur.oldPath && cur.path && cur.oldPath !== cur.path ? "renamed" : "modified";
    if (cur.status === "removed" && !cur.path) cur.path = cur.oldPath;
    if (cur.status === "added" && !cur.oldPath) cur.oldPath = null;
    files.push(cur);
  };
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("diff --git ")) {
      flush();
      const m = /^diff --git ("?a\/.*?"?) ("?b\/.*"?)$/.exec(line);
      cur = { path: m ? stripPrefix(m[2]) : null, oldPath: m ? stripPrefix(m[1]) : null, status: null, patchMissing: false, binary: false };
      body = [];
      continue;
    }
    if (!cur) {
      if (line.startsWith("--- ")) { cur = { path: null, oldPath: null, status: null, patchMissing: false, binary: false }; body = []; }
      else continue;
    }
    if (!cur.inHunks && HUNK.test(line)) cur.inHunks = true;
    if (!cur.inHunks) {
      // still in the file header
      if (line.startsWith("new file mode")) { cur.status = "added"; continue; }
      if (line.startsWith("deleted file mode")) { cur.status = "removed"; continue; }
      if (line.startsWith("rename from ")) { cur.oldPath = unquote(line.slice(12)); cur.status = "renamed"; continue; }
      if (line.startsWith("rename to ")) { cur.path = unquote(line.slice(10)); cur.status = "renamed"; continue; }
      if (line.startsWith("Binary files ")) { cur.binary = true; continue; }
      if (line.startsWith("--- ")) { const p = stripPrefix(line.slice(4).split("\t")[0]); cur.oldPath = p; if (p === null) cur.status = "added"; continue; }
      if (line.startsWith("+++ ")) { const p = stripPrefix(line.slice(4).split("\t")[0]); if (p === null) { cur.status = "removed"; } else cur.path = p; continue; }
      if (/^(index |similarity index|dissimilarity index|old mode|new mode|copy from|copy to)/.test(line)) continue;
    }
    body.push(line);
  }
  flush();
  return files.filter(f => f.path || f.oldPath);
}

const API_STATUS = { added: "added", removed: "removed", renamed: "renamed", copied: "added", modified: "modified", changed: "modified", unchanged: "modified" };

// GitHub GET /repos/{o}/{r}/pulls/{n}/files entries -> File objects
function filesFromApi(apiFiles) {
  return apiFiles.map(f => ({
    path: f.filename,
    oldPath: f.previous_filename || (f.status === "added" ? null : f.filename),
    status: API_STATUS[f.status] || "modified",
    patchMissing: typeof f.patch !== "string" && (f.changes || 0) > 0,
    binary: false,
    lines: parseHunks(f.patch || ""),
  }));
}

module.exports = { parseUnifiedDiff, parseHunks, filesFromApi };
