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
// Long IDs match as whole tokens. Short IDs only quoted or after a model key; the bare o-series IDs ("o1", "o3", "o3-pro")
// also need a model word on the line, so `orgId: 'o1'` is not read as the OpenAI model.
function matcher(id) {
  const b = "[A-Za-z0-9._@:/-]";
  if (id.length >= 7) return new RegExp(`(?<!${b})${esc(id)}(?!${b})`);
  return new RegExp(`(["'\`])${esc(id)}\\1|model[\\w-]*["']?\\s*[:=]\\s*["']?${esc(id)}(?!${b})`, "i");
}
const MODEL_WORD = /model|engine|llm|openai|reasoning|completion|chat|deployment|azure|responses|assistant/i;
function inModelContext(id, text) {
  if (id.length >= 7 || !/^o\d/.test(id)) return true;
  if (new RegExp(`model[\\w-]*["']?\\s*[:=]\\s*["']?${esc(id)}\\b`, "i").test(text)) return true;
  return MODEL_WORD.test(text.split(id).join(" "));
}

// Code that moves users AWAY from a retired model is not "using" it: legacy/deprecated/deny lists, old -> new
// mappings, catalog entries that disable the model, comments documenting the retirement.
const AWAY = /legacy|deprecat|retire|sunset|shut_?down|obsolete|\bdisabled|deny|denied|blocklist|\bblocked|blacklist|unsupported|migrat|old_?models?|outdated|end_?of_?life|\beol\b|removed_?models?|forbidden|banned|not_?allowed|invalid_?models?/i;
const DISABLED_VALUE = /^["'`]?\s*[:=]\s*(?:\[\s*\]|\{\s*\}|null|nil|None|false|False|["'`](?:deprecated|retired|disabled|removed|shutdown|unavailable)["'`])/i;
const FLAGS = /\b(?:deprecated|is_?deprecated|retired|disabled|shutdown|shut_?down_?(?:date|at)?|deprecation_?date|sunset|end_?of_?life|eol)["'`]?\s*[:=]\s*(?:true|True|["'`]?\d{4}-\d\d|["'`]\w)|\b(?:enabled|available|active)["'`]?\s*[:=]\s*(?:false|False)\b/i;
const isCommentLine = t => /^\s*(#|\/\/|\/\*|\*|<!--|--|;)/.test(t);
const indent = t => t.match(/^\s*/)[0].replace(/\t/g, "    ").length;
function awayFromModel(lines, idx, id) {
  const t = lines[idx].text;
  if (isCommentLine(t)) return "comment";
  const at = t.indexOf(id);
  const after = t.slice(at + id.length);
  if (DISABLED_VALUE.test(after)) return "disabled entry";
  if (/^["'`]?\s*(?::|=>|->|→)\s*["'`]?[a-z][\w.:/-]*\d/i.test(after)) return "old -> new mapping";
  if (AWAY.test(t.replace(id, " "))) return "migration or deny list";
  // the object/list this line sits in: up to 2 enclosing lines (smaller indent) and the next few lines of the same entry
  let cur = indent(t), levels = 0;
  for (let k = idx - 1; k >= 0 && k >= idx - 40 && levels < 2; k--) {
    const p = lines[k];
    if (p.t === "-" || !p.text.trim()) continue;
    if (indent(p.text) >= cur) continue;
    cur = indent(p.text); levels++;
    if (AWAY.test(p.text)) return "migration or deny list";
  }
  const mine = indent(t);
  for (let k = idx; k < lines.length && k <= idx + 6; k++) {
    const n = lines[k];
    if (n.t === "-") continue;
    if (k > idx && indent(n.text) < mine) break;
    if (FLAGS.test(n.text)) return "deprecated/disabled entry";
  }
  return null;
}

// Which Google platform does this code call? Same model ID can retire on different dates on each.
const VERTEX = /vertex|aiplatform|GOOGLE_CLOUD_PROJECT|GOOGLE_CLOUD_LOCATION|publishers\/google|vertexai\s*[:=]\s*true/i;
const GEMINI_API = /GEMINI_API_KEY|GOOGLE_API_KEY|GOOGLE_GENERATIVE_AI_API_KEY|generativelanguage\.googleapis|GoogleGenerativeAI|@google\/generative-ai|google\.generativeai|genai\.Client\(\s*api_key|GoogleGenAI\(\s*\{\s*apiKey|ai\.google\.dev|aistudio\.google/i;
function platformHint(text) {
  const v = VERTEX.test(text), g = GEMINI_API.test(text);
  return v === g ? null : v ? "Vertex AI / Agent Platform" : "Gemini API";
}

function daysUntil(iso, now) {
  const d = new Date(now);
  const today = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.round((Date.parse(iso + "T00:00:00Z") - today) / 864e5);
}
const isTestPath = p => /(^|\/)(tests?|__tests__|spec|specs|e2e|fixtures?|testdata|__mocks__)\//i.test(p) || /[._-](test|spec)\.[a-z]+$|(^|\/)test_[^/]+$|_test\.[a-z]+$/i.test(p);

function checkModels(files, data, now, opts = {}) {
  const byId = new Map();
  for (const m of data.models) { if (!byId.has(m.id)) byId.set(m.id, { id: m.id, re: matcher(m.id), entries: [] }); byId.get(m.id).entries.push(m); }
  const ids = [...byId.values()];
  const findings = [];
  const prHint = platformHint(files.map(f => f.lines.filter(l => l.t !== "-").map(l => l.text).join("\n")).join("\n"));
  for (const f of files) {
    const p = f.path;
    if (!p || f.status === "removed" || SKIP.test(p)) continue;
    const base = p.split("/").pop();
    if (!EXT.test(p) && !base.startsWith(".env") && !(opts.includeDocs && /\.mdx?$/i.test(p))) continue;
    const removed = f.lines.filter(l => l.t === "-").map(l => l.text).join("\n");
    const hint = platformHint(f.lines.filter(l => l.t !== "-").map(l => l.text).join("\n")) || prHint;
    f.lines.forEach((l, idx) => {
      if (l.t !== "+" || l.text.length > 2000) return;
      for (const m of ids) {
        if (l.text.indexOf(m.id) < 0 || !m.re.test(l.text)) continue;
        if (m.re.test(removed)) continue;                       // already used before this PR: not added by it
        if (!inModelContext(m.id, l.text)) continue;
        if (awayFromModel(f.lines, idx, m.id)) continue;
        // one finding per model ID and line, whatever the number of platforms
        let entries = m.entries;
        const google = entries.every(e => /Gemini API|Vertex/.test(e.platform));
        if (google && hint) { entries = entries.filter(e => e.platform === hint); if (!entries.length) continue; }   // not retired on the platform this code uses
        const eff = entries.slice().sort((a, b) => b.shutdown.localeCompare(a.shutdown))[0];  // unknown platform: judge by the latest date
        const others = m.entries.filter(e => e !== eff);
        const days = daysUntil(eff.shutdown, now);
        const when = days < 0 ? `was shut down on ${eff.shutdown} (${-days} day${days === -1 ? "" : "s"} ago)` : days === 0 ? `shuts down TODAY (${eff.shutdown})` : `shuts down on ${eff.shutdown} (in ${days} day${days === 1 ? "" : "s"})`;
        const inTest = isTestPath(p);
        let severity = days <= 0 ? "fail" : "review";
        if (inTest) severity = "review";
        findings.push({
          check: "models", rule: days <= 0 ? "model-retired" : "model-retiring", severity, file: p, line: l.newNo,
          title: `\`${m.id}\` ${when} on ${eff.platform}${others.length ? ` (${others.map(o => `${o.platform}: ${o.shutdown}`).join("; ")})` : ""}${inTest ? " (in a test file)" : ""}`,
          evidence: [{ file: p, line: l.newNo, text: l.text.trim().slice(0, 140) }],
          fix: `Use ${eff.replacement ? "`" + eff.replacement + "`" : "a current model"} instead (vendor's recommended replacement). Source: ${eff.source}`,
          model: { id: m.id, platform: eff.platform, platforms: m.entries.map(e => e.platform), shutdown: eff.shutdown, days, replacement: eff.replacement || null, source: eff.source, page: `${SITE}${eff.page}?s=prc` },
        });
      }
    });
  }
  return findings;
}

module.exports = { checkModels, loadModels, matcher, daysUntil, awayFromModel, platformHint };
