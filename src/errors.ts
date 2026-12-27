import type { ProcessError } from "./process";

export class ImmutableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImmutableError";
  }
}

export class BookmarkBackwardsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookmarkBackwardsError";
  }
}

export class StaleWorkingCopyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StaleWorkingCopyError";
  }
}

export class DivergentOperationsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DivergentOperationsError";
  }
}

export interface UnexpectedlyMovedRef {
  ref: string;
  reason?: string;
}

interface UnexpectedlyMovedRefsFailure {
  error: string;
  warning: string;
  hint: string | undefined;
  refs: UnexpectedlyMovedRef[];
}

/**
 * A `jj git push` failed because references moved on the remote since the last fetch. The message lists the error,
 * jj's hint and the moved references, in that order, one block per line.
 */
export class UnexpectedlyMovedRefsError extends Error {
  readonly hint: string | undefined;
  readonly refs: UnexpectedlyMovedRef[];

  constructor({ error, warning, hint, refs }: UnexpectedlyMovedRefsFailure) {
    const list = refs.map(({ ref, reason }) => `${ref}${reason === undefined ? "" : ` (reason: ${reason})`}`);
    super(
      [
        `${error.replace(/[.!?]+$/, "")}.`,
        hint === undefined ? undefined : `Hint: ${hint}`,
        [warning, list.join(", ")].filter(Boolean).join(" "),
      ]
        .filter(Boolean)
        .join("\n"),
    );
    this.name = "UnexpectedlyMovedRefsError";
    this.hint = hint;
    this.refs = refs;
  }
}

const UNEXPECTEDLY_MOVED_REFS_HEADING = "Warning: The following references unexpectedly moved on the remote";
const MOVED_REF_LINE_RE = /^\s+(\S+)(?:\s*\(reason:\s*(.*?)\s*\))?\s*$/;

/**
 * Detects the "references unexpectedly moved on the remote" failure `jj git push` reports when the remote was
 * updated since the last fetch. Returns undefined unless stderr contains both that warning and an error line.
 */
function parseUnexpectedlyMovedRefs(stderr: string): UnexpectedlyMovedRefsFailure | undefined {
  const lines = stderr.split("\n");
  const headingIndex = lines.findIndex((line) => line.startsWith(UNEXPECTEDLY_MOVED_REFS_HEADING));
  if (headingIndex === -1) {
    return undefined;
  }
  const refs: UnexpectedlyMovedRef[] = [];
  let index = headingIndex + 1;
  for (; index < lines.length; index++) {
    const match = lines[index].match(MOVED_REF_LINE_RE);
    if (!match) {
      break;
    }
    refs.push(match[2] === undefined ? { ref: match[1] } : { ref: match[1], reason: match[2] });
  }
  const hint = lines[index]?.match(/^Hint: (.*?)\s*$/)?.[1];
  const error = lines
    .slice(index)
    .find((line) => line.startsWith("Error: "))
    ?.slice("Error: ".length)
    .trimEnd();
  if (error === undefined) {
    return undefined;
  }
  return { error, warning: lines[headingIndex].trimEnd(), hint, refs };
}

export function parseJJError(error: unknown): Error {
  if (error instanceof Error) {
    const match = error.message.match(/error:\s*([\s\S]+)$/i);
    if (match) {
      return new Error(match[1].trim());
    }
    return error;
  }
  return new Error(String(error));
}

/**
 * Warnings worth surfacing to the user.
 */
const SURFACED_WARNING_PREFIXES = ["Warning: Failed to export some bookmarks", "Warning: Failed to export some tags"];

/**
 * Extracts the bookmark/tag export-failure warnings jj printed on stderr, or undefined if there are
 * none.
 */
export function extractJJWarning(stderr: string): string | undefined {
  const trimmed = stderr.trim();
  if (!trimmed) {
    return undefined;
  }
  const blocks: string[] = [];
  for (const line of trimmed.split("\n")) {
    if (line.startsWith("Warning:")) {
      blocks.push(line);
    } else if (blocks.length > 0) {
      blocks[blocks.length - 1] += "\n" + line;
    }
  }
  const relevant = blocks.filter((block) => SURFACED_WARNING_PREFIXES.some((prefix) => block.startsWith(prefix)));
  return relevant.length > 0 ? relevant.join("\n") : undefined;
}

/**
 * Detects common error messages from jj and converts them to custom error instances to make them easier to selectively
 * handle.
 */
export function convertJJErrors(e: unknown): never {
  if (e instanceof Error) {
    const stderr = (e as ProcessError).stderr;
    const text = typeof stderr === "string" ? stderr : e.message;
    if (text.includes("is immutable")) {
      throw new ImmutableError(e.message);
    }
    if (text.includes("Refusing to move bookmark backwards")) {
      throw new BookmarkBackwardsError(e.message);
    }
    if (text.includes("working copy is stale")) {
      throw new StaleWorkingCopyError(e.message);
    }
    if (text.includes("resolved to more than one operation")) {
      throw new DivergentOperationsError(e.message);
    }
    const movedRefs = parseUnexpectedlyMovedRefs(text);
    if (movedRefs) {
      throw new UnexpectedlyMovedRefsError(movedRefs);
    }
  }
  throw e;
}
