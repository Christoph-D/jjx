import { EventEmitter, TreeDataProvider, TreeItem, Event, TreeView, window, MarkdownString } from "vscode";
import { JJRepository, Operation } from "./repository";
import { getAutoSnapshot } from "./config";
import type { RefreshOptions } from "./graph-webview";
import path from "path";

const OPERATION_LOG_VIEW_ID = "jjOperationLog";

export class OperationLogManager {
  subscriptions: {
    dispose(): unknown;
  }[] = [];
  operationLogTreeView: TreeView<OperationTreeItem>;

  constructor(public operationLogTreeDataProvider: OperationLogTreeDataProvider) {
    this.operationLogTreeView = window.createTreeView<OperationTreeItem>(OPERATION_LOG_VIEW_ID, {
      treeDataProvider: operationLogTreeDataProvider,
    });
    const repoRoot = operationLogTreeDataProvider.getSelectedRepo()?.repositoryRoot;
    this.operationLogTreeView.title = "JJ Operation Log";
    this.operationLogTreeView.description = repoRoot ? path.basename(repoRoot) : undefined;
    this.subscriptions.push(this.operationLogTreeView);
  }

  async setSelectedRepo(repo: JJRepository) {
    await this.operationLogTreeDataProvider.setSelectedRepo(repo);
    this.operationLogTreeView.description = path.basename(repo.repositoryRoot);
  }

  async refresh(options: RefreshOptions = {}) {
    await this.operationLogTreeDataProvider.refresh(options);
  }

  dispose() {
    this.subscriptions.forEach((s) => s.dispose());
  }
}

export class OperationTreeItem extends TreeItem {
  constructor(
    public readonly operation: Operation,
    public readonly repositoryRoot: string,
  ) {
    super(operation.attributes.startsWith("args: ") ? operation.attributes.slice(6) : operation.attributes);
    this.id = operation.id;
    this.description = operation.description;
    this.tooltip = new MarkdownString(`**${operation.start}**  \n${operation.attributes}  \n${operation.description}`);
  }
}

export class OperationLogTreeDataProvider implements TreeDataProvider<unknown> {
  _onDidChangeTreeData: EventEmitter<OperationTreeItem | undefined | null | void> = new EventEmitter();
  onDidChangeTreeData: Event<OperationTreeItem | undefined | null | void> = this._onDidChangeTreeData.event;

  operationTreeItems: OperationTreeItem[] = [];

  constructor(private selectedRepository?: JJRepository) {}

  getTreeItem(element: TreeItem): TreeItem {
    return element;
  }

  getChildren(): OperationTreeItem[] {
    return this.operationTreeItems;
  }

  /**
   * Like the graph view's refresh: without `options.operationId`, resolving the latest operation
   * snapshots the working copy unless `options.ignoreWorkingCopy` is `true`; see
   * {@link RefreshOptions} for the default.
   */
  async refresh(options: RefreshOptions = {}) {
    if (!this.selectedRepository) {
      return;
    }
    const repo = this.selectedRepository;
    const ignoreWorkingCopy = options.ignoreWorkingCopy ?? !getAutoSnapshot(repo.repositoryRoot);
    const operationId = options.operationId ?? (await repo.getLatestOperationId({ ignoreWorkingCopy }));
    const prev = this.operationTreeItems;
    const runOperationLog = () => repo.operationLog(operationId);
    const operations =
      options.showProgress === false
        ? await runOperationLog()
        : await window.withProgress({ location: { viewId: OPERATION_LOG_VIEW_ID } }, runOperationLog);
    this.operationTreeItems = operations.map((op) => new OperationTreeItem(op, repo.repositoryRoot));
    if (
      prev.length !== this.operationTreeItems.length ||
      !prev.every((op, i) => op.id === this.operationTreeItems[i].operation.id)
    ) {
      this._onDidChangeTreeData.fire();
    }
  }

  async setSelectedRepo(repo: JJRepository) {
    const prevRoot = this.selectedRepository?.repositoryRoot;
    this.selectedRepository = repo;
    if (prevRoot !== repo.repositoryRoot) {
      await this.refresh();
    }
  }

  getSelectedRepo() {
    return this.selectedRepository;
  }
}
