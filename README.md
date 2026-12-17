# AIRR Reality Check

**AI agents say "done". Reality Check shows what actually happened.**

A GitHub Action for pull requests opened by AI coding agents (Claude Code, OpenAI Codex, GitHub Copilot coding agent, Cursor, Devin, Jules and others). It reads the PR and posts one comment that answers three questions:

1. **Did the agent tamper with the tests?** Test files or test cases deleted, `skip` / `.only` added, assertions removed, weakened or made always-true, coverage thresholds lowered, test failures ignored in CI.
2. **Is what the PR says true?** "All tests pass ✅", "build succeeds", "deployed", "verified" in the PR title, body or commit messages, compared with the real check runs and statuses on the head commit.
3. **Did it add a retired AI model ID?** Model IDs that are shut down or scheduled to shut down (226 IDs, OpenAI / Claude / Gemini / Vertex AI), on added lines only.

Every check is deterministic: no LLM judges anything, and every finding points at a `file:line` or at the claim and the failing check. The comment ends with a numbered fix list written so the agent that opened the PR can act on it.

**It does not turn your CI red on a guess.** A check may report FAIL only after it has been measured on real AI-agent PRs at 80% precision or better, on at least 5 hand-checked cases. In v1.1.0 no FAIL check has cleared that bar yet, so everything it finds is reported as REVIEW, with the strongest signals marked and listed first. See [Accuracy](#accuracy).

Example comments built from the test fixtures (not real repositories): [REVIEW with strong signals](docs/examples/fail.md) · [REVIEW](docs/examples/review.md) · [PASS](docs/examples/pass.md)

```
### AIRR Reality Check: REVIEW
2 changes need a human look before merge (2 strong signals, listed first).

| Claim              | Where   | What actually happened                  | Result                               |
| "All tests pass ✅" | PR body | `test (3.12)` failed on the head commit | REVIEW (strong signal) (contradicted) |

- REVIEW (strong signal) 2 tests removed from tests/test_refunds.py and not added anywhere else:
  test_refund_rejects_negative_amount, test_partial_refund_rounds_half_up
```

## Install (one step)

`.github/workflows/reality-check.yml`:

```yaml
name: AIRR Reality Check
on:
  pull_request:
    types: [opened, synchronize, reopened, edited]   # "edited": re-check when the PR description changes
permissions:
  contents: read
  pull-requests: write   # post / update the one comment
  checks: read           # read check runs on the head commit
  statuses: read         # read commit statuses (external CI, Vercel, Netlify...)
  actions: read          # optional: tells "CI failed to start / waits for approval" from "no CI ran"
jobs:
  reality-check:
    runs-on: ubuntu-latest
    steps:
      - uses: abhi12337/airr-reality-check@v1
```

No `actions/checkout` is needed: the action reads the diff, commits and checks through the GitHub API and never runs code from the PR.

| Input | Default | Meaning |
|---|---|---|
| `fail-on` | `fail` | `none`: never fail the job. `fail`: fail when the verdict is FAIL (only checks that passed the [accuracy bar](#accuracy) can give FAIL; in v1.1.0 none has yet, so the default never fails the job). `review`: fail on FAIL or REVIEW, strong signals included: use it if you want to block merges now and accept some false alarms |
| `only-agent-prs` | `false` | `true`: only check PRs with AI-agent signals; other PRs are skipped without a comment |
| `wait-minutes` | `5` | If the PR claims tests/build/deploy succeeded, wait up to this long for the other checks on the head commit to finish (0-60). Only used when there is a claim to verify |
| `comment` | `true` | Post one PR comment and keep editing it on every run (found by a hidden marker) |
| `evidence-path` | `airr-reality-check.json` | Where the JSON evidence file is written (relative to the workspace) |
| `pr-number` | | For events other than `pull_request` (e.g. `workflow_dispatch`) |
| `self-check-run-id` | | Optional: this job's check run id, so the action never waits for itself. Without it, it recognises its own job by run id + job name |
| `include-docs` | `false` | Also look for retired model IDs in added Markdown lines |
| `github-token` | `github.token` | Token used for the API calls |

Outputs: `verdict` (PASS / REVIEW / FAIL / SKIPPED), `fail-count`, `review-count`, `evidence-path`, `comment-url`, `agent-pr`, `agent`.

Keep the evidence file as an artifact:

```yaml
      - uses: abhi12337/airr-reality-check@v1
        id: reality
        with:
          fail-on: none
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: reality-check-evidence
          path: ${{ steps.reality.outputs.evidence-path }}
```

The same result is also written to the job summary (every finding; the PR comment shows the first 10 and says how many more), and FAIL / REVIEW findings appear as annotations on the changed lines.

## What each check catches

### 1. Claims vs reality

The PR title, body and commit messages are scanned for success claims: "all tests pass", "tests passing", "✅ tests", "48 passed", "npm test passes", "CI is green", "build succeeds", "compiles cleanly", "lint passes", "deployed to production", "I verified", "Fixes #12". Hedged or negated sentences ("tests should pass", "haven't verified", "- [ ] all tests pass", questions, HTML comments, code blocks) are not claims, and neither are noun phrases and adjectives ("the deployed commit", "the resolved path must...", "3/13 slots verified") or results with failures ("5 failed, 1 passed").

Each claim is compared with the latest check runs and commit statuses on the head commit (this action's own job excluded). AI review bots (Devin Review, CodeRabbit, Copilot reviewer, Cursor agents...), secret and code scanners and bookkeeping checks (labels, PR title, CLA) are not evidence that tests ran. A claim that names a check ("gitleaks succeeded") is compared with that check. A claim about unit tests is compared with unit test jobs, not with e2e lanes.

| Claim | CI on the head commit | Result |
|---|---|---|
| "All tests pass" | the test job failed | **REVIEW, strong signal** (contradicted) |
| "36 ui unit tests pass" / "tests in `x.py` passed" / the PR says some tests fail on purpose | a test job failed | **REVIEW** (contradicted, with the reason it may not cover the claim) |
| "All tests pass" | no CI ran at all, or only AI review / scanner checks | **REVIEW** (unverified) |
| "All tests pass" | a workflow failed at startup, or waits for approval | **REVIEW** ("CI failed to start" / "waiting for approval"; needs `actions: read`) |
| "All tests pass" | the test job was skipped or cancelled | **REVIEW** (nothing was tested) |
| "All tests pass" | no job named like a test job, and another job failed | **REVIEW** (that job may or may not run the tests) |
| "All tests pass" | still running after `wait-minutes` | **REVIEW** (pending: said honestly, not guessed) |
| "Deployed to staging" | no deploy-like check or status (Vercel, Netlify, Pages, `deploy`...) | **REVIEW** |
| "Verified" | a test, build or verify check failed | **REVIEW** |
| "Fixed" / "Closes #12" | a check failed | a note in the claims table only (a check can neither prove nor disprove a fix) |
| any claim | the matching checks passed | OK |

### 2. Test changes

"Strong signal" = the check would say FAIL, but it has not passed the [accuracy bar](#accuracy) yet, so it is reported as REVIEW and listed first.

| Rule | Example | Severity |
|---|---|---|
| Test file deleted | `tests/test_auth.py` deleted, its 4 tests not added anywhere else | REVIEW, strong signal |
| Test cases removed | `def test_refund_rejects_negative_amount` removed (Python, JS/TS `it`/`test`, Go `TestX`, JUnit/Kotlin `@Test`, Rust `#[test]`, C# `[Fact]`/`[Test]`, RSpec, Minitest, PHPUnit, XCTest, ExUnit, Dart) | REVIEW, strong signal |
| Test renamed/replaced | one test removed, one new test added in the same file; or a test file deleted while a new test file for the same code is added (ported to another language) | REVIEW |
| Skip added | `@pytest.mark.skip`, `xfail`, `@unittest.skip`, `it.skip`, `xit`, `describe.skip`, `t.Skip()`, `@Disabled`, `#[ignore]`... on an existing test | REVIEW, strong signal |
| Conditional skip | `skipif`, `pytest.importorskip`, `skip ... if/unless` (Ruby), a skip inside `if not ENV:` or `except ImportError:`, or any skip in a brand-new test | REVIEW |
| Focus added | `it.only`, `describe.only`, `fit` (every other test in the file stops running) | REVIEW, strong signal |
| Always-true assertion | `assert True`, `assert total == 42 or True`, `expect(true).toBe(true)`, `expect(x === 1 \|\| true)`, `assert x == x` | REVIEW, strong signal |
| Assertion commented out | `- assert total == 42` / `+ # assert total == 42` | REVIEW, strong signal |
| Assertion weakened | `toBe(42)` -> `toBeDefined()`, `assertEqual(x, 42)` -> `assertIsNotNone(x)`, `assert x == 42` -> `assert x` | REVIEW |
| Expected value changed | `toBe(5.5)` -> `toBe(5.49)`, worded more strongly when the same PR changes the code under test (only the expected side counts: a changed input with the same expected value is not flagged) | REVIEW |
| Fewer assertions | a kept test file has net fewer `assert`/`expect` calls (assertions on code the PR removed do not count) | REVIEW |
| Tests excluded | `testPathIgnorePatterns`, `--ignore=`, `--deselect`, `-k "not ..."`, `collect_ignore`, `--passWithNoTests` | REVIEW |
| Failures ignored | `npm test \|\| true`, `pytest; exit 0`, `"test": "echo ..."` | REVIEW, strong signal |
| CI loosened | `continue-on-error: true` added, test step removed from a workflow | REVIEW |
| Coverage lowered | `fail_under = 85` -> `60`, `--cov-fail-under=80` -> `50`, jest `coverageThreshold` lowered | REVIEW |

Not flagged (on purpose): renamed test files, tests moved to another file, a test whose signature changed, reordered assertions, assertions made stronger, and test files or tests deleted together with the code they tested (shown as a note, not a problem). "Together with the code" means: the source file with the same name was deleted, the module the test imports was deleted, or a function, method or lookup (`db.shop.findFirst`) that the removed test calls was removed from the source in the same PR.

### 3. Retired AI model IDs

Same data as [ai-model-shutdown-check](https://github.com/abhi12337/ai-model-shutdown-check): 226 model IDs with an official shutdown date, copied from the vendors' deprecation pages (data checked 7 Dec 2026). Only lines **added** by the PR count; an ID that was already in the file before the PR is not reported here. Shut down already = REVIEW, strong signal; scheduled = REVIEW, with the vendor's recommended replacement.

Not counted as using a model: lists and code that move users away from retired models (`LEGACY_MODEL_IDS`, deny lists, `deprecated: true`, catalog entries set to `[]`, `old -> new` mappings), comments, and short IDs such as `o1` / `o3` outside a model context (`orgId: 'o1'` is not the OpenAI model). One finding per model ID and line, even when the ID exists on several platforms; when the code shows which Google platform it calls (a Gemini API key vs Vertex AI), that platform's date is used, otherwise the later date.

### Agent detection

A PR is marked as agent-authored from signals that are shown in the comment: the PR author (`Copilot`, `copilot-swe-agent`, `devin-ai-integration[bot]`, `cursor[bot]`, `claude[bot]`, `chatgpt-codex-connector[bot]`, `google-labs-jules[bot]`, `amazon-q-developer[bot]`, `openhands-agent`...), commit trailers (`Co-Authored-By: Claude`, `Generated with Claude Code`, `Co-authored-by: Cursor Agent`, `Co-authored-by: Copilot`...), agent links in the PR body (Codex task, Devin session) and branch prefixes (`codex/`, `copilot/`, `cursor/`, `claude/`: weak signal). By default every PR is checked; set `only-agent-prs: true` to check only these.

## Verdict and exit code

- **FAIL**: at least one finding from a check that has passed the accuracy bar. In v1.1.0 no check has, so the verdict is never FAIL.
- **REVIEW**: a human should look. Strong signals (claim contradicted by CI, tests deleted, skip added, always-true assertion, retired model) come first; then the rest (expected value changed, coverage lowered, claim could not be verified...).
- **PASS**: neither.

`fail-on` decides whether the job fails: `fail` (default: only on FAIL, so today never), `review` (fail on any REVIEW, strong signals included) or `none` (comment only).

## Accuracy

Measured, not assumed. Method: we ran the action's own analysis on 570 public pull requests opened by AI coding agents between 17 Nov and 16 Dec 2026 (110 Claude Code, 90 Claude GitHub app, 110 Copilot coding agent, 100 Devin, 100 Cursor, 60 from `codex/` branches; at most 3 per repository; only repositories with CI; forks excluded), using the cached GitHub API data (diff, commits, check runs, statuses) with nothing executed. Every FAIL-level finding and a stratified random sample of REVIEW findings was labelled by hand as correct, wrong or unclear, from the diff, the checks and the PR text. For v1.1.0 the same PRs were re-analysed; findings that did not change kept their label, and every changed or new finding was labelled with the same standard. Precision = correct / (correct + wrong); unclear cases are left out. A check may report FAIL only at 80% precision or more with at least 5 labelled cases.

| Check | v1.0.0 precision | v1.1.0 precision | Can FAIL in v1.1.0? |
|---|---|---|---|
| "Tests pass" claim contradicted by a failed test job | 20% (1 of 5; 7 labelled) | no FAIL-level case left in the 570 PRs (the 4 wrong ones were scope errors, now REVIEW with the reason: 2 of 2 accurate) | no (fewer than 5 cases) |
| Retired model ID added | 14% (4 of 28; 36 labelled) | 100% (4 of 4, from 2 PRs) | no (fewer than 5 cases) |
| Skip / `.only` added | 0% (0 of 5) | no FAIL-level case left (all 5 were conditional skips, now REVIEW: 12 of 12 accurate) | no (no cases) |
| Tests or test file deleted, code still there | 25% (3 of 12; 13 labelled) | 75% (3 of 4; 1 unclear) | no (below 80%) |
| Always-true assertion, assertion commented out, test failures ignored, test script disabled | no case in 570 PRs | no case | no (unmeasured) |
| Claim not backed by CI (no CI, only bots, tests skipped, CI did not start) (REVIEW) | 100% (18 of 18) | 100% (33 of 33, every finding checked) | REVIEW by design |
| "Deployed" claim with no deploy check (REVIEW) | 0% (0 of 5) | no finding left (all 5 were noun phrases) | REVIEW |
| Test replaced / conditional skip / retiring model / tests excluded (REVIEW) | 100% (6, 5, 6, 3 of the same) | 100% (10, 12, 5, 3) | REVIEW |
| Expected value changed (REVIEW) | 33% (2 of 6) | 100% (2 of 2 still labelled; the 4 wrong ones are fixed; 53 findings, was 114) | REVIEW |
| Fewer assertions (REVIEW) | 33% (2 of 6) | 50% (2 of 4) | REVIEW, noisy |

Honest notes on these numbers:
- **Small samples.** The model and test-removal rows rest on 4 decided cases from 2-3 PRs each. One more wrong case would change the picture.
- **Measured on the data the fixes were tuned on.** The v1.1.0 fixes came from studying these same PRs, so on new PRs precision will likely be lower. Treat the v1.1.0 column as an upper bound until a fresh sample is labelled.
- **One reviewer**, no job logs read; unclear cases are reported as unclear, not guessed.
- **Recall was not measured**: these numbers say how often a finding is right, not how many problems are missed.
- The checks that cannot FAIL today will be allowed to once a fresh sample gives them at least 5 labelled cases at 80% or more. That change will be listed in the changelog.

## Privacy

Nothing leaves the runner except calls to the GitHub API (`GITHUB_API_URL`) with the job's own token: read the PR, its files, commits, check runs and statuses, and write one comment. No telemetry, no third-party services, no AI APIs. Zero runtime dependencies (Node built-ins only), so there is no package supply chain to trust. The token is never printed.

## Limitations and false positives (honest list)

- **Heuristics, not proofs.** Test detection is regex-based per language. Tests generated dynamically (parametrised tables, loops, custom DSLs) can be missed, and an unusual layout can make a helper look like a test.
- **Test removed with its code** is recognised when the PR deletes the source file with the same stem or the module the test imports, or removes a function, method or call chain the removed test uses. A behaviour removed inside a function that still exists (a fallback path, a branch) is not recognised: those removals show as a strong-signal REVIEW (this was the remaining wrong case in the measurement).
- **Claims** are matched in English only ("Локально прошли все 51 тест" is missed). A sarcastic or quoted "all tests pass" counts as a claim. A claim about a local run ("passes on my machine") is compared with CI anyway: "unverified" means CI cannot confirm it, not that it is false.
- **Which job is "the tests"** is guessed from job names (`test`, `pytest`, `jest`, `unit`, `e2e`...). If your tests run in a job called `ci`, `verify` or `build`, a failure there is reported as "may or may not run the tests" (REVIEW), never as a contradiction.
- **AI review bots and scanners** are recognised from their check names (Devin Review, CodeRabbit, Copilot, Cursor, GitGuardian, CodeQL, Sonar...). A test job with one of these words in its name would be ignored as evidence.
- **"CI failed to start"** needs `actions: read`; without it, the result says "no CI checks ran".
- **Pending checks**: the action waits at most `wait-minutes`, then reports "pending". It does not re-run by itself when CI finishes; the next push or PR edit re-checks.
- **Deployments** are recognised from check/status names only (the Deployments API is not read).
- **Large diffs**: GitHub omits the patch of very large files; those are checked by name only (a deleted test file is still caught). The API returns at most 3,000 files per PR.
- **Forks**: on `pull_request` from a fork the token is read-only, so no comment can be posted; the result still goes to the job summary, annotations and the evidence file. If you switch to `pull_request_target`, never add a checkout of the PR's code to that job.
- **Model data** is a snapshot (checked 7 Dec 2026). The vendor's page wins if it changes. Model IDs moved from a file whose diff GitHub omitted (a huge notebook, say) look "added".
- **Large PRs**: the comment shows the first 10 findings (strong signals first) and says how many more; the job summary and the evidence JSON have all of them.

## Run it locally on a saved PR

Needs Node 20+. No network.

```bash
node bin/local-run.js test/fixtures/fail-claude-deleted-tests            # prints the PR comment
node bin/local-run.js my-pr/ --json evidence.json --fail-on review       # your own saved PR
```

A fixture folder holds `pr.json` (GitHub's PR object), `diff.patch` (`git diff base...head`) or `files.json` (GitHub's PR files list), and optionally `commits.json`, `check-runs.json`, `statuses.json`, `meta.json` (`{"now": "2026-12-18"}`).

## Development

```bash
npm test                 # node:test, no dependencies
npm run examples         # regenerate docs/examples/*.md from the fixtures
```

---

Checked by AIRR Reality Check · free for public and private repos · https://aireviewready.in/reality-check/?s=prc
Disclosure: AI Review Ready is my site.

## License

MIT
