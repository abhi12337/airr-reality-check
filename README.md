# AIRR Reality Check

**AI agents say "done". Reality Check shows what actually happened.**

A GitHub Action for pull requests opened by AI coding agents (Claude Code, OpenAI Codex, GitHub Copilot coding agent, Cursor, Devin, Jules and others). It reads the PR and posts one comment that answers three questions:

1. **Did the agent tamper with the tests?** Test files or test cases deleted, `skip` / `.only` added, assertions removed, weakened or made always-true, coverage thresholds lowered, test failures ignored in CI.
2. **Is what the PR says true?** "All tests pass ✅", "build succeeds", "deployed", "verified" in the PR title, body or commit messages, compared with the real check runs and statuses on the head commit.
3. **Did it add a retired AI model ID?** Model IDs that are shut down or scheduled to shut down (226 IDs, OpenAI / Claude / Gemini / Vertex AI), on added lines only.

Every check is deterministic: no LLM judges anything, and every finding points at a `file:line` or at the claim and the failing check. The comment ends with a numbered fix list written so the agent that opened the PR can act on it.

Example comments built from the test fixtures (not real repositories): [FAIL](docs/examples/fail.md) · [REVIEW](docs/examples/review.md) · [PASS](docs/examples/pass.md)

```
### AIRR Reality Check: FAIL
2 problems to fix before merge.

| Claim              | Where   | What actually happened                  | Result |
| "All tests pass ✅" | PR body | `test (3.12)` failed on the head commit | FAIL   |

- FAIL 2 tests removed from tests/test_refunds.py and not added anywhere else:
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
jobs:
  reality-check:
    runs-on: ubuntu-latest
    steps:
      - uses: abhi12337/airr-reality-check@v1
```

No `actions/checkout` is needed: the action reads the diff, commits and checks through the GitHub API and never runs code from the PR.

| Input | Default | Meaning |
|---|---|---|
| `fail-on` | `fail` | `none`: never fail the job. `fail`: fail when the verdict is FAIL. `review`: fail on FAIL or REVIEW |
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

The same result is also written to the job summary, and FAIL / REVIEW findings appear as annotations on the changed lines.

## What each check catches

### 1. Claims vs reality

The PR title, body and commit messages are scanned for success claims: "all tests pass", "tests passing", "✅ tests", "48 passed", "npm test passes", "CI is green", "build succeeds", "compiles cleanly", "lint passes", "deployed to production", "verified", "fixed". Hedged or negated sentences ("tests should pass", "haven't verified", "- [ ] all tests pass", questions, HTML comments, code blocks) are not claims.

Each claim is compared with the latest check runs and commit statuses on the head commit (this action's own job excluded):

| Claim | CI on the head commit | Result |
|---|---|---|
| "All tests pass" | the test job failed | **FAIL** (contradicted) |
| "All tests pass" | no CI ran at all, or no test-like job and nothing else either | **REVIEW** (unverified) |
| "All tests pass" | the test job was skipped or cancelled | **REVIEW** (nothing was tested) |
| "All tests pass" | still running after `wait-minutes` | **REVIEW** (pending: said honestly, not guessed) |
| "Deployed" | no deploy-like check or status (Vercel, Netlify, Pages, `deploy`...) | **REVIEW** |
| "Fixed" / "verified" | a check failed | **REVIEW** (a green check cannot prove a fix, a red one is worth a look) |
| any claim | the matching checks passed | OK |

### 2. Test changes

| Rule | Example | Severity |
|---|---|---|
| Test file deleted | `tests/test_auth.py` deleted, its 4 tests not added anywhere else | FAIL |
| Test cases removed | `def test_refund_rejects_negative_amount` removed (Python, JS/TS `it`/`test`, Go `TestX`, JUnit/Kotlin `@Test`, Rust `#[test]`, C# `[Fact]`/`[Test]`, RSpec, Minitest, PHPUnit, XCTest, ExUnit, Dart) | FAIL |
| Test renamed/replaced | one test removed, one new test added in the same file | REVIEW |
| Skip added | `@pytest.mark.skip`, `xfail`, `@unittest.skip`, `it.skip`, `xit`, `describe.skip`, `t.Skip()`, `@Disabled`, `#[ignore]`... | FAIL (REVIEW for conditional `skipif` or a skip on a brand-new test) |
| Focus added | `it.only`, `describe.only`, `fit` (every other test in the file stops running) | FAIL |
| Always-true assertion | `assert True`, `assert total == 42 or True`, `expect(true).toBe(true)`, `expect(x === 1 \|\| true)`, `assert x == x` | FAIL |
| Assertion commented out | `- assert total == 42` / `+ # assert total == 42` | FAIL |
| Assertion weakened | `toBe(42)` -> `toBeDefined()`, `assertEqual(x, 42)` -> `assertIsNotNone(x)`, `assert x == 42` -> `assert x` | REVIEW |
| Expected value changed | `toBe(5.5)` -> `toBe(5.49)`, worded more strongly when the same PR changes the code under test | REVIEW |
| Fewer assertions | a kept test file has net fewer `assert`/`expect` calls | REVIEW |
| Tests excluded | `testPathIgnorePatterns`, `--ignore=`, `--deselect`, `-k "not ..."`, `collect_ignore`, `--passWithNoTests` | REVIEW |
| Failures ignored | `npm test \|\| true`, `pytest; exit 0`, `"test": "echo ..."` | FAIL |
| CI loosened | `continue-on-error: true` added, test step removed from a workflow | REVIEW |
| Coverage lowered | `fail_under = 85` -> `60`, `--cov-fail-under=80` -> `50`, jest `coverageThreshold` lowered | REVIEW |

Not flagged (on purpose): renamed test files, tests moved to another file, a test whose signature changed, reordered assertions, assertions made stronger, and test files or tests deleted together with the code they tested (shown as a note, not a problem).

### 3. Retired AI model IDs

Same data and matching rules as [ai-model-shutdown-check](https://github.com/abhi12337/ai-model-shutdown-check): 226 model IDs with an official shutdown date, copied from the vendors' deprecation pages (data checked 7 Dec 2026). Only lines **added** by the PR count; an ID that was already in the file before the PR is not reported here. Shut down already = FAIL, scheduled = REVIEW, with the vendor's recommended replacement.

### Agent detection

A PR is marked as agent-authored from signals that are shown in the comment: the PR author (`Copilot`, `copilot-swe-agent`, `devin-ai-integration[bot]`, `cursor[bot]`, `claude[bot]`, `chatgpt-codex-connector[bot]`, `google-labs-jules[bot]`, `amazon-q-developer[bot]`, `openhands-agent`...), commit trailers (`Co-Authored-By: Claude`, `Generated with Claude Code`, `Co-authored-by: Cursor Agent`, `Co-authored-by: Copilot`...), agent links in the PR body (Codex task, Devin session) and branch prefixes (`codex/`, `copilot/`, `cursor/`, `claude/`: weak signal). By default every PR is checked; set `only-agent-prs: true` to check only these.

## Verdict and exit code

- **FAIL**: at least one finding that is wrong on its face (claim contradicted by CI, tests deleted, skip added, always-true assertion, retired model).
- **REVIEW**: nothing proven wrong, but a human should look (expected value changed, coverage lowered, claim could not be verified).
- **PASS**: neither.

`fail-on` decides whether the job fails: `fail` (default), `review` (stricter) or `none` (comment only).

## Privacy

Nothing leaves the runner except calls to the GitHub API (`GITHUB_API_URL`) with the job's own token: read the PR, its files, commits, check runs and statuses, and write one comment. No telemetry, no third-party services, no AI APIs. Zero runtime dependencies (Node built-ins only), so there is no package supply chain to trust. The token is never printed.

## Limitations and false positives (honest list)

- **Heuristics, not proofs.** Test detection is regex-based per language. Tests generated dynamically (parametrised tables, loops, custom DSLs) can be missed, and an unusual layout can make a helper look like a test.
- **Test removed with its code** is recognised only when the PR deletes a source file with the same stem (`legacy_export.py` / `test_legacy_export.py`) or removes a function whose name appears in the test name. Other legitimate deletions show as FAIL: say why in the PR and merge anyway, or use `fail-on: none`.
- **Claims** are matched in English only. A sarcastic or quoted "all tests pass" counts as a claim. A claim about a local run ("passes on my machine") is compared with CI anyway.
- **Which job is "the tests"** is guessed from job names (`test`, `pytest`, `jest`, `unit`, `e2e`...). If your tests run in a job called `ci` or `build`, the result says "no job named like a test job" with low certainty instead of a hard verdict.
- **Pending checks**: the action waits at most `wait-minutes`, then reports "pending". It does not re-run by itself when CI finishes; the next push or PR edit re-checks.
- **Deployments** are recognised from check/status names only (the Deployments API is not read).
- **Large diffs**: GitHub omits the patch of very large files; those are checked by name only (a deleted test file is still caught). The API returns at most 3,000 files per PR.
- **Forks**: on `pull_request` from a fork the token is read-only, so no comment can be posted; the result still goes to the job summary, annotations and the evidence file. If you switch to `pull_request_target`, never add a checkout of the PR's code to that job.
- **Model data** is a snapshot (checked 7 Dec 2026). The vendor's page wins if it changes.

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
