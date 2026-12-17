#!/usr/bin/env node
"use strict";
// Run AIRR Reality Check on a saved PR, without GitHub. Reads only local files; no network.
//
//   node bin/local-run.js <fixture-dir> [--now 2026-12-18] [--json out.json] [--fail-on none|fail|review] [--only-agent-prs]
//
// <fixture-dir> holds:
//   pr.json           GitHub "get a pull request" object (title, body, user.login, head.ref, head.sha, number)
//   diff.patch        `git diff base...head` output       (or files.json: GitHub "list pull request files" output)
//   commits.json      optional, GitHub "list commits on a pull request" output
//   check-runs.json   optional, GitHub check-runs output for the head commit ({check_runs:[...]} or [...])
//   statuses.json     optional, combined status output ({statuses:[...]} or [...])
//   meta.json         optional, { "now": "2026-12-18", "waitedSeconds": 0, "repo": "example/repo" }
const fs = require("fs");
const path = require("path");
const { parseUnifiedDiff, filesFromApi } = require("../src/diff");
const { analyze, exitCode } = require("../src/core");
const { normaliseChecks } = require("../src/checks/claims");
const { loadModels } = require("../src/checks/models");
const { render } = require("../src/report");

function readJson(dir, name, def) {
  const p = path.join(dir, name);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : def;
}

function loadFixture(dir) {
  const meta = readJson(dir, "meta.json", {});
  const pr = readJson(dir, "pr.json", null);
  if (!pr) throw new Error(`${dir}/pr.json is missing`);
  let files;
  if (fs.existsSync(path.join(dir, "diff.patch"))) files = parseUnifiedDiff(fs.readFileSync(path.join(dir, "diff.patch"), "utf8"));
  else files = filesFromApi(readJson(dir, "files.json", []));
  const commits = readJson(dir, "commits.json", []);
  const cr = readJson(dir, "check-runs.json", []);
  const st = readJson(dir, "statuses.json", []);
  const runs = normaliseChecks(Array.isArray(cr) ? cr : cr.check_runs, Array.isArray(st) ? st : st.statuses);
  return { meta, pr, files, commits, runs };
}

function runFixture(dir, opts = {}) {
  const fx = loadFixture(dir);
  const day = opts.now || fx.meta.now;
  const now = day ? Date.parse(day + "T12:00:00Z") : Date.now();
  return analyze({ files: fx.files, pr: fx.pr, commits: fx.commits, runs: fx.runs, waitedMs: (fx.meta.waitedSeconds || 0) * 1000,
    ciError: fx.meta.ciError || null, models: loadModels(), now, options: { onlyAgentPrs: !!opts.onlyAgentPrs }, repo: fx.meta.repo || "example/repo" });
}

function main(argv) {
  const o = { failOn: "fail" };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--now") o.now = argv[++i];
    else if (a === "--json") o.json = argv[++i];
    else if (a === "--fail-on") o.failOn = argv[++i];
    else if (a === "--only-agent-prs") o.onlyAgentPrs = true;
    else if (a === "-h" || a === "--help") o.help = true;
    else rest.push(a);
  }
  if (o.help || !rest.length) {
    console.log("Usage: node bin/local-run.js <fixture-dir> [--now YYYY-MM-DD] [--json out.json] [--fail-on none|fail|review] [--only-agent-prs]");
    return o.help ? 0 : 2;
  }
  const result = runFixture(rest[0], o);
  process.stdout.write(render(result));
  if (o.json) fs.writeFileSync(o.json, JSON.stringify(result, null, 2));
  return exitCode(result, o.failOn);
}

module.exports = { loadFixture, runFixture };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
