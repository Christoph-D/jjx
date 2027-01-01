import fs from "fs";
import path from "path";
import os from "os";
import * as vscode from "vscode";
import { toFsPath, resolveRev, toJJUri } from "./uri";
import { diffKey, interdiffKey, type JJDecorationProvider } from "./decoration-provider";
import { logger } from "./logger";
import { anyEvent, filterEvent } from "./vscode-utils";
import {
  descriptionFirstLine,
  fileTooltip,
  formatAtRevTitle,
  formatChangeIdShort,
  formatDiffTitle,
  formatWorkingCopyTitle,
  isDescendant,
  normalizePath,
  pathEquals,
} from "./utils";
import { asRealPath, resolveRepositoryPath, toWorkspaceSpelling } from "./workspace-paths";
import { resolveOpStoreDir } from "./op-store";
import { JJFileSystemProvider } from "./file-system-provider";
import { getConfigArgs, getJJPath, getAutoSnapshot } from "./config";
import { collectProcessOutput, spawnJJ, CancelledError } from "./process";
import { extensionDir } from "./config";
import { JJRepository } from "./repository";
import { StaleWorkingCopyError } from "./errors";
import type {
  ChangeId,
  FileStatus,
  FullChangeId,
  NormalizedPath,
  RealPath,
  RepositoryStatus,
  Show,
  Change,
  WorkspacePath,
} from "./types";
import { TIMEOUTS, MINIMUM_JJ_VERSION, type JJVersion } from "./constants";

const checkedJjVersions = new Map<string, JJVersion | undefined>();

async function checkJJVersion(jjFilepath: string): Promise<JJVersion | undefined> {
  if (checkedJjVersions.has(jjFilepath)) {
    return checkedJjVersions.get(jjFilepath);
  }

  let version: JJVersion | undefined;
  try {
    const output = await collectProcessOutput(
      spawnJJ(jjFilepath, ["version", "--ignore-working-copy"], {
        timeout: TIMEOUTS.DEFAULT,
        cwd: os.homedir(),
      }),
    );
    const match = output.stdout
      .toString()
      .trim()
      .match(/^jj (\d+)\.(\d+)\.(\d+)/);
    if (match) {
      version = {
        major: parseInt(match[1], 10),
        minor: parseInt(match[2], 10),
        patch: parseInt(match[3], 10),
      };
      if (
        version.major < MINIMUM_JJ_VERSION.major ||
        (version.major === MINIMUM_JJ_VERSION.major && version.minor < MINIMUM_JJ_VERSION.minor)
      ) {
        void vscode.window.showErrorMessage(
          `Jujutsu X requires jj version ${MINIMUM_JJ_VERSION.major}.${MINIMUM_JJ_VERSION.minor}.${MINIMUM_JJ_VERSION.patch} or later. It may work incorrectly with the currently installed version: ${version.major}.${version.minor}.${version.patch}.`,
        );
      }
    }
  } catch (error) {
    logger.error(`Failed to check jj version: ${String(error)}`);
  }

  checkedJjVersions.set(jjFilepath, version);
  return version;
}

export class WorkspaceSourceControlManager {
  private repoInfos: Map<
    string,
    {
      jjPath: Awaited<ReturnType<typeof getJJPath>>;
      jjConfigArgs: string[];
      repoRoot: RealPath;
      jjVersion: JJVersion | undefined;
    }
  > = new Map();
  repoSCMs: RepositorySourceControlManager[] = [];
  subscriptions: {
    dispose(): unknown;
  }[] = [];
  fileSystemProvider: JJFileSystemProvider;
  private cancellationTokenSource = new vscode.CancellationTokenSource();
  jjBinaryNotFound = false;
  noRepoFound = false;
  private errorSourceControl: vscode.SourceControl | undefined;
  private errorResourceGroup: vscode.SourceControlResourceGroup | undefined;

  private _onDidRepoUpdate = new vscode.EventEmitter<{
    repoSCM: RepositorySourceControlManager;
    operationId?: string;
    forceRefresh: ForceRefresh;
    preserveGraphScroll?: boolean;
    scrollGraphToWorkingCopy?: boolean;
  }>();
  readonly onDidRepoUpdate: vscode.Event<{
    repoSCM: RepositorySourceControlManager;
    operationId?: string;
    forceRefresh: ForceRefresh;
    preserveGraphScroll?: boolean;
    scrollGraphToWorkingCopy?: boolean;
  }> = this._onDidRepoUpdate.event;

  constructor(private decorationProvider: JJDecorationProvider) {
    this.fileSystemProvider = new JJFileSystemProvider(this);
    this.subscriptions.push(this.fileSystemProvider);
    this.subscriptions.push(
      vscode.workspace.registerFileSystemProvider("jj", this.fileSystemProvider, {
        isReadonly: true,
        isCaseSensitive: true,
      }),
    );
  }

  private showErrorState(placeholder: string, label: string) {
    if (this.errorSourceControl) {
      return;
    }
    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders || workspaceFolders.length === 0) {
      return;
    }
    const rootUri = workspaceFolders[0].uri;
    this.errorSourceControl = vscode.scm.createSourceControl("jj", "Jujutsu", rootUri);
    this.errorSourceControl.inputBox.placeholder = placeholder;
    this.errorResourceGroup = this.errorSourceControl.createResourceGroup("error", label);
  }

  private clearErrorState() {
    if (!this.errorSourceControl) {
      return;
    }
    this.errorSourceControl.dispose();
    this.errorSourceControl = undefined;
    this.errorResourceGroup = undefined;
  }

  async refresh(token?: vscode.CancellationToken) {
    const effectiveToken = token ?? this.cancellationTokenSource.token;

    const newRepoInfos = new Map<
      string,
      {
        jjPath: Awaited<ReturnType<typeof getJJPath>>;
        jjConfigArgs: string[];
        repoRoot: RealPath;
        jjVersion: JJVersion | undefined;
      }
    >();
    let anyBinaryNotFound = false;
    for (const workspaceFolder of vscode.workspace.workspaceFolders || []) {
      if (effectiveToken.isCancellationRequested) {
        return false;
      }
      try {
        const jjPath = await getJJPath(workspaceFolder.uri.fsPath);
        if (effectiveToken.isCancellationRequested) {
          return false;
        }
        const jjVersion = await checkJJVersion(jjPath.filepath);
        if (effectiveToken.isCancellationRequested) {
          return false;
        }
        const jjConfigArgs = getConfigArgs(extensionDir);

        // jj reports the root in its resolved spelling; resolveRepositoryPath keeps that
        // spelling while resolving any symlinks the workspace folder was opened through.
        const repoRoot = resolveRepositoryPath(
          (
            await collectProcessOutput(
              spawnJJ(jjPath.filepath, ["--ignore-working-copy", "root"], {
                timeout: TIMEOUTS.DEFAULT,
                cwd: workspaceFolder.uri.fsPath,
              }),
              effectiveToken,
            )
          ).stdout
            .toString()
            .trim(),
        );
        if (effectiveToken.isCancellationRequested) {
          return false;
        }

        const repoUri = vscode.Uri.file(repoRoot).toString();

        if (!newRepoInfos.has(repoUri)) {
          newRepoInfos.set(repoUri, {
            jjPath,
            jjConfigArgs,
            repoRoot,
            jjVersion,
          });
        }
      } catch (e) {
        if (e instanceof CancelledError) {
          return false;
        }
        if (e instanceof Error && e.message.includes("no jj repo in")) {
          logger.debug(`No jj repo in ${workspaceFolder.uri.fsPath}`);
        } else {
          if (
            e instanceof Error &&
            (e.message.includes("jj CLI not found") || e.message.includes("jjx.jjPath is not an executable"))
          ) {
            anyBinaryNotFound = true;
          }
          logger.error(`Error while initializing jjx in workspace ${workspaceFolder.uri.fsPath}: ${String(e)}`);
        }
        continue;
      }
    }

    const oldRepoInfos = this.repoInfos;

    const oldRepoSCMsByKey = new Map<string, RepositorySourceControlManager>();
    for (const repoSCM of this.repoSCMs) {
      const key = vscode.Uri.file(repoSCM.repositoryRoot).toString();
      oldRepoSCMsByKey.set(key, repoSCM);
    }

    const keysToRecreate = new Set<string>();
    const keysToRemove = new Set<string>();
    let isAnyRepoChanged = false;

    for (const [key, value] of newRepoInfos) {
      const oldValue = oldRepoInfos.get(key);
      if (!oldValue) {
        isAnyRepoChanged = true;
        keysToRecreate.add(key);
        logger.info(`Detected new jj repo in workspace: ${key}`);
      } else if (
        oldValue.jjPath.filepath !== value.jjPath.filepath ||
        oldValue.jjConfigArgs.join(" ") !== value.jjConfigArgs.join(" ") ||
        oldValue.repoRoot !== value.repoRoot
      ) {
        isAnyRepoChanged = true;
        keysToRecreate.add(key);
        logger.info(`Detected change that requires reinitialization in workspace: ${key}`);
      }
    }
    for (const key of oldRepoInfos.keys()) {
      if (!newRepoInfos.has(key)) {
        isAnyRepoChanged = true;
        keysToRemove.add(key);
        logger.info(`Detected jj repo removal in workspace: ${key}`);
      }
    }

    this.repoInfos = newRepoInfos;
    this.decorationProvider.removeStaleRepositories([...newRepoInfos.values()].map(({ repoRoot }) => repoRoot));

    for (const key of keysToRemove) {
      oldRepoSCMsByKey.get(key)?.dispose();
      oldRepoSCMsByKey.delete(key);
    }
    for (const key of keysToRecreate) {
      oldRepoSCMsByKey.get(key)?.dispose();
      oldRepoSCMsByKey.delete(key);
    }

    const updatedRepoSCMs = [...oldRepoSCMsByKey.values()];
    for (const key of keysToRecreate) {
      if (effectiveToken.isCancellationRequested) {
        break;
      }
      const { repoRoot, jjPath, jjConfigArgs, jjVersion } = newRepoInfos.get(key)!;
      logger.info(`Initializing jjx in workspace ${key}. Using jj at ${jjPath.filepath} (${jjPath.source}).`);
      const repoSCM = new RepositorySourceControlManager(
        repoRoot,
        this.decorationProvider,
        this.fileSystemProvider,
        jjPath.filepath,
        jjConfigArgs,
        jjVersion,
      );
      repoSCM.onDidUpdate(
        (e) => {
          this._onDidRepoUpdate.fire({
            repoSCM,
            operationId: e?.operationId,
            forceRefresh: e.forceRefresh,
            preserveGraphScroll: e.preserveGraphScroll,
            scrollGraphToWorkingCopy: e.scrollGraphToWorkingCopy,
          });
        },
        undefined,
        repoSCM.subscriptions,
      );
      updatedRepoSCMs.push(repoSCM);
    }
    this.repoSCMs = updatedRepoSCMs;
    void vscode.commands.executeCommand("setContext", "jj.hasMultipleRepos", updatedRepoSCMs.length > 1);

    if (updatedRepoSCMs.length > 0) {
      this.clearErrorState();
      this.jjBinaryNotFound = false;
      this.noRepoFound = false;
      void vscode.commands.executeCommand("setContext", "jj.jjBinaryFound", true);
    } else if (anyBinaryNotFound) {
      this.jjBinaryNotFound = true;
      this.noRepoFound = false;
      this.showErrorState("Waiting for jj binary...", "Error: jj binary not found");
      void vscode.commands.executeCommand("setContext", "jj.jjBinaryFound", false);
    } else {
      this.jjBinaryNotFound = false;
      this.noRepoFound = true;
      this.showErrorState("No Repository Found", "No jj repository found");
      void vscode.commands.executeCommand("setContext", "jj.jjBinaryFound", true);
    }

    return isAnyRepoChanged;
  }

  getRepositorySourceControlManagerFromSourceControl(sourceControl: vscode.SourceControl) {
    return this.repoSCMs.find((repo) => repo.sourceControl === sourceControl);
  }

  getRepositoryFromSourceControl(sourceControl: vscode.SourceControl) {
    return this.getRepositorySourceControlManagerFromSourceControl(sourceControl)?.repository;
  }

  getByRoot(root: string) {
    return this.repoSCMs.find((repo) => repo.repositoryRoot === root);
  }

  getRepositorySourceControlManagerFromUri(uri: vscode.Uri) {
    return this.getRepositorySourceControlManagerFromRealPath(resolveRepositoryPath(uri));
  }

  /**
   * Finds the innermost repository containing `fsPath`. Workspace folders can nest (a repository
   * inside another one), in which case the inner repository is responsible for the path.
   */
  getRepositorySourceControlManagerFromRealPath(fsPath: RealPath) {
    return this.repoSCMs
      .filter((repo) => isDescendant(repo.repositoryRoot, fsPath))
      .sort((a, b) => b.repositoryRoot.length - a.repositoryRoot.length)[0];
  }

  /**
   * The repository responsible for `uri`: the repository of its workspace folder, or the nested jj
   * repository or workspace that jj itself would pick for the path (see
   * {@link RepositorySourceControlManager.repositoryForPath}). Repo-relative paths of `uri` must be
   * computed against the result's `repositoryRoot`.
   */
  getRepositoryFromUri(uri: vscode.Uri) {
    return this.getRepositorySourceControlManagerFromUri(uri)?.repositoryForPath(resolveRepositoryPath(uri));
  }

  getRepositorySourceControlManagerFromResourceGroup(resourceGroup: vscode.SourceControlResourceGroup) {
    return this.repoSCMs.find(
      (repo) =>
        repo.workingCopyResourceGroup === resourceGroup ||
        repo.untrackedResourceGroup === resourceGroup ||
        repo.parentResourceGroups.includes(resourceGroup) ||
        repo.selectedCommitResourceGroup === resourceGroup ||
        repo.diffResourceGroup === resourceGroup,
    );
  }

  getRepositoryFromResourceGroup(resourceGroup: vscode.SourceControlResourceGroup) {
    return this.getRepositorySourceControlManagerFromResourceGroup(resourceGroup)?.repository;
  }

  getSelectedCommitChangeId(resourceGroup: vscode.SourceControlResourceGroup): FullChangeId | undefined {
    const repo = this.getRepositorySourceControlManagerFromResourceGroup(resourceGroup);
    if (repo?.selectedCommitResourceGroup === resourceGroup) {
      return repo.selectedCommitChangeId;
    }
    return undefined;
  }

  getResourceGroupFromResourceState(resourceState: vscode.SourceControlResourceState) {
    const resourceUri = resourceState.resourceUri;

    for (const repo of this.repoSCMs) {
      const groups = [
        repo.workingCopyResourceGroup,
        repo.untrackedResourceGroup,
        ...repo.parentResourceGroups,
        ...(repo.selectedCommitResourceGroup ? [repo.selectedCommitResourceGroup] : []),
        ...(repo.diffResourceGroup ? [repo.diffResourceGroup] : []),
      ];

      for (const group of groups) {
        if (group.resourceStates.some((state) => state.resourceUri.toString() === resourceUri.toString())) {
          return group;
        }
      }
    }

    throw new Error("Resource state not found in any resource group");
  }

  /**
   * Disposes and re-creates the file system watchers of every repository in the workspace.
   */
  resetWatchers() {
    for (const repoSCM of this.repoSCMs) {
      repoSCM.resetWatchers();
    }
  }

  dispose() {
    this.cancellationTokenSource.cancel();
    this.cancellationTokenSource.dispose();
    for (const subscription of this.repoSCMs) {
      subscription.dispose();
    }
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    this.repoInfos.clear();
    this.repoSCMs = [];
  }
}

export function provideOriginalResource(uri: vscode.Uri) {
  if (!["file", "jj"].includes(uri.scheme)) {
    return undefined;
  }

  const rev = resolveRev(uri, { diffOriginalRevBehavior: "exclude", excludeSpecial: true });
  if (!rev) {
    return undefined;
  }
  const filePath = toFsPath(uri);
  const originalUri = toJJUri(vscode.Uri.file(filePath), {
    diffOriginalRev: rev,
  });

  return originalUri;
}

/**
 * The jj workspace root of `fsPath` (resolved spelling): the nearest of its ancestor directories,
 * at most `repositoryRoot`, that holds a `.jj` directory. jj discovers the workspace the same way, so
 * a nested jj repository or workspace below `repositoryRoot` is resolved to itself, not to the
 * outer repository. Returns `repositoryRoot` when no nested `.jj` is found.
 */
function findWorkspaceRoot(repositoryRoot: RealPath, fsPath: RealPath): RealPath {
  for (let directory = fsPath; ; directory = asRealPath(path.dirname(directory))) {
    if (fs.statSync(path.join(directory, ".jj"), { throwIfNoEntry: false })?.isDirectory()) {
      return directory;
    }
    if (pathEquals(directory, repositoryRoot) || path.dirname(directory) === directory) {
      return repositoryRoot;
    }
  }
}

export type ForceRefresh = "force" | "if-changed";

// A from/to comparison selection in the SCM view.
interface DiffSelection {
  from: ChangeId;
  to: ChangeId;
  fromIsWorkingCopy: boolean;
  toIsWorkingCopy: boolean;
}

class RepositorySourceControlManager {
  subscriptions: {
    dispose(): unknown;
  }[] = [];
  sourceControl: vscode.SourceControl;
  workingCopyResourceGroup: vscode.SourceControlResourceGroup;
  untrackedResourceGroup: vscode.SourceControlResourceGroup;
  parentResourceGroups: vscode.SourceControlResourceGroup[] = [];
  selectedCommitResourceGroup: vscode.SourceControlResourceGroup | undefined;
  selectedCommitShowResult: Show | undefined;
  selectedCommitChangeId: FullChangeId | undefined;
  diffResourceGroup: vscode.SourceControlResourceGroup | undefined;
  diffSelection: DiffSelection | undefined;
  diffFileStatuses: FileStatus[] | undefined;
  diffMode: "diff" | "interdiff" = "diff";
  repository: JJRepository;
  checkForUpdatesPromise: Promise<void> | undefined;
  // True when a "force" refresh was requested while another refresh was already in flight. The
  // next refresh honors it so the force intent is not dropped by coalescing.
  forceRefreshPending = false;
  // True when a refresh requested while another was in flight should scroll the graph to the top.
  preserveGraphScrollPending: boolean | undefined;
  // True when a refresh requested while another was in flight should scroll the graph to the working copy.
  scrollGraphToWorkingCopyPending: boolean | undefined;
  private cancellationTokenSource = new vscode.CancellationTokenSource();

  private _onDidUpdate = new vscode.EventEmitter<{
    operationId?: string;
    forceRefresh: ForceRefresh;
    preserveGraphScroll?: boolean;
    scrollGraphToWorkingCopy?: boolean;
  }>();
  readonly onDidUpdate: vscode.Event<{
    operationId?: string;
    forceRefresh: ForceRefresh;
    preserveGraphScroll?: boolean;
    scrollGraphToWorkingCopy?: boolean;
  }> = this._onDidUpdate.event;

  operationId: string | undefined;
  fileStatusesByChange: Map<string, FileStatus[]> = new Map();
  conflictedFilesByChange: Map<string, Set<NormalizedPath>> = new Map();
  trackedFiles: Set<NormalizedPath> = new Set();
  status: RepositoryStatus | undefined;
  parentShowResults: Map<string, Show> = new Map();
  private watcherDebounceTimer: NodeJS.Timeout | undefined;
  private watcherSubscriptions: {
    dispose(): unknown;
  }[] = [];
  /** Handles for nested jj repositories inside this one (see {@link repositoryForPath}), by root. */
  private nestedRepositories = new Map<string, JJRepository>();

  constructor(
    public repositoryRoot: RealPath,
    private decorationProvider: JJDecorationProvider,
    private fileSystemProvider: JJFileSystemProvider,
    jjPath: string,
    jjConfigArgs: string[],
    jjVersion: JJVersion | undefined,
  ) {
    this.repository = new JJRepository(repositoryRoot, jjPath, jjConfigArgs, jjVersion);

    this.sourceControl = vscode.scm.createSourceControl("jj", "Jujutsu", vscode.Uri.file(repositoryRoot));
    this.subscriptions.push(this.sourceControl);

    this.workingCopyResourceGroup = this.sourceControl.createResourceGroup("@", "Working Copy");
    this.subscriptions.push(this.workingCopyResourceGroup);

    // Created immediately after the working copy group so that VS Code (which
    // renders SCM resource groups in creation order) places "Untracked Files"
    // directly below "Working Copy". Hidden when empty so it only appears when
    // there are untracked files.
    this.untrackedResourceGroup = this.sourceControl.createResourceGroup("untracked", "Untracked Files");
    this.untrackedResourceGroup.hideWhenEmpty = true;
    this.subscriptions.push(this.untrackedResourceGroup);

    this.updatePlaceholderText();

    this.sourceControl.acceptInputCommand = {
      command: "jj.new",
      title: "Create New Change",
      arguments: [this.sourceControl],
    };

    this.sourceControl.quickDiffProvider = {
      provideOriginalResource,
    };

    this.resetWatchers();
  }

  /**
   * Disposes any existing file system watchers and sets up fresh ones. Called on construction
   * and whenever the user refreshes a view, so stale or broken watchers are rebuilt.
   */
  resetWatchers() {
    for (const subscription of this.watcherSubscriptions) {
      subscription.dispose();
    }
    this.watcherSubscriptions = [];

    const opStore = resolveOpStoreDir(path.join(this.repositoryRoot, ".jj/repo"));
    if ("dir" in opStore) {
      const opstoreWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(opStore.dir, "*"));
      this.watcherSubscriptions.push(opstoreWatcher);

      const opstoreChangedWatchEvent = anyEvent(
        opstoreWatcher.onDidCreate,
        opstoreWatcher.onDidChange,
        opstoreWatcher.onDidDelete,
      );
      opstoreChangedWatchEvent(() => this.handleWatcherEvent(), undefined, this.watcherSubscriptions);
    } else {
      logger.warn(
        `Not watching the operation store of ${this.repositoryRoot}: ${opStore.problem}. ` +
          "Operations will only be noticed by polling.",
      );
    }

    const repoWatcher = vscode.workspace.createFileSystemWatcher("**/*");
    this.watcherSubscriptions.push(repoWatcher);

    const repoChangedWatchEvent = filterEvent(
      anyEvent(repoWatcher.onDidCreate, repoWatcher.onDidChange, repoWatcher.onDidDelete),
      (uri) => {
        const realFsPath = resolveRepositoryPath(uri);
        const relativePath = path.relative(this.repositoryRoot, realFsPath);
        const segments = relativePath.split(path.sep);
        return !segments.includes(".jj") && !segments.includes(".git");
      },
    );
    repoChangedWatchEvent(() => this.handleWatcherEvent(), undefined, this.watcherSubscriptions);
  }

  private handleWatcherEvent() {
    if (this.watcherDebounceTimer) {
      clearTimeout(this.watcherDebounceTimer);
    }
    this.watcherDebounceTimer = setTimeout(() => {
      this.watcherDebounceTimer = undefined;
      this.fileSystemProvider.onDidChangeRepository({
        repositoryRoot: this.repositoryRoot,
      });
      void this.checkForUpdates(undefined, "if-changed");
    }, TIMEOUTS.REPO_WATCHER_DEBOUNCE);
  }

  /**
   * The repository responsible for `fsPath` (resolved spelling): this one, or the nested jj
   * repository jj itself picks for the path, which has its own history. Paths are repo-relative to
   * the result's `repositoryRoot`.
   */
  repositoryForPath(fsPath: RealPath): JJRepository {
    const root = findWorkspaceRoot(this.repositoryRoot, fsPath);
    if (root === this.repositoryRoot) {
      return this.repository;
    }
    let nested = this.nestedRepositories.get(root);
    if (!nested) {
      logger.info(`Using the nested jj repository at ${root} for paths below it`);
      nested = this.repository.forWorkspaceRoot(root);
      this.nestedRepositories.set(root, nested);
    }
    return nested;
  }

  updatePlaceholderText() {
    this.sourceControl.inputBox.placeholder = "Commit Message... (Ctrl+Enter or Shift+Ctrl+Enter)";
  }

  async checkForUpdates(
    token: vscode.CancellationToken | undefined,
    forceRefresh: ForceRefresh,
    options?: { preserveGraphScroll?: boolean; scrollGraphToWorkingCopy?: boolean },
  ) {
    const effectiveToken = token ?? this.cancellationTokenSource.token;
    if (forceRefresh === "force") {
      // Register the intent up front so it is not dropped when this call is coalesced onto an
      // in-flight refresh below.
      this.forceRefreshPending = true;
    }
    if (options?.preserveGraphScroll === false) {
      this.preserveGraphScrollPending = false;
    }
    if (options?.scrollGraphToWorkingCopy) {
      this.scrollGraphToWorkingCopyPending = true;
    }

    // Loop instead of just awaiting an in-flight refresh so that a "force" request is never lost
    // and so a "force" caller does not resolve until a force refresh has actually completed.
    // The single-threaded async runtime means only one caller executes between awaits, so
    // checkForUpdatesPromise doubles as a coalescing lock.
    let observedRefresh = false;
    for (;;) {
      if (this.checkForUpdatesPromise) {
        await this.checkForUpdatesPromise;
        observedRefresh = true;
        continue;
      }
      const pendingForce = this.forceRefreshPending;
      const pendingPreserveGraphScroll = this.preserveGraphScrollPending;
      const pendingScrollGraphToWorkingCopy = this.scrollGraphToWorkingCopyPending;
      // An if-changed caller that already joined a refresh is done unless a force is pending.
      if (
        !pendingForce &&
        pendingPreserveGraphScroll === undefined &&
        pendingScrollGraphToWorkingCopy === undefined &&
        observedRefresh
      ) {
        return;
      }
      this.forceRefreshPending = false;
      this.preserveGraphScrollPending = undefined;
      this.scrollGraphToWorkingCopyPending = undefined;
      const refreshForce: ForceRefresh = pendingForce ? "force" : "if-changed";
      this.checkForUpdatesPromise = this.checkForUpdatesWithDeadline(
        effectiveToken,
        refreshForce,
        pendingPreserveGraphScroll,
        pendingScrollGraphToWorkingCopy,
      );
      try {
        await this.checkForUpdatesPromise;
      } finally {
        this.checkForUpdatesPromise = undefined;
      }
      observedRefresh = true;
    }
  }

  /**
   * Wraps checkForUpdatesUnsafe in a watchdog: a refresh that has not completed within
   * TIMEOUTS.REFRESH_DEADLINE is cancelled so checkForUpdatesPromise (the coalescing lock)
   * is released again. Without this, a single stalled jj subprocess would silently stop all
   * polling for the repository.
   */
  private async checkForUpdatesWithDeadline(
    token: vscode.CancellationToken,
    forceRefresh: ForceRefresh,
    preserveGraphScroll?: boolean,
    scrollGraphToWorkingCopy?: boolean,
  ): Promise<void> {
    const deadlineCancellation = new vscode.CancellationTokenSource();
    const parentCancellation = token.onCancellationRequested(() => deadlineCancellation.cancel());
    const deadlineTimer = setTimeout(() => {
      logger.error(
        `Repository refresh for ${this.repositoryRoot} did not complete within ` +
          `${TIMEOUTS.REFRESH_DEADLINE}ms, cancelling it`,
      );
      deadlineCancellation.cancel();
    }, TIMEOUTS.REFRESH_DEADLINE);
    try {
      await this.checkForUpdatesUnsafe(
        deadlineCancellation.token,
        forceRefresh,
        preserveGraphScroll,
        scrollGraphToWorkingCopy,
      );
    } catch (e) {
      if (!(e instanceof CancelledError)) {
        throw e;
      }
    } finally {
      clearTimeout(deadlineTimer);
      parentCancellation.dispose();
      deadlineCancellation.dispose();
    }
  }

  /**
   * This should never be called concurrently.
   */
  async checkForUpdatesUnsafe(
    token: vscode.CancellationToken,
    forceRefresh: ForceRefresh,
    preserveGraphScroll?: boolean,
    scrollGraphToWorkingCopy?: boolean,
  ) {
    // Only an explicit refresh snapshots the working copy; automatic refreshes (polling, file
    // watcher) do so only if jjx.autoSnapshot is enabled. Without a snapshot, jj never
    // reports a stale working copy, so stale handling below is limited to snapshotting refreshes.
    const snapshot = forceRefresh === "force" || getAutoSnapshot(this.repositoryRoot);
    let latestOperationId: string;
    try {
      latestOperationId = await this.repository.getLatestOperationId({ ignoreWorkingCopy: !snapshot, token });
      if (token.isCancellationRequested) {
        return;
      }
      this.repository.resetAutoUpdateStaleAttempted();
    } catch (error) {
      if (error instanceof CancelledError) {
        return;
      }
      if (error instanceof StaleWorkingCopyError) {
        const didAutoUpdate = await this.repository.tryAutoUpdateStale(token);
        if (token.isCancellationRequested) {
          return;
        }
        if (didAutoUpdate) {
          await this.checkForUpdatesUnsafe(token, forceRefresh, preserveGraphScroll, scrollGraphToWorkingCopy);
          return;
        }
        // Need to update the graph view to show the stale state.
        this._onDidUpdate.fire({ forceRefresh, preserveGraphScroll, scrollGraphToWorkingCopy });
      }
      throw error;
    }
    if (token.isCancellationRequested) {
      return;
    }
    if (this.operationId !== latestOperationId || forceRefresh === "force") {
      const status = await this.repository.getStatus({
        token,
        operationId: latestOperationId,
        ignoreWorkingCopy: !snapshot,
      });

      if (token.isCancellationRequested) {
        return;
      }
      await this.updateState(status, token, latestOperationId);
      if (token.isCancellationRequested) {
        return;
      }
      this.render();
      // Commit the operation id only after the refresh completed so a cancelled refresh (e.g.
      // watchdog aborted) retries the same operation on the next poll.
      this.operationId = latestOperationId;

      this._onDidUpdate.fire({
        operationId: latestOperationId,
        forceRefresh,
        preserveGraphScroll,
        scrollGraphToWorkingCopy,
      });
    }
  }

  async updateState(status: RepositoryStatus, token: vscode.CancellationToken, operationId?: string) {
    const newTrackedFiles = new Set<NormalizedPath>();
    const newParentShowResults = new Map<string, Show>();
    const newFileStatusesByChange = new Map<string, FileStatus[]>([["@", status.fileStatuses]]);
    const newConflictedFilesByChange = new Map<string, Set<NormalizedPath>>([["@", status.conflictedFiles]]);

    const trackedFilesList = await this.repository.fileList({ token, operationId });
    if (token.isCancellationRequested) {
      return;
    }
    for (const t of trackedFilesList) {
      const pathParts = t.split(path.sep);
      let currentPath = this.repositoryRoot + path.sep;
      for (const p of pathParts) {
        currentPath += p;
        newTrackedFiles.add(normalizePath(asRealPath(currentPath)));
        currentPath += path.sep;
      }
    }

    const parentShowPromises = status.parentChanges.map(async (parentChange) => {
      const rev = parentChange.changeId.changeId;
      const showResult = await this.repository.show(rev, { token, operationId });
      return { changeId: parentChange.changeId.changeId, showResult };
    });

    const parentShowResultsArray = await Promise.all(parentShowPromises);
    if (token.isCancellationRequested) {
      return;
    }

    for (const { changeId, showResult } of parentShowResultsArray) {
      newParentShowResults.set(changeId, showResult);
      newFileStatusesByChange.set(changeId, showResult.fileStatuses);
      newConflictedFilesByChange.set(changeId, showResult.conflictedFiles);
    }

    this.status = status;
    this.fileStatusesByChange = newFileStatusesByChange;
    this.conflictedFilesByChange = newConflictedFilesByChange;
    this.parentShowResults = newParentShowResults;
    this.trackedFiles = newTrackedFiles;
  }

  static getLabel(prefix: string, change: Change, showChangeId: boolean = true) {
    const parts: string[] = [prefix];
    if (showChangeId) {
      parts.push(` [${formatChangeIdShort(change.changeId)}]`);
    }
    const description = descriptionFirstLine(change.description, "");
    if (description) {
      parts.push(` • ${description}`);
    }
    if (change.isConflict) {
      parts.push(" (conflict)");
    }
    return parts.join("");
  }

  render() {
    if (!this.status?.workingCopy) {
      throw new Error("Cannot render source control without a current working copy change.");
    }

    const config = vscode.workspace.getConfiguration("jjx", vscode.Uri.file(this.repositoryRoot));
    const fileClickAction = config.get<"diff" | "at-revision" | "working-copy">("fileClickAction") || "diff";

    this.workingCopyResourceGroup.label = RepositorySourceControlManager.getLabel(
      "Working Copy",
      this.status.workingCopy,
      false,
    );
    this.workingCopyResourceGroup.resourceStates = buildResourceStates(this.status.fileStatuses, {
      toRev: formatWorkingCopyTitle(),
      fileClickAction,
      conflictedFiles: this.status.conflictedFiles,
    });
    this.sourceControl.count = this.status.fileStatuses.length;

    this.untrackedResourceGroup.resourceStates = buildUntrackedResourceStates(this.status.untrackedFiles);

    const showParentChangeId = this.status.parentChanges.length > 1;
    const desiredParentIds = this.status.parentChanges.map((change) => change.changeId.changeId);
    const currentParentIds = this.parentResourceGroups.map((group) => group.id);
    const parentOrderMatches =
      currentParentIds.length === desiredParentIds.length &&
      currentParentIds.every((id, index) => id === desiredParentIds[index]);
    if (!parentOrderMatches) {
      // VS Code displays source control resource groups in creation order, and there is no
      // API to reorder them. Recreate the parent groups whenever jj's reported parent order
      // (or set of parents) changes so the change view matches jj's native ordering.
      for (const group of this.parentResourceGroups) {
        group.dispose();
      }
      this.parentResourceGroups = [];
    }

    let newParentCreated = false;
    for (const parentChange of this.status.parentChanges) {
      let parentChangeResourceGroup = this.parentResourceGroups.find(
        (group) => group.id === parentChange.changeId.changeId,
      );
      if (!parentChangeResourceGroup) {
        parentChangeResourceGroup = this.sourceControl.createResourceGroup(
          parentChange.changeId.changeId,
          RepositorySourceControlManager.getLabel("Parent Commit", parentChange, showParentChangeId),
        );
        this.parentResourceGroups.push(parentChangeResourceGroup);
        newParentCreated = true;
      } else {
        parentChangeResourceGroup.label = RepositorySourceControlManager.getLabel(
          "Parent Commit",
          parentChange,
          showParentChangeId,
        );
      }

      const showResult = this.parentShowResults.get(parentChange.changeId.changeId);
      if (showResult) {
        parentChangeResourceGroup.resourceStates = buildResourceStates(showResult.fileStatuses, {
          changeId: parentChange.changeId.changeId,
          toRev: formatChangeIdShort(parentChange.changeId),
          fileClickAction,
          conflictedFiles: this.conflictedFilesByChange.get(parentChange.changeId.changeId),
          workingCopyConflictedFiles: this.status.conflictedFiles,
        });
      }
    }

    // VS Code renders SCM groups in creation order with no reorder API. Always
    // dispose the tail group here and let it be recreated below the parents.
    if (newParentCreated) {
      this.selectedCommitResourceGroup?.dispose();
      this.selectedCommitResourceGroup = undefined;
      this.diffResourceGroup?.dispose();
      this.diffResourceGroup = undefined;
    }

    if (this.selectedCommitShowResult) {
      const changeId = this.selectedCommitShowResult.change.changeId.changeId;
      this.selectedCommitChangeId = changeId;
      const isParent = this.status.parentChanges.some((p) => p.changeId.changeId === changeId);
      const isWorkingCopy = this.status.workingCopy.changeId.changeId === changeId;
      if (isParent || isWorkingCopy) {
        this.selectedCommitResourceGroup?.dispose();
        this.selectedCommitResourceGroup = undefined;
        this.selectedCommitChangeId = undefined;
      } else {
        if (!this.selectedCommitResourceGroup) {
          this.selectedCommitResourceGroup = this.sourceControl.createResourceGroup("selected", "Selected Commit");
        }
        this.selectedCommitResourceGroup.label = RepositorySourceControlManager.getLabel(
          "Selected Commit",
          this.selectedCommitShowResult.change,
        );
        this.selectedCommitResourceGroup.resourceStates = buildResourceStates(
          this.selectedCommitShowResult.fileStatuses,
          {
            changeId,
            toRev: formatChangeIdShort(this.selectedCommitShowResult.change.changeId),
            fileClickAction,
            conflictedFiles: this.selectedCommitShowResult.conflictedFiles,
          },
        );
      }
    } else {
      this.selectedCommitResourceGroup?.dispose();
      this.selectedCommitResourceGroup = undefined;
      this.selectedCommitChangeId = undefined;
    }

    if (this.diffSelection && this.diffFileStatuses) {
      const { from, to, fromIsWorkingCopy, toIsWorkingCopy } = this.diffSelection;
      // The resource group id encodes the current mode ("diff" vs "interdiff") so the
      // per-group inline quick actions (View Interdiff / View Regular Diff) and resource-state
      // context menus can target the right section. Recreate the group when the mode changes.
      if (this.diffResourceGroup && this.diffResourceGroup.id !== this.diffMode) {
        this.diffResourceGroup.dispose();
        this.diffResourceGroup = undefined;
      }
      if (!this.diffResourceGroup) {
        this.diffResourceGroup = this.sourceControl.createResourceGroup(this.diffMode, "");
      }
      const fromShort = fromIsWorkingCopy ? "Working Copy" : formatChangeIdShort(from);
      const toShort = toIsWorkingCopy ? "Working Copy" : formatChangeIdShort(to);
      this.diffResourceGroup.label =
        this.diffMode === "interdiff" ? `Interdiff ${fromShort} → ${toShort}` : `Diff ${fromShort} → ${toShort}`;
      this.diffResourceGroup.resourceStates = buildComparisonDiffResourceStates(this.diffFileStatuses, {
        from,
        to,
        mode: this.diffMode,
        fromIsWorkingCopy,
        toIsWorkingCopy,
      });
    } else {
      this.diffResourceGroup?.dispose();
      this.diffResourceGroup = undefined;
    }

    const combinedFileStatusesByChange = new Map(this.fileStatusesByChange);
    const combinedConflictedFilesByChange = new Map(this.conflictedFilesByChange);
    if (this.selectedCommitShowResult && this.selectedCommitChangeId) {
      combinedFileStatusesByChange.set(
        this.selectedCommitShowResult.change.changeId.changeId,
        this.selectedCommitShowResult.fileStatuses,
      );
      combinedConflictedFilesByChange.set(
        this.selectedCommitShowResult.change.changeId.changeId,
        this.selectedCommitShowResult.conflictedFiles,
      );
    }
    if (this.diffSelection && this.diffFileStatuses) {
      combinedFileStatusesByChange.set(
        this.diffMode === "interdiff"
          ? interdiffKey(this.diffSelection.from, this.diffSelection.to)
          : diffKey(this.diffSelection.from, this.diffSelection.to),
        this.diffFileStatuses,
      );
    }
    this.decorationProvider.onRefresh(
      this.repositoryRoot,
      combinedFileStatusesByChange,
      this.trackedFiles,
      combinedConflictedFilesByChange,
      this.status.untrackedFiles,
    );
  }

  async setSelectedCommit(changeId: FullChangeId | undefined) {
    if (
      !changeId ||
      (this.status &&
        (this.status.workingCopy.changeId.changeId === changeId ||
          this.status.parentChanges.some((p) => p.changeId.changeId === changeId)))
    ) {
      this.selectedCommitShowResult = undefined;
    } else {
      this.selectedCommitShowResult = await this.repository.show(changeId);
    }
    this.render();
  }

  /**
   * Called when the graph selection changes. Selecting two changes shows a from/to diff
   * by default and resets any prior interdiff toggle.
   */
  async setDiffSelection(
    from?: ChangeId,
    to?: ChangeId,
    options?: {
      fromIsWorkingCopy?: boolean;
      toIsWorkingCopy?: boolean;
    },
  ) {
    this.diffMode = "diff";
    if (from && to) {
      this.diffSelection = {
        from,
        to,
        fromIsWorkingCopy: options?.fromIsWorkingCopy ?? false,
        toIsWorkingCopy: options?.toIsWorkingCopy ?? false,
      };
      this.diffFileStatuses = await this.repository.comparisonSummary("diff", from.changeId, to.changeId);
    } else {
      this.diffSelection = undefined;
      this.diffFileStatuses = undefined;
    }
    this.render();
  }

  /**
   * Switches the two-selection section between a regular from/to diff and an interdiff. The
   * chosen mode persists across refreshes, commits, etc. until the graph selection changes
   * (which resets it via {@link setDiffSelection}).
   */
  async setDiffMode(mode: "diff" | "interdiff") {
    if (!this.diffSelection) {
      return;
    }
    this.diffMode = mode;
    const { from, to } = this.diffSelection;
    this.diffFileStatuses = await this.repository.comparisonSummary(mode, from.changeId, to.changeId);
    this.render();
  }

  dispose() {
    this.cancellationTokenSource.cancel();
    this.cancellationTokenSource.dispose();
    if (this.watcherDebounceTimer) {
      clearTimeout(this.watcherDebounceTimer);
      this.watcherDebounceTimer = undefined;
    }
    for (const subscription of this.watcherSubscriptions) {
      subscription.dispose();
    }
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    for (const group of this.parentResourceGroups) {
      group.dispose();
    }
    this.selectedCommitResourceGroup?.dispose();
    this.diffResourceGroup?.dispose();
  }
}

type WorkspaceFileStatus = Omit<FileStatus, "path"> & { path: WorkspacePath };

function buildResourceStates(
  fileStatuses: FileStatus[],
  options: {
    changeId?: FullChangeId | "@";
    toRev: string;
    fileClickAction: "diff" | "at-revision" | "working-copy";
    conflictedFiles: Set<NormalizedPath> | undefined;
    workingCopyConflictedFiles?: Set<NormalizedPath> | undefined;
  },
): vscode.SourceControlResourceState[] {
  const { changeId, toRev, fileClickAction, conflictedFiles, workingCopyConflictedFiles } = options;
  const diffOriginalRev = changeId ?? "@";

  return fileStatuses.map((fileStatus) => {
    const isConflicted = conflictedFiles?.has(normalizePath(fileStatus.path)) ?? false;
    // A path listed under a parent group can still be conflicted in the working copy, so
    // the working-copy conflict set must be consulted for those groups too.
    const isWorkingCopyConflicted = workingCopyConflictedFiles?.has(normalizePath(fileStatus.path)) ?? false;
    // VS Code derives the path shown after the file name from the resource URI, so URIs must
    // use the workspace folder's path spelling.
    const uriFileStatus: WorkspaceFileStatus = { ...fileStatus, path: toWorkspaceSpelling(fileStatus.path) };
    const workingCopyUri = vscode.Uri.file(uriFileStatus.path);
    const beforeUri =
      uriFileStatus.type === "A"
        ? toJJUri(vscode.Uri.file(uriFileStatus.path), { deleted: true })
        : toJJUri(vscode.Uri.file(uriFileStatus.path), {
            diffOriginalRev,
            ...(uriFileStatus.renamedFrom ? { renamedFrom: uriFileStatus.renamedFrom } : {}),
          });
    const afterUri = changeId ? toJJUri(vscode.Uri.file(uriFileStatus.path), { rev: changeId }) : workingCopyUri;
    // A git submodule (gitlink) entry has no file content to show, so clicking it explains that
    // instead of opening a (blank) diff, and its context value hides the file quick actions
    // (see the `scm/resourceState/context` menu `when` clauses in package.json).
    const isSubmodule = uriFileStatus.isSubmodule === true;
    const statusContextValue = `status-${uriFileStatus.type.toLowerCase()}`;
    return {
      resourceUri: afterUri,
      // Encodes the file status so menu `when` clauses in package.json can target e.g.
      // deleted files, which cannot be opened at the change's own revision.
      contextValue: isSubmodule ? `${statusContextValue} submodule` : statusContextValue,
      decorations: {
        strikeThrough: uriFileStatus.type === "D",
        tooltip: fileTooltip(uriFileStatus),
      },
      command: isSubmodule
        ? { title: "View Submodule Diff", command: "jj.showSubmoduleDiffUnavailable" }
        : getResourceStateCommand(
            uriFileStatus,
            beforeUri,
            afterUri,
            toRev,
            fileClickAction,
            workingCopyUri,
            isConflicted,
            changeId,
            isWorkingCopyConflicted,
          ),
    };
  });
}

function buildUntrackedResourceStates(fileStatuses: FileStatus[]): vscode.SourceControlResourceState[] {
  return fileStatuses.map((fileStatus) => {
    // See buildResourceStates for why the workspace folder's path spelling is used here.
    const fileUri = vscode.Uri.file(toWorkspaceSpelling(fileStatus.path));
    return {
      resourceUri: fileUri,
      decorations: {
        tooltip: "(untracked)",
      },
      command: {
        title: "Open File",
        command: "vscode.open",
        arguments: [fileUri],
      },
    };
  });
}

function buildComparisonDiffResourceStates(
  fileStatuses: FileStatus[],
  options: {
    from: ChangeId;
    to: ChangeId;
    mode: "diff" | "interdiff";
    fromIsWorkingCopy: boolean;
    toIsWorkingCopy: boolean;
  },
): vscode.SourceControlResourceState[] {
  const { from, to, mode, fromIsWorkingCopy, toIsWorkingCopy } = options;
  const fromShort = fromIsWorkingCopy ? formatWorkingCopyTitle() : formatChangeIdShort(from);
  const toShort = toIsWorkingCopy ? formatWorkingCopyTitle() : formatChangeIdShort(to);
  return fileStatuses.map((fileStatus) => {
    // See buildResourceStates for why the workspace folder's path spelling is used here.
    const fileUri = vscode.Uri.file(toWorkspaceSpelling(fileStatus.path));
    // renamedFrom rides along so the file-system provider can key the left side of a rename by
    // its pre-rename path when reading the comparison diff.
    const renameParams = fileStatus.renamedFrom ? { renamedFrom: fileStatus.renamedFrom } : {};
    const makeSideUri = (side: "left" | "right"): vscode.Uri =>
      mode === "interdiff"
        ? toJJUri(fileUri, { interdiffFrom: from, interdiffTo: to, side, ...renameParams })
        : toJJUri(fileUri, { diffFrom: from, diffTo: to, side, ...renameParams });
    const resourceUri = makeSideUri("right");
    const decorations = {
      strikeThrough: fileStatus.type === "D",
      tooltip: fileTooltip(fileStatus),
    };
    // A git submodule (gitlink) entry has no file content to show, so clicking it explains that
    // instead of opening a (blank) diff. As in buildResourceStates, the context value carries the
    // `submodule` token that the `when` clauses of the file quick actions in package.json test.
    const isSubmodule = fileStatus.isSubmodule === true;
    const statusContextValue = `status-${fileStatus.type.toLowerCase()}`;
    if (isSubmodule) {
      return {
        resourceUri,
        contextValue: `${statusContextValue} submodule`,
        decorations,
        command: { title: "Open", command: "jj.showSubmoduleDiffUnavailable" },
      };
    }
    const leftUri = fileStatus.type === "A" ? toJJUri(fileUri, { deleted: true }) : makeSideUri("left");
    const rightUri =
      fileStatus.type === "D"
        ? toJJUri(fileUri, { deleted: true })
        : mode === "diff" && toIsWorkingCopy
          ? fileUri
          : makeSideUri("right");
    return {
      resourceUri,
      contextValue: statusContextValue,
      decorations,
      command: {
        title: "Open",
        command: "vscode.diff",
        arguments: [
          leftUri,
          rightUri,
          formatDiffTitle(fileStatus.renamedFrom, fileStatus.file, fromShort, toShort, mode),
        ],
      },
    };
  });
}

function getResourceStateCommand(
  fileStatus: WorkspaceFileStatus,
  beforeUri: vscode.Uri,
  afterUri: vscode.Uri,
  toRev: string,
  fileClickAction: "diff" | "at-revision" | "working-copy",
  workingCopyUri: vscode.Uri,
  isConflicted: boolean,
  changeId?: FullChangeId | "@",
  isWorkingCopyConflicted = false,
): vscode.Command {
  // Resolving conflicts only makes sense in the working copy, but a file listed under a
  // parent group may still be conflicted in the working copy. For usability, clicking
  // a conflicted file in a parent group opens the merge editor if it's still conflicted
  // in the working copy.
  const fallback = computeFallbackCommand(fileStatus, beforeUri, afterUri, toRev, fileClickAction, workingCopyUri);
  if (changeId === undefined || isWorkingCopyConflicted) {
    return {
      title: isConflicted || isWorkingCopyConflicted ? "Resolve Conflict" : fallback.title,
      command: "jj.openWorkingCopyFile",
      arguments: [workingCopyUri, { command: fallback.command, args: fallback.arguments ?? [] }],
    };
  }
  return fallback;
}

function computeFallbackCommand(
  fileStatus: WorkspaceFileStatus,
  beforeUri: vscode.Uri,
  afterUri: vscode.Uri,
  toRev: string,
  fileClickAction: "diff" | "at-revision" | "working-copy",
  workingCopyUri: vscode.Uri,
): vscode.Command {
  if (fileStatus.type === "D") {
    if (fileClickAction === "diff") {
      return {
        title: "Open",
        command: "vscode.diff",
        arguments: [
          beforeUri,
          toJJUri(vscode.Uri.file(fileStatus.path), { deleted: true }),
          formatDiffTitle(fileStatus.renamedFrom, fileStatus.file, undefined, toRev),
        ],
      };
    }
    return {
      title: "Open",
      command: "vscode.open",
      arguments: [beforeUri, {} satisfies vscode.TextDocumentShowOptions, `${fileStatus.file} (Deleted)`],
    };
  }
  if (fileClickAction === "at-revision") {
    return {
      title: "Open",
      command: "vscode.open",
      arguments: [afterUri, {} satisfies vscode.TextDocumentShowOptions, formatAtRevTitle(fileStatus.file, toRev)],
    };
  }
  if (fileClickAction === "working-copy") {
    return {
      title: "Open",
      command: "vscode.open",
      arguments: [workingCopyUri, {}],
    };
  }
  return {
    title: "Open",
    command: "vscode.diff",
    arguments: [beforeUri, afterUri, formatDiffTitle(fileStatus.renamedFrom, fileStatus.file, undefined, toRev)],
  };
}
