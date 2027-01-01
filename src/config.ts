import path from "path";
import * as vscode from "vscode";
import * as os from "os";
import which from "which";
import { TIMEOUTS } from "./constants";
import { toWorkspaceUri } from "./workspace-paths";

export let extensionDir = "";

export function initExtensionDir(extensionUri: vscode.Uri) {
  extensionDir = vscode.Uri.joinPath(extensionUri, extensionUri.fsPath.includes("extensions") ? "dist" : "src").fsPath;
}

export function getConfigArgs(extensionDir: string): string[] {
  const configPath = path.join(extensionDir, "config.toml");
  return ["--config-file", configPath];
}

/**
 * If jjx.commandTimeout is set, returns that value.
 * Otherwise, returns the provided default timeout, or 30 seconds if no default is provided.
 */
export function getCommandTimeout(repositoryRoot: string, defaultTimeout: number | undefined): number {
  if (defaultTimeout === 0) {
    return 0;
  }
  const config = vscode.workspace.getConfiguration("jjx", toWorkspaceUri(repositoryRoot));
  const configuredTimeout = config.get<number | null>("commandTimeout");
  if (configuredTimeout !== null && configuredTimeout !== undefined) {
    return configuredTimeout;
  }
  return defaultTimeout ?? TIMEOUTS.FALLBACK;
}

/**
 * Gets the configured jj executable path from settings.
 * If no path is configured, searches through common installation paths before falling back to "jj".
 */
export async function getJJPath(
  workspaceFolder: string,
): Promise<{ filepath: string; source: "configured" | "path" | "common" }> {
  const config = vscode.workspace.getConfiguration(
    "jjx",
    workspaceFolder !== undefined ? toWorkspaceUri(workspaceFolder) : undefined,
  );
  const configuredPath = config.get<string>("jjPath");

  if (configuredPath) {
    if (await which(configuredPath, { nothrow: true })) {
      return { filepath: configuredPath, source: "configured" };
    } else {
      throw new Error(`Configured jjx.jjPath is not an executable file: ${configuredPath}`);
    }
  }

  const jjInPath = await which("jj", { nothrow: true });
  if (jjInPath) {
    return { filepath: jjInPath, source: "path" };
  }

  // It's particularly important to check common locations on MacOS because of https://github.com/microsoft/vscode/issues/30847#issuecomment-420399383
  const commonPaths = [
    path.join(os.homedir(), ".cargo", "bin", "jj"),
    path.join(os.homedir(), ".cargo", "bin", "jj.exe"),
    path.join(os.homedir(), ".nix-profile", "bin", "jj"),
    path.join(os.homedir(), ".local", "bin", "jj"),
    path.join(os.homedir(), "bin", "jj"),
    "/usr/bin/jj",
    "/home/linuxbrew/.linuxbrew/bin/jj",
    "/usr/local/bin/jj",
    "/opt/homebrew/bin/jj",
    "/opt/local/bin/jj",
  ];

  for (const commonPath of commonPaths) {
    const jjInCommonPath = await which(commonPath, { nothrow: true });
    if (jjInCommonPath) {
      return { filepath: jjInCommonPath, source: "common" };
    }
  }

  throw new Error(`jj CLI not found in PATH nor in common locations.`);
}

export function getLogRevset(): string {
  return `connected(present(@) | ancestors(immutable_heads()..) | trunk())`;
}

export function getElidedVisibleImmutableParents(repositoryRoot: string): number {
  const config = vscode.workspace.getConfiguration("jjx", toWorkspaceUri(repositoryRoot));
  return config.get<number>("elidedVisibleImmutableParents") ?? 1;
}

export function getAutoSnapshot(repositoryRoot: string): boolean {
  const config = vscode.workspace.getConfiguration("jjx", toWorkspaceUri(repositoryRoot));
  return config.get<boolean>("autoSnapshot") ?? true;
}

export type ShowChangedFilesMode = "include-lines" | "filenames-only" | "disabled";

const SHOW_CHANGED_FILES_SETTING = "showChangedFiles";

export function normalizeShowChangedFilesMode(value: unknown): ShowChangedFilesMode {
  if (value === true) {
    return "filenames-only";
  }
  if (value === "include-lines" || value === "filenames-only" || value === "disabled") {
    return value;
  }
  return "disabled";
}

export function getShowChangedFilesMode(repositoryRoot?: string): ShowChangedFilesMode {
  const config = vscode.workspace.getConfiguration(
    "jjx",
    repositoryRoot !== undefined ? toWorkspaceUri(repositoryRoot) : undefined,
  );
  return normalizeShowChangedFilesMode(config.get<unknown>(SHOW_CHANGED_FILES_SETTING));
}

/**
 * Migrates the legacy boolean `jjx.showChangedFiles` values to the string enum. `true` meant
 * showing filenames without line counts, so it maps to `filenames-only`.
 */
export async function migrateShowChangedFilesSetting(): Promise<void> {
  const migrateBooleanValue = async (
    config: vscode.WorkspaceConfiguration,
    value: unknown,
    target: vscode.ConfigurationTarget,
  ) => {
    if (typeof value === "boolean") {
      await config.update(SHOW_CHANGED_FILES_SETTING, normalizeShowChangedFilesMode(value), target);
    }
  };

  const config = vscode.workspace.getConfiguration("jjx");
  const inspected = config.inspect<unknown>(SHOW_CHANGED_FILES_SETTING);
  if (inspected) {
    await migrateBooleanValue(config, inspected.globalValue, vscode.ConfigurationTarget.Global);
    await migrateBooleanValue(config, inspected.workspaceValue, vscode.ConfigurationTarget.Workspace);
  }

  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const folderConfig = vscode.workspace.getConfiguration("jjx", folder.uri);
    const folderInspected = folderConfig.inspect<unknown>(SHOW_CHANGED_FILES_SETTING);
    if (folderInspected) {
      await migrateBooleanValue(
        folderConfig,
        folderInspected.workspaceFolderValue,
        vscode.ConfigurationTarget.WorkspaceFolder,
      );
    }
  }
}
