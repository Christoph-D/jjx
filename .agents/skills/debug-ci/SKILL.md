---
name: debug-ci
description:
  Debug failing GitHub CI runs by fetching the latest failures, downloading the Playwright artifact report to /tmp,
  extracting the test log, and investigating and fixing the failures
---

## What I do

Find the latest failing GitHub Actions runs for `Christoph-D/jjx`, download the Playwright report artifact to a
temporary directory, extract the human-readable test log, and investigate and fix the failures.

## Platform mapping

When the user specifies a platform, only inspect failures for that platform:

| User says      | Workflow run name | Playwright artifact            |
| -------------- | ----------------- | ------------------------------ |
| Windows        | `CI (Windows)`    | `playwright-artifacts-windows` |
| macOS          | `CI (macOS)`      | `playwright-artifacts-macos`   |
| Linux / Ubuntu | `CI`              | `playwright-report`            |
| No platform    | all of the above  | matching artifact              |

## Steps

1. **Fetch the latest failures.**

   If `gh` is authenticated:

   ```
   gh run list --repo Christoph-D/jjx --limit 20 \
     --json databaseId,workflowName,displayTitle,conclusion,status,headSha,createdAt,url
   ```

   Select completed runs with `conclusion` equal to `failure`, `timed_out`, or `startup_failure`. If the user named a
   platform, keep only that platform's workflow. Otherwise consider each platform's latest failing run.

   Without `gh` or credentials, use the public API:

   ```
   curl -sS -H 'Accept: application/vnd.github+json' \
     'https://api.github.com/repos/Christoph-D/jjx/actions/runs?per_page=30' \
     | python3 -c 'import json,sys
   for r in json.load(sys.stdin)["workflow_runs"]:
       if r["status"] == "completed" and r["conclusion"] in ("failure", "timed_out", "startup_failure"):
           print(r["id"], r["name"], r["conclusion"], r["html_url"])'
   ```

   Ignore in-progress runs. Prefer the most recent failed run per affected platform; do not fix unrelated older
   failures.

2. **Find the failing jobs and steps.**

   ```
   gh api "repos/Christoph-D/jjx/actions/runs/$RUN_ID/jobs" \
     --jq '.jobs[] | {id, name, conclusion, steps: [.steps[] | select(.conclusion == "failure") | .name]}'
   ```

   Equivalent fallback without credentials:

   ```
   curl -sS -H 'Accept: application/vnd.github+json' \
     "https://api.github.com/repos/Christoph-D/jjx/actions/runs/$RUN_ID/jobs" \
     | python3 -c 'import json,sys
   for j in json.load(sys.stdin)["jobs"]:
       failed = [s["name"] for s in j["steps"] if s.get("conclusion") == "failure"]
       if failed:
           print(j["id"], j["name"], failed)'
   ```

3. **Download the Playwright artifact into a `/tmp` directory.**

   ```
   RUN_ID=<run id>
   PLATFORM=<windows|macos|linux>
   ARTIFACT=playwright-artifacts-windows
   DIR=/tmp/jjx-ci-$PLATFORM-$RUN_ID
   mkdir -p "$DIR"
   ```

   With `gh`:

   ```
   gh run download "$RUN_ID" --repo Christoph-D/jjx --name "$ARTIFACT" --dir "$DIR"
   ```

   Without credentials, artifacts cannot be downloaded from the GitHub API (`401 Requires authentication`). Use the
   public `nightly.link` proxy for this specific run:

   ```
   curl -sSL "https://nightly.link/Christoph-D/jjx/actions/runs/$RUN_ID/$ARTIFACT.zip" \
     -o "$DIR/$ARTIFACT.zip"
   ```

   Optionally verify the digest against the artifact metadata from
   `https://api.github.com/repos/Christoph-D/jjx/actions/runs/$RUN_ID/artifacts` with `sha256sum`.

   Extract the archive (Python works on all platforms, including when `unzip` is unavailable):

   ```
   python3 -c 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' \
     "$DIR/$ARTIFACT.zip" "$DIR/report"
   ```

4. **Extract the human-readable Playwright log.**

   Locate `index.html` inside the extracted report and run:

   ```
   pnpm exec tsx tests-integration/extract-playwright-artifacts.ts \
     "$DIR/report/index.html" "$DIR/test.log"
   ```

   Read the header/status summary first, then the detailed logs for every `[FAIL ]` and `[FLAKY]` result. The report
   also includes failure attachments (page snapshots/screenshots) under the extracted `data/` directory.

5. **Investigate and fix the failure(s).**

   - For Playwright failures, reproduce locally with the targeted test:
     ```
     pnpm exec playwright test --config=tests-integration/playwright.config.ts \
       tests-integration/tests/<file>.test.ts -g "<test title>"
     ```
   - For build/typecheck/lint/unit-test failures, inspect the failing job logs (`gh run view "$RUN_ID" --log-failed`
     when authenticated) and fix the underlying issue instead of the symptom.
   - Keep fixes focused on the failures from the selected run. Do not refactor unrelated code.
   - Run `pnpm run format` and `pnpm run check` after changing code. Run the relevant integration test file when the
     failure is in integration tests.

## When to use me

Use this skill when the user asks to debug, investigate, or fix a failing GitHub CI run for this repository, optionally
limited to a specific platform (Windows, macOS, or Linux).
