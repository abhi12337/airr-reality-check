"use strict";
// Check 4: was this PR written by an AI coding agent? Signals, not proof: each one is shown so a human can judge.

const BOT_LOGINS = [
  ["GitHub Copilot coding agent", /^(copilot|copilot-swe-agent(\[bot\])?)$/i],
  ["Devin", /^devin-ai-integration(\[bot\])?$/i],
  ["Cursor", /^(cursor(\[bot\])?|cursor-agent(\[bot\])?|cursoragent)$/i],
  ["OpenAI Codex", /^(chatgpt-codex-connector(\[bot\])?|codex(\[bot\])?|openai-codex(\[bot\])?)$/i],
  ["Claude Code", /^(claude(\[bot\])?|claude-code(\[bot\])?)$/i],
  ["Google Jules", /^google-labs-jules(\[bot\])?$/i],
  ["Amazon Q Developer", /^amazon-q-developer(\[bot\])?$/i],
  ["OpenHands", /^(openhands-agent|openhands-ai(\[bot\])?|openhands(\[bot\])?)$/i],
  ["Factory Droid", /^factory-droid(\[bot\])?$/i],
  ["Sweep", /^sweep-ai(\[bot\])?$/i],
  ["Codegen", /^codegen-sh(\[bot\])?$/i],
];
const TEXT_SIGNALS = [
  ["Claude Code", /co-authored-by:\s*claude\b|generated with \[?claude code\]?|claude\.(?:ai|com)\/(?:code|claude-code)/i],
  ["GitHub Copilot coding agent", /co-authored-by:\s*copilot\b|co-authored-by:.*copilot-swe-agent/i],
  ["Cursor", /co-authored-by:\s*cursor(?: agent)?\b|cursoragent@cursor\.com|cursor\.com\/(?:agents|background-agent)/i],
  ["OpenAI Codex", /co-authored-by:\s*codex\b|chatgpt\.com\/codex\/tasks\//i],
  ["Devin", /co-authored-by:.*devin-ai-integration|app\.devin\.ai\/sessions\/|link to devin run/i],
  ["Google Jules", /co-authored-by:.*google-labs-jules|jules\.google\.com/i],
  ["OpenHands", /co-authored-by:\s*openhands\b/i],
  ["Amp", /co-authored-by:\s*amp\b|amp-thread(?:-id)?:/i],
  ["Aider", /^aider:\s|\(aider\)/im],
  ["Gemini CLI", /co-authored-by:\s*gemini\b/i],
  ["Factory Droid", /co-authored-by:.*factory-droid/i],
];
const BRANCH = [
  ["GitHub Copilot coding agent", /^copilot\//i], ["OpenAI Codex", /^codex\//i], ["Cursor", /^cursor\//i], ["Devin", /^devin\//i],
  ["Claude Code", /^claude\//i], ["OpenHands", /^openhands\//i], ["Sweep", /^sweep\//i],
];

function detectAgent(pr, commits) {
  const signals = [];
  const add = (agent, where, text) => { if (!signals.some(s => s.agent === agent && s.where === where)) signals.push({ agent, where, text: String(text).slice(0, 120) }); };
  const login = pr && pr.user && pr.user.login;
  if (login) for (const [a, re] of BOT_LOGINS) if (re.test(login)) add(a, "PR author", login);
  const ref = pr && pr.head && pr.head.ref;
  if (ref) for (const [a, re] of BRANCH) if (re.test(ref)) add(a, "branch name", ref);
  const body = (pr && pr.body) || "";
  for (const [a, re] of TEXT_SIGNALS) { const m = re.exec(body); if (m) add(a, "PR body", m[0]); }
  for (const c of commits || []) {
    const sha = (c.sha || "").slice(0, 7);
    const msg = (c.commit && c.commit.message) || "";
    for (const [a, re] of TEXT_SIGNALS) { const m = re.exec(msg); if (m) add(a, `commit ${sha}`, m[0]); }
    const authors = [c.author && c.author.login, c.committer && c.committer.login, c.commit && c.commit.author && c.commit.author.name].filter(Boolean);
    for (const who of authors) for (const [a, re] of BOT_LOGINS) if (re.test(who)) add(a, `commit ${sha} author`, who);
  }
  const strong = signals.filter(s => s.where !== "branch name");
  const counts = {};
  signals.forEach(s => { counts[s.agent] = (counts[s.agent] || 0) + (s.where === "branch name" ? 0.5 : 1); });
  const agent = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || null;
  // a branch name alone (e.g. "claude/fix") is a weak signal; it still counts, and is shown as such
  return { isAgent: signals.length > 0, agent, confidence: strong.length ? "high" : signals.length ? "low" : "none", signals: signals.slice(0, 10) };
}

module.exports = { detectAgent };
