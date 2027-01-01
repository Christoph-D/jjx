# Jujutsu X

![logo](images/logo-small.png)

**Jujutsu X (jjx)** provides a native VS Code experience for the [Jujutsu (jj)](https://github.com/jj-vcs/jj) version
control system.

## 🚀 Key features

- Interactive commit graph with elided commits like the `jj` CLI
- Clean short change IDs
- Efficient: Defaults to showing up to 500 commits, can be configured to show more
- Drag-and-drop for rebase, squash, move bookmarks/tags, and more
- Context menus for change/bookmark/tag operations
- Commit details view
- Flexible configuration supports squash and edit workflows and more
- Conflict resolution via the native VS Code merge editor
- Bookmark and tag management with remote sync
- Multi-workspace support with automatic stale workspace updates
- Operation log with undo/redo
- Compare two changes with a diff or interdiff
- Interactively split a change into two changes (`jj split`)
- File history in VS Code's built-in Timeline view
- Handles divergent commits, conflicted bookmarks, and more

## 📖 Full Feature List

### 🔗 Graph view

- Compact graph view  
  ![compact graph dark theme](images/compact-view.png) ![compact graph light theme](images/compact-view-light.png)
  - Alternative: [Extended graph view](images/full-view.png)
- High information density
- Author name omitted if it's your own change
- Elided commits
- Select a change to see its affected files and diffs
- Select multiple changes with shift-click (contiguous range from the last clicked change) or ctrl-click (individual
  changes, cmd-click on macOS)
- Compare two selected changes with a diff or interdiff
- Create merge changes by selecting multiple changes and then pressing the "+" button
- Drag & drop changes onto other changes
- Show each commit's changed files inline in the graph (like `jj log -s`), with one-click diff opening (configure how
  with `jjx.showChangedFilesMode`)
- Keyboard shortcuts:
  - `ArrowUp` / `ArrowDown`: Move the selection by one change
  - `Shift` + `ArrowUp` / `ArrowDown`: Extend the selection by one change, like a `Shift` + click
  - `Enter`: Open the selected change like a double click; with multiple selected changes, create a new change with all
    of them as parents
  - `Delete`: Abandon the selected change(s), with confirmation
  - `n`: Create a new change on top of the selected change(s), with all of them as parents
  - `i`: Open the details view for the current selection
  - `d`: Describe the last selected change
  - `e`: Edit the last selected change
  - `b`: Create a bookmark on the last selected change
  - `t`: Create a tag on the last selected change
  - `s`: Split the last selected change

### 🖱️ Context menu

- Right click on a change for a context menu  
  ![context menu](images/context-menu.png)
- Edit the change, new child change
- Describe the change
- Manage bookmarks/tags
- Copy the commit's web URL, for example the Github URL
- Copy the full change ID
- Absorb the change into its parents
- Split the change into two changes
- Abandon one or more changes (select multiple with shift-click or ctrl-click)

### ✋ Drag & drop operations

- Move bookmarks by dragging them onto a target change
- Rebase one or more changes (with or without descendants) onto/after/before any other change  
  ![rebase menu](images/rebase-menu.png)
- Squash one or more changes into any other change
- Duplicate one or more changes onto/after/before any other change
- Apply the reverse of one or more changes (revert) onto/after/before any other change
- Add or remove parents of a change

### 📁 File management

- Show changed files in the working copy, parent changes, or a selected change
- Compare two selected changes with a diff or interdiff
- Show, track, or delete untracked files (files jj does not ignore but does not track)
- Right-click context menu: View as diff, open at revision, open in working copy, copy paths
- Configurable file click action: View as diff, open at revision, open in working copy
- Line-by-line blame annotations (optional)
- File history in VS Code's built-in Timeline view (Explorer → Timeline, or right-click a file or folder → Open
  Timeline)

### 💫 Change management

- Quickly commit with Ctrl+Enter, no commit message required
- Ctrl+Shift+Enter opens the commit message in the full VS Code editor
- Flexible configuration supports both the
  [squash workflow](https://steveklabnik.github.io/jujutsu-tutorial/real-world-workflows/the-squash-workflow.html), the
  [edit workflow](https://steveklabnik.github.io/jujutsu-tutorial/real-world-workflows/the-edit-workflow.html), and more
- Move changes between working copy and parents
- Move specific lines from the working copy to its parent changes
- Discard changes

### ✂️ Interactive split

- Split any change into two changes from the graph context menu, with an interactive selection  
  ![split view](images/split-view.png)
- Supports renames, file mode changes, and more

### 🔍 Details view

- Show the details of the selected change similar to `jj show`, opened via the info button in the graph view toolbar  
  ![details view](images/details-view.png)

### ⚠️ Conflicts

- Show conflicts in the graph and change view  
  ![conflicts](images/conflicts.png)
- Resolve conflicts with the VS Code merge editor  
  ![merge editor](images/merge-editor.png)

### 🔀 Divergent changes

- Show divergent changes in the graph and change view  
  ![divergent commits](images/divergent-commits.png)

### 🙈 Hidden changes

- Properly render hidden changes in the graph, for example when a change with a remote bookmark is rewritten locally

### 🏷️ Bookmark/Tag management

- Create, move, and delete bookmarks
- Move bookmarks via drag&drop
- Upload a bookmark to all its tracking remotes with a single click ![unsynced bookmark](images/unsynced-bookmark.png)
- Right-click context menu to push a bookmark to a specific remote
- Right-click context menu to push a tag to a specific remote (using proper tag tracking with jj 0.44+)
- Track/untrack bookmarks on specific remotes
- Delete a bookmark/tag  
  ![bookmark context menu](images/bookmark-context-menu.png)
- Delete locally deleted bookmarks/tags from a remote
- Set and delete tags
- Show conflicted bookmarks and tags with `??` suffix

### 💼 Multi-Workspace support

- Show workspace labels in the graph view  
  ![workspaces](images/workspaces.png)
- Right-click a workspace pill to forget the workspace (with or without deleting its directory) or copy its path
- Automatically update stale workspaces (can be disabled with `jjx.autoUpdateStaleWorkspace`, in which case the user
  will be prompted to update a stale workspace)

### 🔄 Operation management

- Browse the operations log with quick undo/redo buttons  
  ![oplog](images/oplog.png)
- Undo any jj operation or restore repository to a previous state

## 📋 Prerequisites

- Ensure `jj` is installed and available in your system's `$PATH`, or configure a custom path using the `jjx.jjPath`
  setting
- Ensure `jj` is of a recent version (>=0.38.0)

## ⚙️ Configuration

The following settings can be configured in VS Code's settings:

| Setting                             | Default            | Description                                                                                                                                            |
| ----------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `jjx.autoSnapshot`                  | `true`             | When disabled, snapshot the working copy only on explicit operations. When enabled, snapshot the working copy automatically on any file changes        |
| `jjx.autoSwitchRepository`          | `true`             | Automatically switch the repository shown in the JJ Graph and Operation Log views to the repository containing the active editor                       |
| `jjx.autoUpdateStaleWorkspace`      | `true`             | Automatically run `jj workspace update-stale` when the current workspace is stale                                                                      |
| `jjx.baseWebURL`                    | `""`               | Base URL for the 'Copy URL' feature (e.g., `https://github.com/user/repo`). Overrides `git_web_url()` when set                                         |
| `jjx.changeDoubleClickAction`       | `"new"`            | Action when double-clicking a change in the graph view: `"edit"` (jj edit) or `"new"` (jj new)                                                         |
| `jjx.commandTimeout`                | `null`             | Global timeout in milliseconds for all jj commands. If not set, per-command defaults will be used                                                      |
| `jjx.commitAction`                  | `"commit"`         | Action when pressing Ctrl+Enter in source control: `"commit"` (jj commit) or `"new"` (jj new). Ctrl+Shift+Enter does the same but also opens an editor |
| `jjx.elideImmutableCommits`         | `true`             | Hide chains of immutable commits between relevant commits in the graph view                                                                            |
| `jjx.elidedVisibleImmutableParents` | `1`                | Number of immutable parent commits to show in the log when eliding commits                                                                             |
| `jjx.enableAnnotations`             | `true`             | Enables in-line blame annotations                                                                                                                      |
| `jjx.fileClickAction`               | `"diff"`           | Action when clicking a file: `"diff"` (compare to parent), `"at-revision"` (open at clicked revision), or `"working-copy"` (open in working copy)      |
| `jjx.graphStyle`                    | `"compact"`        | Display style for commits: `"full"` shows all details, `"compact"` shows single line                                                                   |
| `jjx.jjPath`                        | `""`               | Path to the jj executable. If not set, your PATH and common locations will be searched                                                                 |
| `jjx.logLimit`                      | `500`              | Maximum number of commits shown in the graph view                                                                                                      |
| `jjx.pollIntervalSeconds`           | `30`               | Interval in seconds between repository polls. Set to 0 to disable                                                                                      |
| `jjx.showChangedFilesMode`          | `"filenames-only"` | Changes how changed files are shown in the graph: `"include-lines"` (slower) or `"filenames-only"` (faster)                                            |
| `jjx.showTooltips`                  | `true`             | Show tooltips when hovering over commits in the graph view                                                                                             |

## 🐛 Known issues

If you encounter any problems, please [report them on GitHub](https://github.com/Christoph-D/jjx/issues/)!

## 🔧 Troubleshooting

### Double modification annotations ("M, M") in file explorer

If you see annotations like "M, M" next to files, this is caused by VS Code's built-in Git extension running alongside
jjx. To disable Git, disable `git.enabled` in your VS Code settings.

### Slow diff

Some file diffs or merges load very slowly. This is a known VS Code issue where VS Code's internal diff algorithm takes
an unusually long time for certain diffs.

You can verify that it's VS Code and not jjx by opening the same diff with `code --diff <file-a> <file-b>`.

Workarounds:

- Wait a few seconds; VS Code automatically stops the diff early after 5 seconds
- Set `diffEditor.diffAlgorithm` and `mergeEditor.diffAlgorithm` to "legacy"

### Other performance issues

If you experience performance issues, try these steps:

- Disable `jjx.enableAnnotations`, blame annotations are expensive to compute for large repos
- Lower `jjx.logLimit` to show fewer commits in the graph

## 🙏 Acknowledgements

jjx is based on [Jujutsu Kaizen](https://github.com/keanemind/jjk).

## 📝 License

This project is licensed under the [AGPL-3.0 License](LICENSE). Code from the original project
[Jujutsu Kaizen](https://github.com/keanemind/jjk) is licensed under the MIT License. See [LICENSE.md](LICENSE.md) for
details.
