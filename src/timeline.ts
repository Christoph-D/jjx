import * as vscode from "vscode";
import fs from "fs";
import path from "path";
import type { ExtensionState } from "./extension-state";
import { registerCommand } from "./commands";
import { getLogRevset } from "./config";
import { DEFAULT_LOG_LIMIT, TIMELINE_SCHEMES } from "./constants";
import { logger } from "./logger";
import type { PathFileChange, PathLogEntry } from "./parse-path-log";
import { CancelledError } from "./process";
import type { JJRepository } from "./repository";
import type { RealPath } from "./types";
import { toJJUri } from "./uri";
import { joinRepositoryPath, repositoryRelativePath, resolveRepositoryPath, toWorkspaceUri } from "./workspace-paths";
import {
  filepathToFileset,
  filepathToRootFileset,
  formatAtRevTitle,
  formatChangeIdShort,
  formatDiffTitle,
  formatWorkingCopyTitle,
  toForwardSlashes,
} from "./utils";

type TimelineKind = "file" | "folder" | "workspace";

type FileClickAction = "diff" | "at-revision" | "working-copy";

const PROVIDER_ID = "jj";
const PROVIDER_LABEL = "Jujutsu";
// The values are matched by the `timeline/item/context` menus in package.json.
const CONTEXT_VALUE: Record<TimelineKind, string> = {
  file: "jj:file",
  folder: "jj:folder",
  workspace: "jj:workspace",
};
const WORKSPACE_CACHE_KEY = "workspace";
const CACHE_LIMIT = 10;

/**
 * A Timeline item for a jj commit. The Timeline view passes the original item objects to the
 * commands contributed to `timeline/item/context`, so those commands can read the commit data.
 */
class JJTimelineItem extends vscode.TimelineItem {
  constructor(
    label: string,
    timestamp: number,
    readonly entry: PathLogEntry,
    /** The repository the commit belongs to; a nested one for files below it. */
    readonly repository: JJRepository,
    readonly kind: TimelineKind,
    /** The logged file, repo-relative with forward slashes; only set for `file` items. */
    readonly filePath?: string,
  ) {
    super(label, timestamp);
  }

  get repositoryRoot(): RealPath {
    return this.repository.repositoryRoot;
  }
}

/** The repository state of a timeline the provider needs; a subset of `RepositorySourceControlManager`. */
interface RepoInfo {
  repository: JJRepository;
  repositoryRoot: RealPath;
  operationId?: string;
}

interface CacheEntry {
  operationIds: Map<string, string>;
  items: JJTimelineItem[];
}

interface FileItemUris {
  /** The file before the commit (empty for additions). */
  before: vscode.Uri;
  /** The file as of the commit: empty when it was deleted or renamed away, the live file for the working copy. */
  after: vscode.Uri;
  /** The file in the working copy. */
  live: vscode.Uri;
  /** The file does not exist after the commit. */
  gone: boolean;
}

function revLabel(item: JJTimelineItem): string {
  return item.entry.currentWorkingCopy ? formatWorkingCopyTitle() : formatChangeIdShort(item.entry.changeId);
}

/**
 * The `jj://` URIs of the file before and after the item's commit, mirroring the URIs the SCM
 * view builds for a changed file (see `buildResourceStates`).
 */
function fileUris(item: JJTimelineItem, filePath: string): FileItemUris {
  const live = toWorkspaceUri(joinRepositoryPath(item.repositoryRoot, filePath));
  const change = item.entry.fileChange;
  const renamedFrom = change?.renamedFrom ? joinRepositoryPath(item.repositoryRoot, change.renamedFrom) : undefined;
  const before =
    change?.type === "A"
      ? toJJUri(live, { deleted: true })
      : toJJUri(live, { diffOriginalRev: item.entry.commitId, ...(renamedFrom ? { renamedFrom } : {}) });
  const after = change?.removed
    ? toJJUri(live, { deleted: true })
    : item.entry.currentWorkingCopy
      ? live
      : toJJUri(live, { rev: item.entry.commitId });
  return { before, after, live, gone: change?.removed === true };
}

function describeFileChange(change: PathFileChange): string | undefined {
  switch (change.type) {
    case "A":
      return "added";
    case "D":
      return "deleted";
    case "R":
      return change.renamedFrom ? `renamed from ${change.renamedFrom}` : `renamed to ${change.renamedTo}`;
    case "C":
      return change.renamedFrom ? `copied from ${change.renamedFrom}` : `copied to ${change.renamedTo}`;
    default:
      return undefined;
  }
}

function buildTooltip(entry: PathLogEntry, label: string, rev: string): vscode.MarkdownString {
  const markdown = new vscode.MarkdownString();
  const details = [`${rev} • ${entry.author.name} <${entry.author.email}>`];
  details.push(new Date(entry.authoredDate).toLocaleString());
  const refs = [
    entry.bookmarks.length > 0 ? `Bookmarks: ${entry.bookmarks.join(", ")}` : undefined,
    entry.tags.length > 0 ? `Tags: ${entry.tags.join(", ")}` : undefined,
  ].filter((ref): ref is string => ref !== undefined);
  if (refs.length > 0) {
    details.push(refs.join(", "));
  }
  const fileChange = entry.fileChange ? describeFileChange(entry.fileChange) : undefined;
  if (fileChange) {
    details.push(`File ${fileChange}`);
  }
  markdown.appendMarkdown("**");
  markdown.appendText(label);
  markdown.appendMarkdown("**  \n");
  markdown.appendText(details.join("\n"));
  const body = entry.description.split("\n").slice(1).join("\n").trim();
  if (body) {
    markdown.appendMarkdown("\n\n---\n\n");
    markdown.appendText(body);
  }
  return markdown;
}

/**
 * Slices one page out of the items. The cursor is the offset of the next item, as a string.
 */
function paginate(items: readonly JJTimelineItem[], options: vscode.TimelineOptions): vscode.Timeline {
  const cursor = options.cursor === undefined ? 0 : Number(options.cursor);
  const start = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0;
  const end = options.limit === undefined ? items.length : Math.min(items.length, start + options.limit);
  // Never point a cursor at the page it came from (an empty page must end the pagination).
  return {
    items: items.slice(start, end),
    ...(end > start && end < items.length ? { cursor: String(end) } : {}),
  };
}

function clickCommand(item: JJTimelineItem, action: FileClickAction): vscode.Command {
  switch (action) {
    case "at-revision":
      return { title: "Open File", command: "jj.timelineOpenFile", arguments: [item] };
    case "working-copy":
      return { title: "Open File in Working Copy", command: "jj.timelineOpenFileInWorkingCopy", arguments: [item] };
    default:
      return { title: "View as Diff", command: "jj.timelineOpenDiff", arguments: [item] };
  }
}

class JJTimelineProvider implements vscode.TimelineProvider, vscode.WorkspaceTimelineProvider {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly _onDidChangeTimeline = new vscode.EventEmitter<vscode.Uri | vscode.Uri[] | undefined>();
  readonly onDidChangeTimeline = this._onDidChangeTimeline.event;
  private readonly _onDidChangeWorkspaceTimeline = new vscode.EventEmitter<void>();
  readonly onDidChangeWorkspaceTimeline = this._onDidChangeWorkspaceTimeline.event;

  constructor(private readonly state: ExtensionState) {
    const disposables = state.context.subscriptions;
    // Cached timelines are pinned to the operation they were read at; reload them when any
    // repository changes, so new commits and working-copy changes show up.
    state.workspaceSCM.onDidRepoUpdate(() => this.fireChanged(), undefined, disposables);
    vscode.workspace.onDidChangeConfiguration(
      (e) => {
        if (e.affectsConfiguration("jjx.fileClickAction") || e.affectsConfiguration("jjx.logLimit")) {
          this.fireChanged();
        }
      },
      undefined,
      disposables,
    );
    disposables.push(this._onDidChangeTimeline, this._onDidChangeWorkspaceTimeline);
  }

  private fireChanged(): void {
    this.cache.clear();
    this._onDidChangeTimeline.fire(undefined);
    this._onDidChangeWorkspaceTimeline.fire();
  }

  /**
   * Resolves the operation to read each repository at. Automatic requests reuse the operation the
   * SCM view was last refreshed at; an explicit refresh snapshots the working copy first, like
   * the graph view's refresh button.
   */
  private async resolveOperationIds(
    repos: readonly RepoInfo[],
    triggerKind: vscode.TimelineTriggerKind,
    token: vscode.CancellationToken,
  ): Promise<Map<string, string>> {
    const ignoreWorkingCopy = triggerKind !== vscode.TimelineTriggerKind.Invoke;
    const operationIds = new Map<string, string>();
    await Promise.all(
      repos.map(async (repo) => {
        const operationId =
          !ignoreWorkingCopy || repo.operationId === undefined
            ? await repo.repository.getLatestOperationId({ ignoreWorkingCopy, token })
            : repo.operationId;
        operationIds.set(repo.repositoryRoot, operationId);
      }),
    );
    return operationIds;
  }

  private isCurrent(cached: CacheEntry, operationIds: Map<string, string>): boolean {
    return [...operationIds].every(([root, operationId]) => cached.operationIds.get(root) === operationId);
  }

  private remember(key: string, entry: CacheEntry): void {
    this.cache.delete(key);
    this.cache.set(key, entry);
    if (this.cache.size > CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) {
        this.cache.delete(oldest);
      }
    }
  }

  private logLimit(repositoryRoot: RealPath): number {
    return (
      vscode.workspace.getConfiguration("jjx", toWorkspaceUri(repositoryRoot)).get<number>("logLimit") ??
      DEFAULT_LOG_LIMIT
    );
  }

  private fileClickAction(repositoryRoot: RealPath): FileClickAction {
    return (
      vscode.workspace
        .getConfiguration("jjx", toWorkspaceUri(repositoryRoot))
        .get<FileClickAction>("fileClickAction") ?? "diff"
    );
  }

  private reportError(error: unknown, token: vscode.CancellationToken, target: string): undefined {
    if (!(error instanceof CancelledError) && !token.isCancellationRequested) {
      logger.error(
        `Failed to load the Jujutsu timeline of ${target}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return undefined;
  }

  async provideTimeline(
    uri: vscode.Uri,
    options: vscode.TimelineOptions,
    token: vscode.CancellationToken,
  ): Promise<vscode.Timeline | undefined> {
    const repoSCM = this.state.workspaceSCM.getRepositorySourceControlManagerFromUri(uri);
    const repository = this.state.workspaceSCM.getRepositoryFromUri(uri);
    if (!repoSCM || !repository) {
      return undefined;
    }
    // A nested repository inside the workspace folder has its own operation log, which the SCM
    // view does not track; read it at its current operation instead.
    const repo: RepoInfo = {
      repository,
      repositoryRoot: repository.repositoryRoot,
      operationId: repository === repoSCM.repository ? repoSCM.operationId : undefined,
    };
    const relativePath = toForwardSlashes(
      repositoryRelativePath(repo.repositoryRoot, resolveRepositoryPath(uri.fsPath)),
    );
    // The same file is shown through `file://` and `jj://` editors; both share one timeline.
    const key = `${repo.repositoryRoot}\0${relativePath}`;
    const cached = this.cache.get(key);
    try {
      const operationIds = await this.resolveOperationIds([repo], options.triggerKind, token);
      if (token.isCancellationRequested) {
        return undefined;
      }
      let items = cached && this.isCurrent(cached, operationIds) ? cached.items : undefined;
      if (!items) {
        const kind = isDirectory(repo.repositoryRoot, relativePath) ? "folder" : "file";
        const revset =
          kind === "file"
            ? `files(${filepathToFileset(relativePath)})`
            : `files(${filepathToRootFileset(relativePath)})`;
        const entries = await repo.repository.logPaths(revset, {
          filePath: kind === "file" ? relativePath : undefined,
          limit: this.logLimit(repo.repositoryRoot),
          operationId: operationIds.get(repo.repositoryRoot),
          token,
        });
        if (token.isCancellationRequested) {
          return undefined;
        }
        items = this.createItems(entries, kind, repo.repository, kind === "file" ? relativePath : undefined);
        this.remember(key, { operationIds, items });
      }
      return paginate(items, options);
    } catch (error) {
      return this.reportError(error, token, uri.toString());
    }
  }

  async provideWorkspaceTimeline(
    options: vscode.TimelineOptions,
    token: vscode.CancellationToken,
  ): Promise<vscode.Timeline | undefined> {
    const repos = this.state.workspaceSCM.repoSCMs;
    if (repos.length === 0) {
      return undefined;
    }
    const cached = this.cache.get(WORKSPACE_CACHE_KEY);
    try {
      const operationIds = await this.resolveOperationIds(repos, options.triggerKind, token);
      if (token.isCancellationRequested) {
        return undefined;
      }
      let items = cached && this.isCurrent(cached, operationIds) ? cached.items : undefined;
      if (!items) {
        // The workspace timeline lists what the graph view shows, merged across the repositories,
        // minus the root commit.
        const revset = `${getLogRevset()} & ~root()`;
        const perRepo = await Promise.all(
          repos.map((repo) =>
            repo.repository.logPaths(revset, {
              limit: this.logLimit(repo.repositoryRoot),
              operationId: operationIds.get(repo.repositoryRoot),
              token,
            }),
          ),
        );
        if (token.isCancellationRequested) {
          return undefined;
        }
        items = perRepo
          .flatMap((entries, index) => this.createItems(entries, "workspace", repos[index].repository, undefined))
          .sort((a, b) => b.timestamp - a.timestamp);
        this.remember(WORKSPACE_CACHE_KEY, { operationIds, items });
      }
      return paginate(items, options);
    } catch (error) {
      return this.reportError(error, token, "the workspace");
    }
  }

  private createItems(
    entries: PathLogEntry[],
    kind: TimelineKind,
    repository: JJRepository,
    filePath: string | undefined,
  ): JJTimelineItem[] {
    return entries
      .map((entry) => this.createItem(entry, kind, repository, filePath))
      .sort((a, b) => b.timestamp - a.timestamp);
  }

  private createItem(
    entry: PathLogEntry,
    kind: TimelineKind,
    repository: JJRepository,
    filePath: string | undefined,
  ): JJTimelineItem {
    const repositoryRoot = repository.repositoryRoot;
    const label = itemLabel(entry);
    const item = new JJTimelineItem(
      label,
      // The working copy is the current state; keep it on top even if its change is older.
      entry.currentWorkingCopy ? Date.now() : Date.parse(entry.authoredDate),
      entry,
      repository,
      kind,
      filePath,
    );
    item.id = entry.commitId;
    item.iconPath = new vscode.ThemeIcon(entry.currentWorkingCopy ? "edit" : "git-commit");
    const rev = revLabel(item);
    const description = [rev];
    if (!entry.mine) {
      description.push(entry.author.name);
    }
    if (kind === "workspace" && this.state.workspaceSCM.repoSCMs.length > 1) {
      description.push(path.basename(repositoryRoot));
    }
    item.description = description.join(" • ");
    item.tooltip = buildTooltip(entry, label, rev);
    item.contextValue = CONTEXT_VALUE[kind];
    if (kind === "file" && filePath !== undefined) {
      item.resourceUri = fileUris(item, filePath).after;
      item.command = clickCommand(item, this.fileClickAction(repositoryRoot));
    } else {
      item.command = { title: "Show Details", command: "jj.timelineShowDetails", arguments: [item] };
    }
    return item;
  }
}

function itemLabel(entry: PathLogEntry): string {
  const description = entry.description.split("\n")[0].trim();
  const label = description || (entry.currentWorkingCopy ? "Working Copy" : "(no description set)");
  return entry.conflict ? `${label} (conflict)` : label;
}

/** The repo root (`relativePath === ""`) and existing directories get a folder timeline. */
function isDirectory(repositoryRoot: RealPath, relativePath: string): boolean {
  if (relativePath === "") {
    return true;
  }
  return (
    fs.statSync(joinRepositoryPath(repositoryRoot, relativePath), { throwIfNoEntry: false })?.isDirectory() === true
  );
}

/**
 * The file item a command was invoked on. Commands can be invoked without an item (e.g. from the
 * Command Palette) or with a stale item that VS Code dropped when the view reloaded.
 */
function fileItemOf(item: unknown): { item: JJTimelineItem; filePath: string } | undefined {
  return item instanceof JJTimelineItem && item.filePath !== undefined ? { item, filePath: item.filePath } : undefined;
}

function registerTimelineCommands(state: ExtensionState): void {
  const context = state.context;

  registerCommand(
    context,
    "jj.timelineOpenDiff",
    async (arg: unknown) => {
      const fileItem = fileItemOf(arg);
      if (!fileItem) {
        return;
      }
      const { item, filePath } = fileItem;
      const uris = fileUris(item, filePath);
      await vscode.commands.executeCommand(
        "vscode.diff",
        uris.before,
        uris.after,
        formatDiffTitle(item.entry.fileChange?.renamedFrom, path.basename(filePath), undefined, revLabel(item)),
      );
    },
    { errorPrefix: "Failed to open diff" },
  );

  registerCommand(
    context,
    "jj.timelineOpenFile",
    async (arg: unknown) => {
      const fileItem = fileItemOf(arg);
      if (!fileItem) {
        return;
      }
      const { item, filePath } = fileItem;
      const uris = fileUris(item, filePath);
      const fileName = path.basename(filePath);
      // Like the SCM view, a file that the change deleted opens its last version.
      await vscode.commands.executeCommand(
        "vscode.open",
        uris.gone ? uris.before : uris.after,
        {} satisfies vscode.TextDocumentShowOptions,
        uris.gone ? `${fileName} (Deleted)` : formatAtRevTitle(fileName, revLabel(item)),
      );
    },
    { errorPrefix: "Failed to open file" },
  );

  registerCommand(
    context,
    "jj.timelineOpenFileInWorkingCopy",
    async (arg: unknown) => {
      const fileItem = fileItemOf(arg);
      if (!fileItem) {
        return;
      }
      const { item, filePath } = fileItem;
      await vscode.commands.executeCommand("vscode.open", fileUris(item, filePath).live, {});
    },
    { errorPrefix: "Failed to open file" },
  );

  registerCommand(
    context,
    "jj.timelineShowDetails",
    (arg: unknown) => {
      if (!(arg instanceof JJTimelineItem)) {
        return;
      }
      const item = arg;
      if (!state.detailsWebview) {
        throw new Error("The details view is not available");
      }
      state.detailsWebview.showChange(item.entry.commitId, formatChangeIdShort(item.entry.changeId), item.repository);
    },
    { errorPrefix: "Failed to show details" },
  );

  for (const [command, value] of [
    ["jj.timelineCopyChangeId", (item: JJTimelineItem) => item.entry.changeId.changeId],
    ["jj.timelineCopyCommitId", (item: JJTimelineItem) => item.entry.commitId],
  ] as const) {
    registerCommand(
      context,
      command,
      async (item: unknown) => {
        if (item instanceof JJTimelineItem) {
          await vscode.env.clipboard.writeText(value(item));
        }
      },
      { errorPrefix: "Failed to copy" },
    );
  }
}

/**
 * Feeds VS Code's built-in Timeline view: the history of a file or folder, and of the workspace.
 */
export function registerTimeline(state: ExtensionState): void {
  const provider = new JJTimelineProvider(state);
  state.context.subscriptions.push(
    vscode.workspace.registerTimelineProvider(PROVIDER_ID, PROVIDER_LABEL, [...TIMELINE_SCHEMES], provider),
    vscode.workspace.registerWorkspaceTimelineProvider(PROVIDER_ID, PROVIDER_LABEL, provider),
  );
  registerTimelineCommands(state);
}
