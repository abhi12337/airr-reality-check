"use strict";
// Markdown for the PR comment and the job summary. Written for two readers: the human reviewer and
// the AI agent that opened the PR (it gets a numbered fix list and a hidden JSON block).

const MARKER = "<!-- airr-reality-check -->";
const FOOTER = "Checked by AIRR Reality Check · free for public and private repos · https://aireviewready.in/reality-check/?s=prc";
const MAX = 60000;
const LABEL = { fail: "FAIL", review: "REVIEW", info: "NOTE" };

const cell = t => String(t == null ? "" : t).replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
function code(t) {
  t = String(t).replace(/\r?\n/g, " ");
  const ticks = (t.match(/`+/g) || []).reduce((m, s) => Math.max(m, s.length), 0);
  const f = "`".repeat(ticks + 1);
  return ticks ? `${f} ${t} ${f}` : `${f}${t}${f}`;
}
const loc = (file, line) => file ? (line ? `${file}:${line}` : file) : null;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

function headline(r) {
  if (r.verdict === "FAIL") return `${plural(r.counts.fail, "problem")} to fix before merge${r.counts.review ? `, ${r.counts.review} to review` : ""}.`;
  const strong = r.findings.filter(f => f.unproven).length;
  if (r.verdict === "REVIEW" && strong) return `${plural(r.counts.review, "change")} need${r.counts.review === 1 ? "s" : ""} a human look before merge (${strong} strong signal${strong === 1 ? "" : "s"}, listed first).`;
  if (r.verdict === "REVIEW") return `Nothing proven wrong, but ${plural(r.counts.review, "change")} need${r.counts.review === 1 ? "s" : ""} a human look before merge.`;
  return "What the PR says matches what happened. No tests removed or weakened, no retired model IDs added.";
}

function agentLine(a) {
  if (!a || !a.isAgent) return "Agent PR: no agent signals found (checked anyway)";
  const mine = a.signals.filter(x => x.agent === a.agent);
  const s = mine.find(x => x.where !== "branch name") || mine[0] || a.signals[0];
  return `Agent PR: yes, ${a.agent} (${s.where}: ${code(s.text)}${a.confidence === "low" ? ", weak signal" : ""})`;
}

function ciLine(r) {
  if (!r.ci) return "";
  const s = r.ci.summary;
  if (!s.total) return r.ci.notStarted ? `CI on head commit: ${r.ci.notStarted}` : "CI on head commit: no checks reported";
  const parts = [`${s.passed} passed`];
  if (s.failed) parts.push(`${s.failed} failed`);
  if (s.pending) parts.push(`${s.pending} still running`);
  if (s.off) parts.push(`${s.off} skipped/cancelled`);
  return `CI on head commit: ${plural(s.total, "check")}, ${parts.join(", ")}${r.ci.waitedSeconds ? ` (waited ${r.ci.waitedSeconds} s)` : ""}`;
}

function findingBlock(f) {
  const lines = [`- **${LABEL[f.severity]}${f.unproven ? " (strong signal)" : ""}** ${f.title}`];
  for (const e of f.evidence || []) {
    if (!e.file) continue;
    lines.push(`  - ${code(loc(e.file, e.line))} ${code(e.text)}`);
  }
  if (f.fix && f.severity !== "info") lines.push(`  - Fix: ${f.fix}`);
  return lines.join("\n");
}

function section(title, list, emptyText, shown) {
  const all = list.filter(f => f.severity !== "info");
  const main = all.filter(f => !shown || shown.has(f));
  const hidden = all.length - main.length;
  const notes = list.filter(f => f.severity === "info");
  const out = [`#### ${title}`];
  out.push(main.length ? main.map(findingBlock).join("\n") : all.length ? "" : emptyText);
  if (hidden) out.push(`- ...and ${plural(hidden, "more finding")} here (every finding is in the job summary of this run and in the evidence JSON).`);
  if (notes.length) out.push(`\n<details><summary>${plural(notes.length, "note")} (not problems)</summary>\n\n${notes.map(findingBlock).join("\n")}\n\n</details>`);
  return out.join("\n");
}

function agentFixList(r) {
  const todo = r.findings.filter(f => f.severity !== "info");
  if (!todo.length) return "";
  const items = todo.slice(0, 25).map((f, i) => {
    const where = loc(f.file, f.line);
    return `${i + 1}. ${where ? `[${where}] ` : ""}${f.fix}`;
  });
  if (todo.length > 25) items.push(`${todo.length - 25} more in the evidence JSON.`);
  return [
    "#### For the AI agent that opened this PR",
    "Do these, push a new commit, and this comment updates itself. Fix the code, not the tests. In the PR description, report only what CI shows.",
    items.join("\n"),
  ].join("\n");
}

function hiddenJson(r) {
  const slim = { verdict: r.verdict, headSha: r.pr && r.pr.headSha, findings: r.findings.filter(f => f.severity !== "info").slice(0, 40)
    .map(f => ({ rule: f.rule, severity: f.severity, file: f.file, line: f.line, fix: f.fix })) };
  return `<!-- airr-reality-check:json ${JSON.stringify(slim).replace(/--/g, "-\\u002d")} -->`;
}

const CAP = 10;   // findings shown in the PR comment; the job summary shows all
function render(r, { marker = true, cap = CAP } = {}) {
  if (r.skipped) {
    return [marker ? MARKER : "", `### AIRR Reality Check: skipped`, `${r.reason}.`, "", `<sub>${FOOTER}</sub>`].filter(Boolean).join("\n");
  }
  const by = c => r.findings.filter(f => f.check === c);
  const todo = r.findings.filter(f => f.severity !== "info");
  const shown = todo.length > cap ? new Set(todo.slice(0, cap)) : null;
  const claimF = by("claims").filter(f => f.severity === "info" || !shown || shown.has(f));
  const claimRows = r.claims.length
    ? ["| Claim | Where | What actually happened | Result |", "|---|---|---|---|",
      ...r.claims.map(c => `| "${cell(c.quote)}" | ${cell(c.where)} | ${cell(c.reality)} | ${c.result === "consistent" ? "OK" : c.severity === "info" ? cell(c.result) : `**${LABEL[c.severity]}${c.unproven ? " (strong signal)" : ""}** (${c.result})`} |`)].join("\n")
    : "No claims found in the PR title, body or commit messages (\"tests pass\", \"verified\", \"deployed\"...).";
  const parts = [
    marker ? MARKER : "",
    `### AIRR Reality Check: ${r.verdict}`,
    "",
    `**${headline(r)}**`,
    "",
    `${agentLine(r.agent)} · head ${code(String((r.pr && r.pr.headSha) || "").slice(0, 7) || "unknown")} · ${ciLine(r)}`,
    "",
    "#### 1. Claims vs reality",
    claimRows,
    claimF.length ? "\n" + claimF.map(findingBlock).join("\n") : "",
    shown && claimF.length < by("claims").length ? `- ...and ${plural(by("claims").length - claimF.length, "more finding")} here (see the job summary).` : "",
    "",
    shown ? `> Showing ${cap} of ${todo.length} findings, most important first.` : "",
    section("2. Test changes", by("tests"), "No tests deleted, skipped or weakened, and no test configuration loosened.", shown),
    "",
    section("3. Retired AI model IDs added", by("models"), `No retired or retiring model IDs on added lines (${r.data.modelCount} IDs, data checked ${r.data.modelsChecked}).`, shown),
    "",
    agentFixList(r),
    r.notes.length ? "\n" + r.notes.map(n => `> ${n}`).join("\n") : "",
    "",
    "---",
    `<sub>${FOOTER}</sub><br><sub>Deterministic checks, no AI judging: every finding points at a line. REVIEW items can be legitimate; a human decides.${r.findings.some(f => f.unproven) ? " A check reports FAIL only after it has proven at least 80% precise on real agent PRs; until then its findings are REVIEW (strong signal)." : ""}</sub>`,
    marker ? hiddenJson(r) : "",
  ];
  let md = parts.filter(p => p !== null && p !== undefined).join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  if (md.length > MAX) md = md.slice(0, MAX - 400) + `\n\n... (cut: comment too long; see the evidence JSON for every finding)\n\n<sub>${FOOTER}</sub>\n`;
  return md;
}

module.exports = { render, MARKER, FOOTER };
