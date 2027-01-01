import * as vscode from "vscode";
import "./repository";
import { initExtensionDir, migrateShowChangedFilesSetting } from "./config";
import { WorkspaceSourceControlManager } from "./source-control";
import { JJDecorationProvider } from "./decoration-provider";
import { initLogger, logger } from "./logger";
import { createIPCServer } from "./ipc/ipc-server";
import { JJEditor, JJMergeEditor, JJDiffTool, JJSquashTool, JJSplitTool } from "./jj-editor";
import { killAllProcesses } from "./process";
import { createExtensionState } from "./extension-state";
import { registerPreInitCommands, registerInitCommands } from "./commands";
import { registerAnnotations } from "./annotations";
import { createPolling, initInfrastructure } from "./polling";
import { registerColocatedCheck } from "./colocated-check";
import { isComparisonDiffUri, isDeletedDiffUri } from "./uri";
import { registerTimeline } from "./timeline";
import { getActiveTextEditorDiff } from "./vscode-utils";

export async function activate(context: vscode.ExtensionContext) {
  const outputChannel = vscode.window.createOutputChannel("Jujutsu X", {
    log: true,
  });
  initLogger(outputChannel);
  context.subscriptions.push(outputChannel);

  logger.info("Extension activated");

  initExtensionDir(context.extensionUri);

  try {
    await migrateShowChangedFilesSetting();
  } catch (error) {
    logger.warn(
      `Failed to migrate jjx.showChangedFiles setting: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  try {
    const ipcServer = await createIPCServer();
    context.subscriptions.push(ipcServer);
    const distDir = vscode.Uri.joinPath(context.extensionUri, "dist").fsPath;
    const jjEditor = new JJEditor(ipcServer, distDir);
    context.subscriptions.push(jjEditor);
    const jjMergeEditor = new JJMergeEditor(ipcServer, distDir, () => state);
    context.subscriptions.push(jjMergeEditor);
    const jjDiffTool = new JJDiffTool(ipcServer, distDir);
    context.subscriptions.push(jjDiffTool);
    const jjSquashTool = new JJSquashTool(ipcServer, distDir);
    context.subscriptions.push(jjSquashTool);
    const jjSplitTool = new JJSplitTool(ipcServer, distDir);
    context.subscriptions.push(jjSplitTool);
    logger.info("JJEditor IPC server initialized");
  } catch (error) {
    logger.error(`Failed to initialize JJEditor: ${error instanceof Error ? error.message : String(error)}`);
  }

  const decorationProvider = new JJDecorationProvider((decorationProvider) => {
    context.subscriptions.push(vscode.window.registerFileDecorationProvider(decorationProvider));
  });

  const workspaceSCM = new WorkspaceSourceControlManager(decorationProvider);
  await workspaceSCM.refresh();
  context.subscriptions.push(workspaceSCM);

  const state = createExtensionState(context, workspaceSCM);

  registerPreInitCommands(state);
  registerTimeline(state);

  state.onInit(() => {
    registerInitCommands(state);
    registerAnnotations(state);
  });

  initInfrastructure(state);

  const checkRepos = await registerColocatedCheck(state);

  const { throttledPoll, scheduleNextPoll } = createPolling(state, checkRepos);
  state.throttledPoll = throttledPoll;

  const updateInterdiffContext = () => {
    const diffInput = getActiveTextEditorDiff();
    const isComparisonDiff =
      !!diffInput && (isComparisonDiffUri(diffInput.original) || isComparisonDiffUri(diffInput.modified));
    void vscode.commands.executeCommand("setContext", "jj.comparisonDiffActive", isComparisonDiff);

    // The modified side of a deletion diff is an empty "deleted" resource, so
    // toggling to a single editor is not possible. Hide the toggle button.
    const isDeletedDiff = !!diffInput && isDeletedDiffUri(diffInput.modified);
    void vscode.commands.executeCommand("setContext", "jj.diffModifiedDeleted", isDeletedDiff);
  };
  updateInterdiffContext();
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(updateInterdiffContext));

  void scheduleNextPoll();
}

export function deactivate() {
  killAllProcesses();
}
