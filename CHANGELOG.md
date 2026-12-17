# Changelog

## 1.1.0 (2026-12-18)

Accuracy release. v1.0 was measured on 570 real AI-agent pull requests: its FAIL findings were right only 0-25% of the time. This release fixes the causes and adds a rule: a check may report FAIL only after it is measured at 80% precision or more on at least 5 hand-labelled real cases. No FAIL check has cleared that bar yet, so **v1.1.0 never reports FAIL and the default `fail-on: fail` never fails the job**; the would-be FAIL findings are REVIEW, marked "strong signal" and listed first. Use `fail-on: review` to block on them. Details in the README, section Accuracy.

- Skips: a skip that only fires when something is missing (`skipTest` in `except ImportError`, `pytest.skip` under `if not ENV`, Ruby `skip ... if/unless`, `pytest.importorskip`, Go `if testing.Short()`) and any skip inside a brand-new test are REVIEW, not FAIL.
- Removed tests: "removed together with its code" now also matches the module the test imports, functions and methods the removed test calls, and call chains (`db.shop.findFirst`) removed from the source; a deleted test file with a new test file for the same code (ported to another language) is REVIEW "rewritten or ported?". Removed assertions on removed code no longer count as "fewer assertions".
- Model IDs: short IDs (`o1`, `o3`, `o3-pro`) need a model context; IDs in legacy / deprecated / deny lists, old -> new mappings, catalog entries that disable a model, and comments are not "added usage"; one finding per ID and line instead of one per platform; the Gemini API vs Vertex AI date is chosen from the code when it shows which one it calls; IDs in test files are REVIEW at most.
- Claims: "deployed", "verified" and "fixed" need a statement form ("deployed to staging", "I verified", "Fixes #12"), not noun phrases or adjectives ("the deployed commit", "the resolved path must...", "3/13 slots verified"); "5 failed, 1 passed" and `✅ test(scope):` commit subjects are not pass claims; a modal right after the match ("... must stay") cancels it.
- Claims vs CI: AI review bots, scanners and bookkeeping checks are not evidence that tests or builds ran (a claim backed only by them is REVIEW "unverified"); a claim that names a check is compared with that check; unit-test claims are not contradicted by e2e lanes; narrow claims (specific tests or files) and PRs that say some tests fail on purpose are REVIEW with the reason; a failure in a job not named like a test job is REVIEW "may or may not run the tests", never a contradiction; Vercel/Netlify previews count as build evidence; "Fixed"/"Closes #N" vs a red check is a note only.
- CI that never ran: when no check exists on the head commit, the workflow runs are read (optional `actions: read`) to say "CI failed to start" or "waiting for approval" instead of "no CI ran".
- "Expected value changed" only when the expected side changed, not the input.
- The PR comment shows the first 10 findings (strong signals first) and says how many more; the job summary lists all.
- 47 new regression tests built from every labelled real-world case (anonymised), 128 tests in total. Still zero dependencies.

## 1.0.1 (2026-12-18)

- Shorter `action.yml` description for the Marketplace; footer: free for public and private repos.

## 1.0.0 (2026-12-18)

First version.

- Claims vs reality: "tests pass / build succeeds / deployed / verified / fixed" in the PR title, body and commit messages, compared with check runs and commit statuses on the head commit. Bounded wait (`wait-minutes`) for running checks, honest "pending" when they outlast it; the action's own job is excluded.
- Test tampering: deleted test files, removed test cases (Python, JS/TS, Go, JVM, Rust, C#, Ruby, PHP, Swift, Elixir, Dart), skip and `.only` markers, always-true assertions (`assert True`, `or True`, `|| true`, `x == x`), commented-out and weakened assertions, changed expected values, net assertion loss, excluded tests, ignored failures, lowered coverage thresholds, test steps removed from CI. Moved/renamed tests and tests deleted together with their code are not flagged.
- Retired AI model IDs on added lines: 226 IDs from `models.json` (copied from ai-model-shutdown-check, data checked 2026-12-07).
- Agent detection (author, trailers, PR body links, branch prefixes) and `only-agent-prs`.
- One PR comment, created once and then updated; job summary, annotations, JSON evidence file, `fail-on` none | fail | review.
- Local runner (`bin/local-run.js`) for saved PRs, fixture-based tests (`npm test`), example comments in `docs/examples/`.
