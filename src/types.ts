export type FileStatusType = "A" | "M" | "D" | "R" | "C" | "X" | "?";

export type FullChangeId = string & { readonly __brand: "FullChangeId" };

/**
 * An absolute path in its resolved (realpath) spelling, as reported by jj (repository roots,
 * file statuses) and by `fs.realpathSync`.
 */
export type RealPath = string & { readonly __brand: "RealPath" };

/**
 * An absolute path in the spelling VS Code uses for the workspace folder, as needed for SCM
 * resource URIs and display.
 */
export type WorkspacePath = string & { readonly __brand: "WorkspacePath" };

/**
 * An absolute path in its resolved (realpath) spelling after case normalization
 * (`normalizePath`), as used for path-keyed comparisons on case-insensitive platforms.
 */
export type NormalizedPath = string & { readonly __brand: "NormalizedPath" };

export interface ChangeId {
  // Internal only: A full-length change ID.
  // This ID is meant to be used in jj commands
  // and to identify a change across different parts of the extension.
  // It is not meant to be human-readable; it's too long.
  // The format is <changeid>/<offset> or <changeid> without
  // an offset, depending on whether jj provides an offset.
  // An offset may be present here even if changeOffset is null.
  changeId: FullChangeId;

  // UI only: The shortest unique change ID. Can be shown to the user.
  changeIdPrefix: string;

  // UI Only: Optional suffix to get multiple change IDs to the
  // same visual length. If used, must be appended to changeIdPrefix.
  changeIdSuffix: string;

  // UI only: If present, the offset must be appended when showing
  // this change ID to the user because the change is divergent.
  changeOffset: string | null;
}

export type FileStatus = {
  type: FileStatusType;
  file: string;
  path: RealPath;
  renamedFrom?: RealPath;
  // True when the file is listed in the change's conflicted files, even if it
  // also has a regular diff entry (e.g. in merges). Synthesized conflict
  // ("X") entries always carry this flag.
  isConflict?: boolean;
  // True for a git submodule (gitlink) entry, which jj lists like a file but cannot show or diff.
  isSubmodule?: boolean;
  linesAdded?: number;
  linesRemoved?: number;
};

export interface Change {
  changeId: ChangeId;
  commitId: string;
  bookmarks?: string[];
  description: string;
  isEmpty: boolean;
  isConflict: boolean;
  divergent?: boolean;
}

export interface ChangeWithDetails extends Change {
  author: {
    name: string;
    email: string;
  };
  authoredDate: string;
}

export interface SignatureWithTimestamp {
  name: string;
  email: string;
  timestamp: string;
}

/**
 * A changed file of a change, reduced to what the Details view shows: the status (and rename
 * source) as in the graph view's changed-files list, plus the file's added/removed line
 * counts. Binary files and git submodules carry no line counts and are flagged instead.
 */
export interface ChangedFileDelta {
  type: FileStatusType;
  path: string;
  renamedFrom?: string;
  conflict: boolean;
  linesAdded?: number;
  linesRemoved?: number;
  binary?: boolean;
  submodule?: boolean;
}

export interface ChangeDetails {
  changeId: ChangeId;
  commitId: string;
  commitIdShort: string;
  currentWorkingCopy: boolean;
  localBookmarks: LogEntryLocalRef[];
  remoteBookmarks: LogEntryRemoteRef[];
  localTags: LogEntryLocalRef[];
  remoteTags: LogEntryRemoteRef[];
  author: SignatureWithTimestamp;
  committer: SignatureWithTimestamp;
  description: string;
  filesChanged: number;
  linesAdded: number;
  linesRemoved: number;
  changedFiles: ChangedFileDelta[];
}

import type { LogEntryLocalRef, LogEntryRemoteRef } from "./graph-protocol";
export type { LogEntryLocalRef, LogEntryRemoteRef };

export interface ParentRef {
  change_id: string;
  divergent: boolean;
  change_offset: string;
}

export interface DiffFileEntry {
  status_char: string;
  source_path: string;
  target_path: string;
  is_conflict: boolean;
  is_submodule?: boolean;
}

export interface DiffStatFileEntry {
  path: string;
  lines_added: number;
  lines_removed: number;
}

export interface LogEntry {
  change_id: string;
  change_id_shortest: string;
  commit_id: string;
  commit_id_short: string;
  immutable: boolean;
  mine: boolean;
  empty: boolean;
  current_working_copy: boolean;
  root: boolean;
  conflict: boolean;
  divergent: boolean;
  hidden: boolean;
  change_offset: string;
  description: string;
  author: {
    name: string;
    email: string;
    timestamp: string;
  };
  committer: {
    name: string;
    email: string;
    timestamp: string;
  };
  parents: ParentRef[];
  local_bookmarks: LogEntryLocalRef[];
  remote_bookmarks: LogEntryRemoteRef[];
  local_tags: LogEntryLocalRef[];
  remote_tags: LogEntryRemoteRef[];
  working_copies: string[];
  diff_files?: DiffFileEntry[];
  diff_stat_files?: DiffStatFileEntry[];
  conflicted_files?: string[];
  fileStatuses?: FileStatus[];
}

export type RepositoryStatus = {
  fileStatuses: FileStatus[];
  untrackedFiles: FileStatus[];
  workingCopy: Change;
  parentChanges: Change[];
  conflictedFiles: Set<NormalizedPath>;
};

export type Show = {
  change: ChangeWithDetails;
  fileStatuses: FileStatus[];
  conflictedFiles: Set<NormalizedPath>;
};

export type Operation = {
  id: string;
  description: string;
  attributes: string;
  start: string;
  user: string;
  snapshot: boolean;
};
