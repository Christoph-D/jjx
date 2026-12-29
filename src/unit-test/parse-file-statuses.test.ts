/* eslint-disable @typescript-eslint/no-floating-promises */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { parseFileStatuses, parseUntrackedFileStatuses } from "../parse-file-statuses";
import type { DiffFileEntry, RealPath } from "../types";

const repoRoot = (process.platform === "win32" ? "C:\\repo" : "/repo") as RealPath;

function diffFile(partial: Partial<DiffFileEntry> & Pick<DiffFileEntry, "status_char" | "target_path">): DiffFileEntry {
  const entry: DiffFileEntry = {
    status_char: partial.status_char,
    source_path: partial.source_path ?? partial.target_path,
    target_path: partial.target_path,
    is_conflict: partial.is_conflict ?? false,
  };
  if (partial.is_submodule !== undefined) {
    entry.is_submodule = partial.is_submodule;
  }
  return entry;
}

describe("parseFileStatuses Test Suite", () => {
  it("maps Added/Modified/Deleted entries", () => {
    const { fileStatuses } = parseFileStatuses(
      [
        diffFile({ status_char: "A", target_path: "src/new.ts" }),
        diffFile({ status_char: "M", target_path: "README.md" }),
        diffFile({ status_char: "D", target_path: "old.txt" }),
      ],
      undefined,
      repoRoot,
    );

    assert.equal(fileStatuses.length, 3);
    assert.deepEqual(
      fileStatuses.map((f) => f.type),
      ["A", "M", "D"],
    );
    assert.equal(fileStatuses[0].file, "new.ts");
    assert.equal(path.relative(repoRoot, fileStatuses[0].path), path.normalize("src/new.ts"));
  });

  it("maps Renamed entries with renamedFrom", () => {
    const { fileStatuses } = parseFileStatuses(
      [diffFile({ status_char: "R", source_path: "old.ts", target_path: "new.ts" })],
      undefined,
      repoRoot,
    );

    assert.equal(fileStatuses.length, 1);
    const f = fileStatuses[0];
    assert.equal(f.type, "R");
    assert.equal(f.file, "new.ts");
    assert.ok(f.renamedFrom !== undefined && path.isAbsolute(f.renamedFrom));
    assert.equal(f.renamedFrom, path.join(repoRoot, "old.ts"));
  });

  it("maps Copied entries with renamedFrom", () => {
    const { fileStatuses } = parseFileStatuses(
      [diffFile({ status_char: "C", source_path: "orig.ts", target_path: "copy.ts" })],
      undefined,
      repoRoot,
    );

    assert.equal(fileStatuses.length, 1);
    assert.equal(fileStatuses[0].type, "C");
    assert.equal(fileStatuses[0].renamedFrom, path.join(repoRoot, "orig.ts"));
  });

  it("synthesizes an X entry for conflicted paths not present in diff", () => {
    const { fileStatuses, conflictedFiles } = parseFileStatuses(
      [diffFile({ status_char: "M", target_path: "changed.txt" })],
      ["conflict-only.txt"],
      repoRoot,
    );

    assert.equal(fileStatuses.length, 2);
    const synth = fileStatuses.find((f) => f.type === "X");
    assert.ok(synth, "expected synthesized X entry");
    assert.equal(synth.file, "conflict-only.txt");
    assert.equal(synth.isConflict, true);
    assert.equal(conflictedFiles.size, 1);
  });

  it("does not duplicate entries when conflicted path is already in diff", () => {
    const { fileStatuses } = parseFileStatuses(
      [diffFile({ status_char: "M", target_path: "both.txt" })],
      ["both.txt"],
      repoRoot,
    );

    assert.equal(fileStatuses.length, 1);
    assert.equal(fileStatuses[0].type, "M");
    // The conflict flag is carried even though the entry keeps its plain letter.
    assert.equal(fileStatuses[0].isConflict, true);
  });

  it("flags conflicted paths appearing in diff with a plain status letter", () => {
    const { fileStatuses } = parseFileStatuses(
      [
        diffFile({ status_char: "A", target_path: "merge-conflict.txt" }),
        diffFile({ status_char: "M", target_path: "plain.txt" }),
      ],
      ["merge-conflict.txt"],
      repoRoot,
    );

    assert.equal(fileStatuses.length, 2);
    assert.equal(fileStatuses[0].type, "A");
    assert.equal(fileStatuses[0].isConflict, true);
    assert.equal(fileStatuses[1].type, "M");
    assert.equal(fileStatuses[1].isConflict, false);
  });

  it("returns empty results for empty input", () => {
    const { fileStatuses, conflictedFiles } = parseFileStatuses([], undefined, repoRoot);
    assert.equal(fileStatuses.length, 0);
    assert.equal(conflictedFiles.size, 0);
  });

  it("flags git submodule entries", () => {
    const { fileStatuses } = parseFileStatuses(
      [
        diffFile({ status_char: "M", target_path: "child", is_submodule: true }),
        diffFile({ status_char: "D", target_path: "child", is_submodule: true }),
        diffFile({ status_char: "A", target_path: "child", is_submodule: true }),
        diffFile({ status_char: "R", source_path: "old", target_path: "new", is_submodule: true }),
      ],
      undefined,
      repoRoot,
    );

    assert.deepEqual(
      fileStatuses.map((f) => f.type),
      ["M", "D", "A", "R"],
    );
    for (const f of fileStatuses) {
      assert.equal(f.isSubmodule, true);
    }
    assert.equal(fileStatuses[0].file, "child");
    assert.equal(fileStatuses[3].renamedFrom, path.join(repoRoot, "old"));
  });

  it("does not flag regular files, whether is_submodule is false or absent", () => {
    const { fileStatuses } = parseFileStatuses(
      [
        diffFile({ status_char: "M", target_path: "a.txt", is_submodule: false }),
        diffFile({ status_char: "M", target_path: "b.txt" }),
        diffFile({ status_char: "R", source_path: "old.ts", target_path: "c.ts" }),
      ],
      undefined,
      repoRoot,
    );

    assert.equal(fileStatuses.length, 3);
    assert.deepEqual(
      fileStatuses.map((f) => f.isSubmodule),
      [false, false, false],
    );
    // The submodule flag never changes how the path or rename source is derived.
    assert.equal(path.relative(repoRoot, fileStatuses[0].path), path.normalize("a.txt"));
    assert.equal(fileStatuses[2].renamedFrom, path.join(repoRoot, "old.ts"));
  });
});

describe("parseUntrackedFileStatuses Test Suite", () => {
  it("parses the Untracked paths section", () => {
    const output = [
      "Working copy changes:",
      "A tracked.txt",
      "Untracked paths:",
      "? big.bin",
      "? subdir/other.bin",
      "Working copy  (@) : kxurvqky 9e573ae7 (no description set)",
      "Parent commit (@-): zzzzzzzz 00000000 (empty) (no description set)",
    ].join("\n");

    const files = parseUntrackedFileStatuses(output, repoRoot);
    assert.equal(files.length, 2);
    assert.deepEqual(
      files.map((f) => f.type),
      ["?", "?"],
    );
    assert.equal(files[0].file, "big.bin");
    assert.equal(path.relative(repoRoot, files[0].path), path.normalize("big.bin"));
    assert.equal(files[1].file, "other.bin");
    assert.equal(path.relative(repoRoot, files[1].path), path.normalize("subdir/other.bin"));
  });

  it("returns an empty array when there is no Untracked paths section", () => {
    const output = [
      "Working copy changes:",
      "A tracked.txt",
      "Working copy  (@) : kxurvqky 9e573ae7 (no description set)",
    ].join("\n");
    const files = parseUntrackedFileStatuses(output, repoRoot);
    assert.equal(files.length, 0);
  });

  it("ignores the snapshot warning printed to stderr", () => {
    const output = [
      "Warning: Refused to snapshot some files:",
      "  big.bin: 2.1MiB; the maximum size allowed is 1.0MiB",
      "Working copy changes:",
      "Untracked paths:",
      "? big.bin",
      "Working copy  (@) : kxurvqky 9e573ae7 (no description set)",
    ].join("\n");
    const files = parseUntrackedFileStatuses(output, repoRoot);
    assert.equal(files.length, 1);
    assert.equal(files[0].file, "big.bin");
  });
});
