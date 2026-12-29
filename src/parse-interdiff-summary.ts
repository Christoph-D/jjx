import path from "path";
import { parseRenamePaths } from "./parse-rename-paths";
import { normalizePath, toForwardSlashes } from "./utils";
import type { FileStatus, FileStatusType, NormalizedPath, RealPath } from "./types";

/**
 * Parses the textual output of `jj interdiff --summary` (or `jj diff --summary`)
 * into structured {@link FileStatus} objects. Each summary line is `<status> <path>`,
 * with renames/copies rendered as `{from => to}` (optionally with prefix/suffix).
 */
export function parseInterdiffSummary(output: string, repositoryRoot: RealPath): FileStatus[] {
  const fileStatuses: FileStatus[] = [];
  for (const lineRaw of output.trim().split("\n")) {
    const line = lineRaw.trim();
    if (!line) {
      continue;
    }
    const type = line.charAt(0) as FileStatusType;
    const rest = toForwardSlashes(line.slice(2).trim());
    if (type === "R" || type === "C") {
      const parseResult = parseRenamePaths(rest);
      if (!parseResult) {
        continue;
      }
      const fullPath = path.join(repositoryRoot, parseResult.toPath) as RealPath;
      fileStatuses.push({
        type,
        file: path.basename(parseResult.toPath),
        path: fullPath,
        renamedFrom: path.join(repositoryRoot, parseResult.fromPath) as RealPath,
      });
    } else {
      const fullPath = path.join(repositoryRoot, rest) as RealPath;
      fileStatuses.push({ type, file: path.basename(rest), path: fullPath });
    }
  }
  return fileStatuses;
}

/**
 * Parses the output of `jj file list -r <rev> -T FILE_TYPE_TEMPLATE` (one `<path> <type>` line per
 * file) into the paths of the git submodules (gitlinks) listed. A path may contain spaces, so its
 * type is what follows the last space.
 */
export function parseSubmodulePaths(fileListOutput: string, repositoryRoot: RealPath): Set<NormalizedPath> {
  const submodulePaths = new Set<NormalizedPath>();
  for (const lineRaw of fileListOutput.split("\n")) {
    const line = lineRaw.trim();
    const separatorIndex = line.lastIndexOf(" ");
    if (separatorIndex === -1 || line.slice(separatorIndex + 1) !== "git-submodule") {
      continue;
    }
    const relativePath = toForwardSlashes(path.normalize(line.slice(0, separatorIndex)));
    submodulePaths.add(normalizePath(path.join(repositoryRoot, relativePath) as RealPath));
  }
  return submodulePaths;
}

/**
 * Flags the entries whose path (or, for renames and copies, pre-rename path) is a git submodule
 * (gitlink). Entries parsed from `--summary` text (see {@link parseInterdiffSummary}) carry no file
 * type, so it has to be looked up separately (see {@link parseSubmodulePaths}).
 */
export function flagSubmoduleFileStatuses(
  fileStatuses: FileStatus[],
  submodulePaths: ReadonlySet<NormalizedPath>,
): FileStatus[] {
  return fileStatuses.map((fileStatus) =>
    submodulePaths.has(normalizePath(fileStatus.path)) ||
    (fileStatus.renamedFrom !== undefined && submodulePaths.has(normalizePath(fileStatus.renamedFrom)))
      ? { ...fileStatus, isSubmodule: true }
      : fileStatus,
  );
}
