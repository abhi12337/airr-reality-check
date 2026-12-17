"use strict";
// Check 3: retired or retiring AI model IDs on lines ADDED by the PR. Data: models.json (vendors' deprecation pages).
const fs = require("fs");
const path = require("path");

const SITE = "https://aireviewready.in";
const EXT = /\.(py|js|mjs|cjs|ts|mts|cts|tsx|jsx|go|rb|java|kt|cs|php|rs|swift|scala|dart|ex|exs|ya?ml|json|toml|ini|cfg|conf|env|properties|tf|ipynb|sh|sql)$/i;
const SKIP = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Cargo\.lock|composer\.lock|go\.sum|models\.json)$|(^|\/)(node_modules|vendor|dist|build)\//;

function loadModels(file) {
  return JSON.parse(fs.readFileSync(file || path.join(__dirname, "..", "..", "models.json"), "utf8"));
}

function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
// Same matching rule as ai-model-shutdown-check: long IDs as whole tokens; short IDs only quoted or after a model key.
function matcher(id) {
  const b = "[A-Za-z0-9._@:/-]";
  if (id.length >= 7) return new RegExp(`(?<!${b})${esc(id)}(?!${b})`);
  return new RegExp(`(["'\`])${esc(id)}\\1|model[\\w-]*["']?\\s*[:=]\\s*["']?${esc(id)}(?!${b})`, "i");
}
function daysUntil(iso, now) {
  const d = new Date(now);
  const today = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.round((Date.parse(iso + "T00:00:00Z") - today) / 864e5);
}

function checkModels(files, data, now, opts = {}) {
  const models = data.models.map(m => ({ ...m, re: matcher(m.id) }));
  const findings = [];
  const seen = new Set();
  for (const f of files) {
    const p = f.path;
    if (!p || f.status === "removed" || SKIP.test(p)) continue;
    const base = p.split("/").pop();
    if (!EXT.test(p) && !base.startsWith(".env") && !(opts.includeDocs && /\.mdx?$/i.test(p))) continue;
    const removed = f.lines.filter(l => l.t === "-").map(l => l.text).join("\n");
    for (const l of f.lines) {
      if (l.t !== "+" || l.text.length > 2000) continue;
      for (const m of models) {
        if (l.text.indexOf(m.id) < 0 || !m.re.test(l.text)) continue;
        if (m.re.test(removed)) continue;                       // already used before this PR: not added by it
        const key = `${p}:${l.newNo}:${m.id}:${m.platform}`;
        if (seen.has(key)) continue; seen.add(key);
        const days = daysUntil(m.shutdown, now);
        const when = days < 0 ? `was shut down on ${m.shutdown} (${-days} day${days === -1 ? "" : "s"} ago)` : days === 0 ? `shuts down TODAY (${m.shutdown})` : `shuts down on ${m.shutdown} (in ${days} day${days === 1 ? "" : "s"})`;
        findings.push({
          check: "models", rule: days <= 0 ? "model-retired" : "model-retiring", severity: days <= 0 ? "fail" : "review", file: p, line: l.newNo,
          title: `\`${m.id}\` ${when} on ${m.platform}`,
          evidence: [{ file: p, line: l.newNo, text: l.text.trim().slice(0, 140) }],
          fix: `Use ${m.replacement ? "`" + m.replacement + "`" : "a current model"} instead (vendor's recommended replacement). Source: ${m.source}`,
          model: { id: m.id, platform: m.platform, shutdown: m.shutdown, days, replacement: m.replacement || null, source: m.source, page: `${SITE}${m.page}?s=prc` },
        });
      }
    }
  }
  return findings;
}

module.exports = { checkModels, loadModels, matcher, daysUntil };
