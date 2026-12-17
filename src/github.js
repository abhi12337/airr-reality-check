"use strict";
// Minimal GitHub REST client (global fetch, Node 18+). Talks only to GITHUB_API_URL with the runner's token.
// The token is never logged; error messages include only the HTTP status, the route and GitHub's message.

function client({ token, baseUrl = "https://api.github.com", fetchImpl = globalThis.fetch }) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "airr-reality-check",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  async function request(method, route, body) {
    const url = route.startsWith("http") ? route : baseUrl.replace(/\/$/, "") + route;
    const res = await fetchImpl(url, { method, headers: body ? { ...headers, "Content-Type": "application/json" } : headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const msg = data && data.message ? data.message : String(text).slice(0, 200);
      const err = new Error(`GitHub API ${method} ${route.replace(/\?.*$/, "")} -> ${res.status}: ${msg}`);
      err.status = res.status;
      throw err;
    }
    return { data, link: res.headers && typeof res.headers.get === "function" ? res.headers.get("link") : null };
  }

  // Follows Link: rel="next". `pick` extracts the array from wrapped responses (check-runs).
  async function paginate(route, pick = d => d, maxPages = 30) {
    const out = [];
    let next = route + (route.includes("?") ? "&" : "?") + "per_page=100";
    for (let i = 0; next && i < maxPages; i++) {
      const { data, link } = await request("GET", next);
      out.push(...(pick(data) || []));
      const m = link && /<([^>]+)>;\s*rel="next"/.exec(link);
      next = m ? m[1] : null;
    }
    return out;
  }

  return {
    request,
    paginate,
    getPull: (o, r, n) => request("GET", `/repos/${o}/${r}/pulls/${n}`).then(x => x.data),
    listFiles: (o, r, n) => paginate(`/repos/${o}/${r}/pulls/${n}/files`),
    listCommits: (o, r, n) => paginate(`/repos/${o}/${r}/pulls/${n}/commits`, d => d, 3),
    listCheckRuns: (o, r, sha) => paginate(`/repos/${o}/${r}/commits/${sha}/check-runs?filter=latest`, d => d && d.check_runs, 10),
    listStatuses: (o, r, sha) => request("GET", `/repos/${o}/${r}/commits/${sha}/status?per_page=100`).then(x => (x.data && x.data.statuses) || []),
    listWorkflowRuns: (o, r, sha) => request("GET", `/repos/${o}/${r}/actions/runs?head_sha=${sha}&per_page=30`).then(x => (x.data && x.data.workflow_runs) || []),
    listComments: (o, r, n) => paginate(`/repos/${o}/${r}/issues/${n}/comments`, d => d, 20),
    createComment: (o, r, n, body) => request("POST", `/repos/${o}/${r}/issues/${n}/comments`, { body }).then(x => x.data),
    updateComment: (o, r, id, body) => request("PATCH", `/repos/${o}/${r}/issues/comments/${id}`, { body }).then(x => x.data),
  };
}

// Create the Reality Check comment once, then keep editing the same one (found by the hidden marker).
async function upsertComment(api, o, r, n, body, marker) {
  const comments = await api.listComments(o, r, n);
  const mine = comments.find(c => typeof c.body === "string" && c.body.includes(marker));
  if (mine) return { action: "updated", comment: await api.updateComment(o, r, mine.id, body) };
  return { action: "created", comment: await api.createComment(o, r, n, body) };
}

module.exports = { client, upsertComment };
