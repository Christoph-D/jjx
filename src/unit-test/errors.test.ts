/* eslint-disable @typescript-eslint/no-floating-promises */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  convertJJErrors,
  DivergentOperationsError,
  StaleWorkingCopyError,
  UnexpectedlyMovedRefsError,
  extractJJWarning,
} from "../errors";

function processError(stderr: string): Error & { stderr: string } {
  const err = new Error(`Command failed with exit code 1.\nstderr: ${stderr}`) as Error & { stderr: string };
  err.stderr = stderr;
  return err;
}

describe("convertJJErrors Test Suite", () => {
  it("converts divergent operations error", () => {
    const err = processError(
      'Error: The "@" expression resolved to more than one operation\n' +
        "Hint: Try specifying one of the operations by ID: c8af35ffdef5, 801df1b86ae7",
    );
    assert.throws(() => convertJJErrors(err), DivergentOperationsError);
  });

  it("converts stale working copy error", () => {
    const err = processError("Error: The working copy is stale");
    assert.throws(() => convertJJErrors(err), StaleWorkingCopyError);
  });

  it("rethrows unknown errors unchanged", () => {
    const err = processError("Error: something unexpected");
    assert.throws(
      () => convertJJErrors(err),
      (thrown: unknown) => thrown === err,
    );
  });
});

function convert(stderr: string): unknown {
  try {
    convertJJErrors(processError(stderr));
  } catch (e) {
    return e;
  }
  return undefined;
}

describe("convertJJErrors: unexpectedly moved remote refs Test Suite", () => {
  const hint = "Try fetching from the remote, then make the bookmark point to where you want it to be, and push again.";
  const heading = "Warning: The following references unexpectedly moved on the remote:";
  const stderr =
    "Changes to push to origin:\n" +
    "  bookmark: bookmark-a [move sideways from aa0000000001 to bb0000000002]\n" +
    `${heading}\n` +
    "  refs/heads/bookmark-a (reason: stale info)\n" +
    `Hint: ${hint}\n` +
    "Error: Failed to push some bookmarks\n";

  it("reports the error, then the hint, then the warning with the moved refs", () => {
    const thrown = convert(stderr);
    assert.ok(thrown instanceof UnexpectedlyMovedRefsError);
    assert.equal(
      thrown.message,
      `Failed to push some bookmarks.\nHint: ${hint}\n${heading} refs/heads/bookmark-a (reason: stale info)`,
    );
    assert.equal(thrown.hint, hint);
    assert.deepEqual(thrown.refs, [{ ref: "refs/heads/bookmark-a", reason: "stale info" }]);
  });

  it("lists every moved ref, with or without a reason", () => {
    const thrown = convert(
      stderr
        .replace("  refs/heads/bookmark-a (reason: stale info)\n", "")
        .replace(`${heading}\n`, `${heading}\n  refs/heads/bookmark-b (reason: stale info)\n  refs/heads/bookmark-a\n`),
    );
    assert.ok(thrown instanceof UnexpectedlyMovedRefsError);
    assert.equal(
      thrown.message,
      `Failed to push some bookmarks.\nHint: ${hint}\n${heading} refs/heads/bookmark-b (reason: stale info), refs/heads/bookmark-a`,
    );
    assert.deepEqual(thrown.refs, [
      { ref: "refs/heads/bookmark-b", reason: "stale info" },
      { ref: "refs/heads/bookmark-a" },
    ]);
  });

  it("omits the hint when jj printed none", () => {
    const thrown = convert(stderr.replace(`Hint: ${hint}\n`, ""));
    assert.ok(thrown instanceof UnexpectedlyMovedRefsError);
    assert.equal(thrown.hint, undefined);
    assert.equal(
      thrown.message,
      `Failed to push some bookmarks.\n${heading} refs/heads/bookmark-a (reason: stale info)`,
    );
  });

  it("rethrows unchanged when there is no error line", () => {
    const err = processError(stderr.replace("Error: Failed to push some bookmarks\n", ""));
    assert.throws(
      () => convertJJErrors(err),
      (thrown: unknown) => thrown === err,
    );
  });

  it("rethrows other push failures unchanged", () => {
    const err = processError(
      "Warning: The remote rejected the following updates:\n" +
        "  refs/heads/bookmark-a (reason: non-fast-forward)\n" +
        "Hint: Try checking if you have permission to push to all the bookmarks.\n" +
        "Error: Failed to push some bookmarks\n",
    );
    assert.throws(
      () => convertJJErrors(err),
      (thrown: unknown) => thrown === err,
    );
  });
});

describe("extractJJWarning Test Suite", () => {
  it("returns undefined for empty stderr", () => {
    assert.equal(extractJJWarning(""), undefined);
    assert.equal(extractJJWarning("   \n  "), undefined);
  });

  it("returns undefined when there is no Warning: line", () => {
    assert.equal(extractJJWarning("Working copy changes:\nM file.txt"), undefined);
    assert.equal(extractJJWarning("some hint text"), undefined);
  });

  it("extracts the full export-failure warning verbatim", () => {
    const stderr =
      "Warning: Failed to export some bookmarks:\n" +
      '  "a\\nb"@git: Failed to set: The ref name or path is not a valid ref name: Reference name contains invalid byte: "\\n"\n' +
      "Warning: Failed to export some tags:\n" +
      '  "a\\ntag"@git: Failed to set: The ref name or path is not a valid ref name: Reference name contains invalid byte: "\\n"\n';
    assert.equal(extractJJWarning(stderr), stderr.trim());
  });

  it("keeps unrelated warning entries (e.g. from earlier bookmarks)", () => {
    const stderr =
      "Warning: Failed to export some bookmarks:\n" +
      '  "old\\nref"@git: Failed to set: The ref name or path is not a valid ref name\n';
    const result = extractJJWarning(stderr);
    assert.ok(result);
    assert.ok(result.includes('"old\\nref"@git'));
  });

  it("drops uninteresting warnings such as config-migration notices", () => {
    assert.equal(
      extractJJWarning("Warning: Your config file has been migrated from a to b. Edit with `jj config edit`"),
      undefined,
    );
    assert.equal(extractJJWarning("Warning: use of deprecated template function `foo`"), undefined);
  });

  it("surfaces export-failure warnings but drops interleaved deprecation notices", () => {
    const exportWarning =
      "Warning: Failed to export some bookmarks:\n" +
      '  "a\\nb"@git: Failed to set: The ref name or path is not a valid ref name';
    const stderr =
      "Warning: Your config file has been migrated from a to b\n" +
      exportWarning +
      "\nWarning: template alias 'foo' is deprecated\n";
    const result = extractJJWarning(stderr);
    assert.ok(result, "expected the export-failure warning to be surfaced");
    assert.equal(result, exportWarning);
    assert.ok(!result.includes("migrated"));
    assert.ok(!result.includes("deprecated"));
  });

  it("keeps both bookmark and tag export warnings when both are present alongside noise", () => {
    const stderr =
      "Warning: deprecated thing\n" +
      "Warning: Failed to export some bookmarks:\n" +
      '  "bm"@git: failed\n' +
      "Warning: Failed to export some tags:\n" +
      '  "tg"@git: failed\n';
    const result = extractJJWarning(stderr);
    assert.ok(result);
    assert.ok(result.includes("Failed to export some bookmarks"));
    assert.ok(result.includes("Failed to export some tags"));
    assert.ok(result.includes('"bm"@git'));
    assert.ok(result.includes('"tg"@git'));
    assert.ok(!result.includes("deprecated thing"));
  });
});
