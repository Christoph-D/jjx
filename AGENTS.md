# Jujutsu X (jjx)

A VS Code extension for the [Jujutsu (jj)](https://github.com/jj-vcs/jj) version control system.

## Development

- **Build** (release, minified): `pnpm run build`
- **Build** (dev, unminified): `pnpm run build-dev`
- **Watch**: `pnpm run watch`
- **Type check**: `pnpm run check-types`
- **Lint**: `pnpm run lint`
- **Format** (must run after changes): `pnpm run format`
- **Quick check** (type check, lint, format, unit tests): `pnpm run check`

Always run `pnpm run format` and `pnpm run check` after adding or changing anything.

## Testing

- Unit tests in `src/unit-test`: `pnpm run unit-test`
- Integration tests in `tests-integration`: `pnpm run playwright-test`
- Run all tests: `pnpm run test`

### Integration Tests

Run tests in a single file:

```shell
pnpm exec playwright test --config=tests-integration/playwright.config.ts tests-integration/tests/merge-conflict.test.ts
```

Do not add custom timeouts to Playwright expectations. The Playwright config already sets `expect.timeout`.

### Debugging CI Failures

When a CI Playwright run fails and the downloaded HTML report (`index.html`) is available locally, extract the full test
log with `tests-integration/extract-playwright-artifacts.ts`:

```shell
pnpm exec tsx tests-integration/extract-playwright-artifacts.ts path/to/index.html /tmp/ci-test.log
```

The script decodes the embedded report, prints a pass/fail summary, lists each test's status, and dumps captured stdout
and error messages for failing or noisy results. Read the resulting log to diagnose the failure.

## Architecture (Key Files)

| File                             | Purpose                                                           |
| -------------------------------- | ----------------------------------------------------------------- |
| `src/main.ts`                    | Extension entry point, command registration                       |
| `src/commands.ts`                | VS Code command handlers (rebase, squash, abandon, etc.)          |
| `src/repository.ts`              | Core JJ command execution, repository state                       |
| `src/source-control.ts`          | VS Code source control integration                                |
| `src/config.ts`                  | VS Code settings (jj path, timeout, config paths)                 |
| `src/config.toml`                | jj config applied to extension-invoked jj commands                |
| `src/extension-state.ts`         | Shared mutable extension state with change notifications          |
| `src/polling.ts`                 | Graph webview init and periodic repository state polling          |
| `src/process.ts`                 | Child process spawning for jj CLI invocations                     |
| `src/spawn-env.ts`               | Allowlist-based environment for spawned jj processes              |
| `src/constants.ts`               | Timeout defaults, debounce intervals, min jj version              |
| `src/template-builder.ts`        | JJ template string generation for JSON output                     |
| `src/types.ts`                   | Shared types (change IDs, file statuses)                          |
| `src/utils.ts`                   | Change ID helpers, TOML escaping, fileset construction            |
| `src/logger.ts`                  | Logging to the extension's output channel                         |
| `src/graph-webview.ts`           | Commit graph webview host                                         |
| `src/graph-protocol.ts`          | TypeScript interfaces for commit graph data (webview IPC)         |
| `src/webview/graph/`             | Commit graph UI (Preact)                                          |
| `src/lane-assigner.ts`           | Algorithm for commit graph lane layout                            |
| `src/elided-edges.ts`            | Collapsed edge rendering for graph                                |
| `src/split-webview.ts`           | Split view webview host (interactive `jj split`)                  |
| `src/split-protocol.ts`          | TypeScript interfaces for split view data (webview IPC)           |
| `src/split/`                     | Hunk/checkbox model backing the split view                        |
| `src/webview/split/`             | Split view UI (Preact)                                            |
| `src/file-system-provider.ts`    | Virtual file system for `jj://` URIs                              |
| `src/uri.ts`                     | Constructs and parses `jj://` scheme URIs                         |
| `src/annotations.ts`             | Inline editor decorations showing change IDs (`jj file annotate`) |
| `src/timeline.ts`                | File, folder, and workspace history for the Timeline view         |
| `src/diff-utils.ts`              | Line-level diff computation for editor decorations                |
| `src/ipc/`                       | IPC server/client for extension subprocess communication          |
| `src/jj-editor.ts`               | External editor integration (`jj edit`, squash, merge, diff)      |
| `src/jj-*-main.ts`               | Standalone subprocess entry points for jj tools (IPC)             |
| `src/decoration-provider.ts`     | Status-based color decorations for SCM and explorer views         |
| `src/operation-log-tree-view.ts` | Tree view for JJ operation log                                    |
| `src/colocated-check.ts`         | Detects and warns colocated repos (`.jj` + `.git`)                |
| `src/divergence-handling.ts`     | Retry/reconcile logic for divergent jj operation heads            |
| `src/parse-*.ts`                 | Parsers for jj textual output (file statuses, rename paths)       |
| `src/quote.ts`                   | Quotes tag/bookmark names as jj string literals                   |
| `src/relative-time.ts`           | Relative time formatting for graph timestamps                     |
| `src/vscode-utils.ts`            | VS Code helpers (error display, event combinators)                |
| `src/errors.ts`                  | Custom error classes and jj error message parsing                 |

## JJ Templating Reference

This extension uses JJ's templating language to parse command output. See the official docs:
https://docs.jj-vcs.dev/latest/templates/

Key types used: `Commit`, `ChangeId`, `CommitId`, `Signature`, `Timestamp`.

## Version Control

If `jj status` works, then this is a jj repository. In this case you must use `jj` commands instead of `git`. Do not try
to use `git`:

- **Commit**: `jj commit -m $message`
- **Status**: `jj status`
- **Diff**: `jj show --git`
- **Recent changes**: `jj log --limit 5 -r '..@' -T 'change_id.short() ++ " " ++ description.first_line()'`

Git commands appear to work because jj repositories are often colocated with git repositories. If any jj command works,
then you must use only jj commands and never git commands.

## Code Conventions

- TypeScript strict mode, ES2022 target
- ES modules with bundler resolution
- No comments unless requested
- Existing comments should remain in place unless they become incorrect
- Follow existing patterns in neighboring files

### UI Text Capitalization

Use Title Case for UI elements (capitalizing all words except articles, coordinating conjunctions, and prepositions with
4 or fewer letters):

- **Command titles**: "Open File", "Fetch from Remote", "Move Changes to Parent"
- **Menu items**: "Edit This Change", "Rebase onto This Change"
- **Placeholders**: "Select a Repository", "Select Parent to Squash Into"
- **Labels**: "Working Copy Is Stale"

Use sentence case for full sentences (questions, statements, descriptions in message boxes and confirmations):

- "Are you sure you want to discard changes in this change?"
- "Are you sure you want to abandon this change?"
- "Moving bookmark backwards or sideways, are you sure?"
- "The working copy state is outdated and needs to be refreshed."

## Commit Messages

Use [Conventional Commits](https://www.conventionalcommits.org/):

- Format: `<type>: <description>`
- Types: `feat`, `fix`, `test`, `refactor`, `ci`, `docs`, `chore`
- Description: sentence case, imperative mood, no trailing period

Examples: `feat: Use HTML5 drag&drop API`, `test: Test rebase drag&drop`,
`fix: Run pnpm install in the create-release agent`
