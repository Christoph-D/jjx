import * as vscode from "vscode";
import fs from "fs";
import path from "path";
import type { ExtensionState } from "./extension-state";
import { registerCommand } from "./commands";
import { getLogRevset } from "./config";
import { DEFAULT_LOG_LIMIT, TIMELINE_SCHEMES } from "./constants";
import { DETAILS_VIEW_TYPE } from "./details-webview";
import { formatFullChangeId } from "./graph-protocol";
import { logger } from "./logger";
import type { PathFileChange, PathLogEntry } from "./parse-path-log";
import { CancelledError } from "./process";
import type { JJRepository } from "./repository";
import type { RealPath } from "./types";
import { toFsPath, toJJUri } from "./uri";
import { joinRepositoryPath, repositoryRelativePath, resolveRepositoryPath, toWorkspaceUri } from "./workspace-paths";
import {
  descriptionFirstLine,
  filepathToFileset,
  filepathToRootFileset,
  formatAtRevTitle,
  formatChangeIdShort,
  formatDiffTitle,
  formatWorkingCopyTitle,
  toForwardSlashes,
} from "./utils";
import { anyEvent } from "./vscode-utils";

type TimelineKind = "file" | "folder" | "workspace";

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
// VS Code's "Pin Current Timeline" command. It toggles the pin and returns whether the view follows the active
// editor afterwards.
const TOGGLE_FOLLOW_ACTIVE_EDITOR = "timeline.toggleFollowActiveEditor";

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
  /** Whether an explicit refresh loaded the entry; see {@link JJTimelineProvider.resolveOperationIds}. */
  explicit: boolean;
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

function appendPlainText(markdown: vscode.MarkdownString, text: string): void {
  const paragraphs = text.replace(/\r\n/g, "\n").split(/\n{2,}/);
  paragraphs.forEach((paragraph, paragraphIndex) => {
    if (paragraphIndex > 0) {
      markdown.appendMarkdown("\n\n");
    }
    paragraph.split("\n").forEach((line, lineIndex) => {
      if (lineIndex > 0) {
        markdown.appendMarkdown("  \n");
      }
      markdown.appendText(line);
    });
  });
}

function buildTooltip(entry: PathLogEntry, label: string, rev: string): vscode.MarkdownString {
  const markdown = new vscode.MarkdownString();
  const details = [`${rev} • ${entry.author.name} <${entry.author.email}>`];
  details.push(entry.author.timestamp);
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
  appendPlainText(markdown, details.join("\n"));
  const body = entry.description.split("\n").slice(1).join("\n").trim();
  if (body) {
    markdown.appendMarkdown("\n\n---\n\n");
    appendPlainText(markdown, body);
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

class JJTimelineProvider implements vscode.TimelineProvider, vscode.WorkspaceTimelineProvider {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly _onDidChangeTimeline = new vscode.EventEmitter<vscode.Uri | vscode.Uri[] | undefined>();
  readonly onDidChangeTimeline = this._onDidChangeTimeline.event;
  private readonly _onDidChangeWorkspaceTimeline = new vscode.EventEmitter<void>();
  readonly onDidChangeWorkspaceTimeline = this._onDidChangeWorkspaceTimeline.event;
  private repoUpdateGeneration = 0;

  constructor(private readonly state: ExtensionState) {
    const disposables = state.context.subscriptions;
    // Cached timelines are pinned to the operation they were read at; reload them when a
    // repository changes, so new commits and working-copy changes show up.
    state.workspaceSCM.onDidRepoUpdate(
      ({ repoSCM, operationId }) => {
        this.repoUpdateGeneration++;
        // The SCM view catches up with an explicit Timeline refresh a moment later. If every
        // cached timeline that covers the repository was already read at that operation, the
        // update changes nothing the view shows, so keep the cache and avoid a reload (which
        // would also invalidate the items of an open context menu).
        const stale = [...this.cache.values()].some((entry) => {
          const cachedOperationId = entry.operationIds.get(repoSCM.repositoryRoot);
          return cachedOperationId === undefined || operationId === undefined || cachedOperationId !== operationId;
        });
        if (stale || this.cache.size === 0) {
          this.fireChanged();
        }
      },
      undefined,
      disposables,
    );
    vscode.workspace.onDidChangeConfiguration(
      (e) => {
        if (e.affectsConfiguration("jjx.logLimit")) {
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
   * the graph view's refresh button. A repository whose operation cannot be resolved is reported
   * as the timeline of `target(repo)` and left out, so the other repositories still load.
   *
   * The SCM view catches up with the snapshot of an explicit refresh only a moment later. Until
   * then, automatic requests keep the operation the refresh read at for repositories the SCM
   * view tracks, rather than going back to the state from before the snapshot.
   */
  private async resolveOperationIds(
    repos: readonly RepoInfo[],
    triggerKind: vscode.TimelineTriggerKind,
    token: vscode.CancellationToken,
    target: (repo: RepoInfo) => string,
    cached?: CacheEntry,
  ): Promise<Map<string, string>> {
    const ignoreWorkingCopy = triggerKind !== vscode.TimelineTriggerKind.Invoke;
    const operationIds = new Map<string, string>();
    await Promise.all(
      repos.map(async (repo) => {
        if (ignoreWorkingCopy && cached?.explicit && repo.operationId !== undefined) {
          operationIds.set(repo.repositoryRoot, cached.operationIds.get(repo.repositoryRoot) ?? repo.operationId);
          return;
        }
        try {
          const operationId = await repo.repository.getLatestOperationId({ ignoreWorkingCopy, token });
          operationIds.set(repo.repositoryRoot, operationId);
        } catch (error) {
          this.reportError(error, token, target(repo));
        }
      }),
    );
    return operationIds;
  }

  /**
   * Whether the entry was read at the operations in `operationIds`, which must cover the same repositories: the
   * workspace timeline caches all of them, and removing one from the workspace does not fire `onDidRepoUpdate`, so
   * the unchanged operations of the remaining ones must not keep a stale entry alive.
   */
  private isCurrent(cached: CacheEntry, operationIds: Map<string, string>): boolean {
    return (
      cached.operationIds.size === operationIds.size &&
      [...operationIds].every(([root, operationId]) => cached.operationIds.get(root) === operationId)
    );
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
    const relativePath = toForwardSlashes(repositoryRelativePath(repo.repositoryRoot, resolveRepositoryPath(uri)));
    // The same file is shown through `file://` and `jj://` editors; both share one timeline.
    const key = `${repo.repositoryRoot}\0${relativePath}`;
    const cached = this.cache.get(key);
    const explicit = options.triggerKind === vscode.TimelineTriggerKind.Invoke;
    const generation = this.repoUpdateGeneration;
    try {
      const operationIds = await this.resolveOperationIds(
        [repo],
        options.triggerKind,
        token,
        () => uri.toString(),
        cached,
      );
      if (token.isCancellationRequested || !operationIds.has(repo.repositoryRoot)) {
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
        this.remember(key, { operationIds, items, explicit });
        if (generation !== this.repoUpdateGeneration) {
          this.fireChanged();
        }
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
    const explicit = options.triggerKind === vscode.TimelineTriggerKind.Invoke;
    const target = (repo: RepoInfo): string => `${repo.repositoryRoot} in the workspace`;
    const generation = this.repoUpdateGeneration;
    try {
      const operationIds = await this.resolveOperationIds(repos, options.triggerKind, token, target, cached);
      if (token.isCancellationRequested) {
        return undefined;
      }
      let items = cached && this.isCurrent(cached, operationIds) ? cached.items : undefined;
      if (!items) {
        // The workspace timeline lists what the graph view shows, merged across the repositories,
        // minus the root commit. A repository that fails to load is reported and left out; the
        // others still show.
        const revset = `${getLogRevset()} & ~root()`;
        const resolved = repos.flatMap((repo) => {
          const operationId = operationIds.get(repo.repositoryRoot);
          return operationId === undefined ? [] : [{ repo, operationId }];
        });
        const perRepo = await Promise.allSettled(
          resolved.map(({ repo, operationId }) =>
            repo.repository.logPaths(revset, {
              limit: this.logLimit(repo.repositoryRoot),
              operationId,
              token,
            }),
          ),
        );
        if (token.isCancellationRequested) {
          return undefined;
        }
        // Only the repositories whose log loaded are covered by the cache, so a later request
        // retries the failed ones instead of finding the entry current.
        const loadedOperationIds = new Map<string, string>();
        items = perRepo
          .flatMap((result, index) => {
            const { repo, operationId } = resolved[index];
            if (result.status === "rejected") {
              this.reportError(result.reason, token, target(repo));
              return [];
            }
            loadedOperationIds.set(repo.repositoryRoot, operationId);
            return this.createItems(result.value, "workspace", repo.repository, undefined);
          })
          // Repositories have no order relative to each other; their timestamps preserve each
          // repository's log order, so sorting by them merges the repositories chronologically.
          .sort((a, b) => b.timestamp - a.timestamp);
        this.remember(WORKSPACE_CACHE_KEY, { operationIds: loadedOperationIds, items, explicit });
        if (generation !== this.repoUpdateGeneration) {
          this.fireChanged();
        }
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
    const timestamps = monotoneTimestamps(entries);
    return entries.map((entry, index) => this.createItem(entry, timestamps[index], kind, repository, filePath));
  }

  private createItem(
    entry: PathLogEntry,
    timestamp: number,
    kind: TimelineKind,
    repository: JJRepository,
    filePath: string | undefined,
  ): JJTimelineItem {
    const repositoryRoot = repository.repositoryRoot;
    const label = itemLabel(entry);
    const item = new JJTimelineItem(label, timestamp, entry, repository, kind, filePath);
    item.id = entry.commitId;
    item.iconPath = new vscode.ThemeIcon(entry.merge ? "git-merge" : entry.currentWorkingCopy ? "edit" : "git-commit");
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
      // Opening an entry always shows the change's diff, regardless of jjx.fileClickAction; the
      // other file actions are in the context menu.
      item.command = { title: "View as Diff", command: "jj.timelineOpenDiff", arguments: [item] };
    } else {
      item.command = { title: "Show Details", command: "jj.timelineShowDetails", arguments: [item] };
    }
    return item;
  }
}

/**
 * Timestamps for entries in the order jj reported them. VS Code sorts timeline items by timestamp,
 * so the timestamps are clamped to be strictly decreasing in that order, which keeps jj's
 * topological order (important for merge commits) in the Timeline view.
 */
export function monotoneTimestamps(
  entries: readonly Pick<PathLogEntry, "authoredDate" | "currentWorkingCopy">[],
): number[] {
  let previous = Number.POSITIVE_INFINITY;
  return entries.map((entry) => {
    const raw = entry.currentWorkingCopy ? Date.now() : Date.parse(entry.authoredDate);
    previous = Math.min(raw, previous - 1);
    return previous;
  });
}

function itemLabel(entry: PathLogEntry): string {
  const label = descriptionFirstLine(entry.description, entry.currentWorkingCopy ? "Working Copy" : undefined);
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

const textInputKey = (uri: vscode.Uri): string => `text:${uri.toString()}`;
const diffInputKey = (original: vscode.Uri, modified: vscode.Uri): string =>
  `diff:${original.toString()}\0${modified.toString()}`;
const webviewInputKey = (viewType: string): string => `webview:${viewType}`;

/** The key of a tab's input, to tell the tabs opened from the Timeline (see `TimelinePin`). */
function tabInputKey(input: unknown): string | undefined {
  if (input instanceof vscode.TabInputText) {
    return textInputKey(input.uri);
  }
  if (input instanceof vscode.TabInputTextDiff) {
    return diffInputKey(input.original, input.modified);
  }
  if (input instanceof vscode.TabInputWebview) {
    // Webview panels of extensions carry a `mainThreadWebview-` prefix in their tab.
    return webviewInputKey(input.viewType.replace(/^mainThreadWebview-/, ""));
  }
  return undefined;
}

const activeTabInput = (): unknown => vscode.window.tabGroups.activeTabGroup?.activeTab?.input;

/** Whether the active editor shows the file at `uri`. */
function activeEditorShows(uri: vscode.Uri): boolean {
  const input = activeTabInput();
  const shows = (shown: vscode.Uri | undefined): boolean => shown !== undefined && toFsPath(shown) === toFsPath(uri);
  return (
    (input instanceof vscode.TabInputText && shows(input.uri)) ||
    (input instanceof vscode.TabInputTextDiff && (shows(input.original) || shows(input.modified)))
  );
}

/**
 * VS Code's Timeline view follows the active editor, but keeps its place only when the editor shows a `file://` or
 * `git://` URI of the file it lists. An editor opened from the Timeline shows a `jj://` URI or a webview instead, so
 * the view would start over with that and scroll back to the top. The view is therefore pinned while such an editor
 * is active, and follows the active editor again once the user moves on.
 */
class TimelinePin {
  private readonly openedInputs = new Set<string>();
  private opening = 0;
  /** Whether the view is pinned by us; the user's own pins are left alone. */
  private pinned = false;

  private releaseTimer: NodeJS.Timeout | undefined;

  constructor(disposables: vscode.Disposable[]) {
    const scheduleRelease = () => {
      if (this.releaseTimer) {
        clearTimeout(this.releaseTimer);
      }
      this.releaseTimer = setTimeout(() => {
        this.releaseTimer = undefined;
        void this.releaseIfLeft();
      }, 0);
    };
    const { onDidChangeTabs, onDidChangeTabGroups } = vscode.window.tabGroups;
    onDidChangeTabs(scheduleRelease, undefined, disposables);
    onDidChangeTabGroups(scheduleRelease, undefined, disposables);
    vscode.window.onDidChangeActiveTextEditor(scheduleRelease, undefined, disposables);
    disposables.push(
      new vscode.Disposable(() => {
        if (this.releaseTimer) {
          clearTimeout(this.releaseTimer);
        }
      }),
    );
  }

  /** Opens an editor of `file` with the tab input key `inputKey` from the Timeline, keeping the view where it is. */
  async openFileEditor<T>(inputKey: string, file: vscode.Uri, open: () => T | PromiseLike<T>): Promise<T> {
    this.openedInputs.add(inputKey);
    this.opening++;
    try {
      await this.pin(file);
      const result = await open();
      // Webview panels open without waiting for their tab, which is still the previous one when the first tab
      // change arrives.
      await this.waitForOpenedTab();
      return result;
    } catch (error) {
      // Nothing opened, so the view follows the active editor again right away.
      await this.release();
      throw error;
    } finally {
      this.opening--;
      void this.releaseIfLeft();
    }
  }

  private async pin(file: vscode.Uri): Promise<void> {
    if (this.pinned) {
      return;
    }
    // Unpinning makes the view follow the active editor right away, which reloads it unless that shows the file. The
    // view is pinned already then anyway: a view following the active editor lists the file it shows.
    if (!activeEditorShows(file)) {
      return;
    }
    const following = await this.toggleFollowActiveEditor();
    if (following === undefined) {
      return;
    }
    if (following !== false) {
      // The user had pinned the view already; leave that alone.
      await this.toggleFollowActiveEditor();
      return;
    }
    this.pinned = true;
  }

  /** Resolves once a tab opened from the Timeline is the active one, or after a while. */
  private waitForOpenedTab(): Promise<void> {
    if (this.isActiveTabOpened()) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const onChange = (): void => {
        if (this.isActiveTabOpened()) {
          clearTimeout(timer);
          subscription.dispose();
          resolve();
        }
      };
      const { onDidChangeTabs, onDidChangeTabGroups } = vscode.window.tabGroups;
      const subscription = anyEvent<unknown>(onDidChangeTabs, onDidChangeTabGroups)(onChange);
      const timer = setTimeout(() => {
        subscription.dispose();
        resolve();
      }, 2000);
    });
  }

  private async releaseIfLeft(): Promise<void> {
    // While an editor is opening, the active tab is still the one the user is leaving.
    if (this.pinned && this.opening === 0 && !this.isActiveTabOpened()) {
      await this.release();
    }
  }

  private isActiveTabOpened(): boolean {
    const key = tabInputKey(activeTabInput());
    return key !== undefined && this.openedInputs.has(key);
  }

  /** Makes the view follow the active editor again. */
  private async release(): Promise<void> {
    if (!this.pinned) {
      return;
    }
    this.pinned = false;
    const following = await this.toggleFollowActiveEditor();
    // The user toggled the pin in the meantime; follow the active editor again like before.
    if (following !== undefined && following !== true) {
      await this.toggleFollowActiveEditor();
    }
  }

  /** Toggles the view's pin; resolves to whether it follows the active editor afterwards. */
  private async toggleFollowActiveEditor(): Promise<boolean | "unknown" | undefined> {
    try {
      const following: unknown = await vscode.commands.executeCommand(TOGGLE_FOLLOW_ACTIVE_EDITOR);
      return typeof following === "boolean" ? following : "unknown";
    } catch (error) {
      logger.error(`Failed to pin the Timeline view: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }
}

function registerTimelineCommands(state: ExtensionState): void {
  const context = state.context;
  const pin = new TimelinePin(context.subscriptions);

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
      await pin.openFileEditor(diffInputKey(uris.before, uris.after), uris.live, () =>
        vscode.commands.executeCommand(
          "vscode.diff",
          uris.before,
          uris.after,
          formatDiffTitle(item.entry.fileChange?.renamedFrom, path.basename(filePath), undefined, revLabel(item)),
        ),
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
      const uri = uris.gone ? uris.before : uris.after;
      const title = uris.gone ? `${fileName} (Deleted)` : formatAtRevTitle(fileName, revLabel(item));
      await pin.openFileEditor(textInputKey(uri), uris.live, () =>
        vscode.commands.executeCommand("vscode.open", uri, {} satisfies vscode.TextDocumentShowOptions, title),
      );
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
      const details = state.detailsWebview;
      if (!details) {
        throw new Error("The details view is not available");
      }
      const show = (): void =>
        details.showChange(item.entry.commitId, formatChangeIdShort(item.entry.changeId), item.repository);
      // A folder or workspace timeline is pinned or has no file editor to follow, so it stays put anyway.
      if (item.filePath === undefined) {
        return show();
      }
      return pin.openFileEditor(webviewInputKey(DETAILS_VIEW_TYPE), fileUris(item, item.filePath).live, show);
    },
    { errorPrefix: "Failed to show details" },
  );

  for (const [command, value] of [
    ["jj.timelineCopyChangeId", (item: JJTimelineItem) => formatFullChangeId(item.entry.changeId)],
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
