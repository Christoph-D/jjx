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

export interface RejectedRef {
  ref: string;
  reason?: string;
}

/** A warning `jj git push` printed about references it could not update, with the hint that followed it. */
export interface RejectedRefs {
  warning: string;
  hint: string | undefined;
  refs: RejectedRef[];
}

/**
 * A `jj git push` failed because some references could not be updated on the remote, either because they moved
 * since the last fetch or because the remote refused the update. The message lists the error, then each warning's
 * hint followed by the warning and its references, one block per line.
 */
export class PushRejectedError extends Error {
  readonly rejected: RejectedRefs[];

  constructor(error: string, rejected: RejectedRefs[]) {
    super(
      [
        `${error.replace(/[.!?]+$/, "")}.`,
        ...rejected.flatMap(({ warning, hint, refs }) => {
          const list = refs.map(({ ref, reason }) => `${ref}${reason === undefined ? "" : ` (reason: ${reason})`}`);
          return [
            hint === undefined ? undefined : `Hint: ${hint}`,
            [warning, list.join(", ")].filter(Boolean).join(" "),
          ];
        }),
      ]
        .filter(Boolean)
        .join("\n"),
    );
    this.name = "PushRejectedError";
    this.rejected = rejected;
  }
}

const REJECTED_REFS_HEADINGS = [
  "Warning: The following references unexpectedly moved on the remote",
  "Warning: The remote rejected the following updates",
];
const REJECTED_REF_LINE_RE = /^\s+(\S+)(?:\s*\(reason:\s*(.*?)\s*\))?\s*$/;

/**
 * Detects the warnings `jj git push` prints for references it refused or failed to update on the remote. Returns
 * undefined unless stderr contains at least one of them and an error line.
 */
function parsePushRejection(stderr: string): { error: string; rejected: RejectedRefs[] } | undefined {
  const lines = stderr.split("\n");
  const rejected: RejectedRefs[] = [];
  let index = 0;
  while (index < lines.length) {
    if (!REJECTED_REFS_HEADINGS.some((heading) => lines[index].startsWith(heading))) {
      index++;
      continue;
    }
    const refs: RejectedRef[] = [];
    let end = index + 1;
    for (; end < lines.length; end++) {
      const match = lines[end].match(REJECTED_REF_LINE_RE);
      if (!match) {
        break;
      }
      refs.push(match[2] === undefined ? { ref: match[1] } : { ref: match[1], reason: match[2] });
    }
    const hint = lines[end]?.match(/^Hint: (.*?)\s*$/)?.[1];
    rejected.push({ warning: lines[index].trimEnd(), hint, refs });
    index = hint === undefined ? end : end + 1;
  }
  const error = lines
    .find((line) => line.startsWith("Error: "))
    ?.slice("Error: ".length)
    .trimEnd();
  return rejected.length > 0 && error !== undefined ? { error, rejected } : undefined;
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
    const rejection = parsePushRejection(text);
    if (rejection) {
      throw new PushRejectedError(rejection.error, rejection.rejected);
    }
  }
  throw e;
}
