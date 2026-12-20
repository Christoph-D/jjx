import { changeIdFromLogEntry, maxChangeIdPrefixLength } from "./utils";
import type { ChangeId, DiffFileEntry, FileStatusType } from "./types";

/**
 * How a commit changed the file a log was restricted to. Paths are repo-relative with forward
 * slashes.
 */
export interface PathFileChange {
  type: FileStatusType;
  /** The pre-rename (or copy source) path, when the file was renamed or copied into place. */
  renamedFrom?: string;
  /** The rename (or copy) destination, when the file was renamed or copied away. */
  renamedTo?: string;
  /** The file no longer exists after the commit: it was deleted or renamed away. */
  removed: boolean;
}

/** One commit as listed for the Timeline view by `JJRepository.logPaths`. */
export interface PathLogEntry {
  changeId: ChangeId;
  commitId: string;
  description: string;
  author: { name: string; email: string; timestamp: string };
  /** Author timestamp as an ISO 8601 string in UTC. */
  authoredDate: string;
  currentWorkingCopy: boolean;
  immutable: boolean;
  conflict: boolean;
  /** Whether the commit is a merge, i.e. has more than one parent. */
  merge: boolean;
  /** Whether the change was authored by the configured user. */
  mine: boolean;
  bookmarks: string[];
  tags: string[];
  /** How the commit changed the logged file; only set when logging a single file. */
  fileChange?: PathFileChange;
}

interface PathLogJsonEntry {
  change_id: string;
  change_id_shortest: string;
  change_offset: string;
  divergent: boolean;
  commit_id: string;
  description: string;
  author: { name: string; email: string; timestamp: string };
  authored_date: string;
  current_working_copy: boolean;
  immutable: boolean;
  conflict: boolean;
  merge: boolean;
  mine: boolean;
  local_bookmarks: string[];
  local_tags: string[];
  diff_files?: DiffFileEntry[];
}

/**
 * Maps the diff entry a commit holds for `filePath` to a {@link PathFileChange}. The entry's
 * target is the logged path, unless the file was renamed or copied away and is the source.
 */
function toFileChange(entry: DiffFileEntry, filePath: string): PathFileChange {
  if (entry.target_path === filePath) {
    return {
      type: entry.status_char as FileStatusType,
      ...(entry.status_char === "R" || entry.status_char === "C" ? { renamedFrom: entry.source_path } : {}),
      removed: entry.status_char === "D",
    };
  }
  if (entry.status_char === "R") {
    return { type: "R", renamedTo: entry.target_path, removed: true };
  }
  // A copy leaves the source file untouched.
  return { type: "C", renamedTo: entry.target_path, removed: false };
}

/**
 * The commit's diff entry that describes how `filePath` looks after the commit: the one whose target
 * is the file, e.g. when another file was renamed or copied into its place. Falls back to the first
 * entry, which is the file's source-side entry when it was only renamed or copied away.
 */
function diffEntryForFile(diffFiles: DiffFileEntry[], filePath: string): DiffFileEntry {
  return diffFiles.find((diffFile) => diffFile.target_path === filePath) ?? diffFiles[0];
}

/**
 * Parses the JSON lines printed by `jj log -T PATH_LOG_TEMPLATE` (or `buildFileLogTemplate`) into
 * {@link PathLogEntry}s, in the printed order. `filePath` is the repo-relative file the log was
 * restricted to, if any; its diff entry is turned into {@link PathLogEntry.fileChange}.
 */
export function parsePathLog(output: string, filePath?: string): PathLogEntry[] {
  if (!output.trim()) {
    return [];
  }

  const entries = output
    .trim()
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as PathLogJsonEntry);

  const maxPrefixLength = maxChangeIdPrefixLength(entries.map((entry) => entry.change_id_shortest));

  return entries.map((entry) => ({
    changeId: changeIdFromLogEntry(entry, maxPrefixLength),
    commitId: entry.commit_id,
    description: entry.description,
    author: entry.author,
    authoredDate: entry.authored_date,
    currentWorkingCopy: entry.current_working_copy,
    immutable: entry.immutable,
    conflict: entry.conflict,
    merge: entry.merge,
    mine: entry.mine,
    bookmarks: entry.local_bookmarks,
    tags: entry.local_tags,
    ...(filePath !== undefined && entry.diff_files?.length
      ? { fileChange: toFileChange(diffEntryForFile(entry.diff_files, filePath), filePath) }
      : {}),
  }));
}
