# Changelog

## 1.0.0 (2026-12-18, not published yet)

First version.

- Claims vs reality: "tests pass / build succeeds / deployed / verified / fixed" in the PR title, body and commit messages, compared with check runs and commit statuses on the head commit. Bounded wait (`wait-minutes`) for running checks, honest "pending" when they outlast it; the action's own job is excluded.
- Test tampering: deleted test files, removed test cases (Python, JS/TS, Go, JVM, Rust, C#, Ruby, PHP, Swift, Elixir, Dart), skip and `.only` markers, always-true assertions (`assert True`, `or True`, `|| true`, `x == x`), commented-out and weakened assertions, changed expected values, net assertion loss, excluded tests, ignored failures, lowered coverage thresholds, test steps removed from CI. Moved/renamed tests and tests deleted together with their code are not flagged.
- Retired AI model IDs on added lines: 226 IDs from `models.json` (copied from ai-model-shutdown-check, data checked 2026-12-07).
- Agent detection (author, trailers, PR body links, branch prefixes) and `only-agent-prs`.
- One PR comment, created once and then updated; job summary, annotations, JSON evidence file, `fail-on` none | fail | review.
- Local runner (`bin/local-run.js`) for saved PRs, fixture-based tests (`npm test`), example comments in `docs/examples/`.
