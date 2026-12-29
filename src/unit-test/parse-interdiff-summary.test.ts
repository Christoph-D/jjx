/* eslint-disable @typescript-eslint/no-floating-promises */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { flagSubmoduleFileStatuses, parseInterdiffSummary, parseSubmodulePaths } from "../parse-interdiff-summary";
import { normalizePath } from "../utils";
import type { RealPath } from "../types";

const repoRoot = (process.platform === "win32" ? "C:\\repo" : "/repo") as RealPath;

describe("parseInterdiffSummary Test Suite", () => {
  it("parses Added/Modified/Deleted lines", () => {
    const output = ["A src/new.ts", "M README.md", "D old.txt"].join("\n");
    const fileStatuses = parseInterdiffSummary(output, repoRoot);

    assert.equal(fileStatuses.length, 3);
    assert.deepEqual(
      fileStatuses.map((f) => f.type),
      ["A", "M", "D"],
    );
    assert.equal(fileStatuses[0].file, "new.ts");
    assert.equal(path.relative(repoRoot, fileStatuses[0].path), path.normalize("src/new.ts"));
  });

  it("parses rename and copy lines with renamedFrom", () => {
    const output = ["R {old/name.ts => new/name.ts}", "C {src/a.ts => src/b.ts}"].join("\n");
    const fileStatuses = parseInterdiffSummary(output, repoRoot);

    assert.equal(fileStatuses.length, 2);
    assert.equal(fileStatuses[0].type, "R");
    assert.ok(fileStatuses[0].renamedFrom !== undefined && path.isAbsolute(fileStatuses[0].renamedFrom));
    assert.equal(fileStatuses[0].renamedFrom, path.join(repoRoot, "old/name.ts"));
    assert.equal(fileStatuses[1].type, "C");
    assert.equal(fileStatuses[1].file, "b.ts");
  });

  it("preserves literal backslashes in file names on macOS/Linux", () => {
    const output = "M literal\\backslash.txt";
    const fileStatuses = parseInterdiffSummary(output, repoRoot);

    assert.equal(fileStatuses.length, 1);
    assert.equal(fileStatuses[0].file, process.platform === "win32" ? "backslash.txt" : "literal\\backslash.txt");
  });

  it("ignores blank lines and trims whitespace", () => {
    const output = "\n  M a.txt  \n\n";
    const fileStatuses = parseInterdiffSummary(output, repoRoot);

    assert.equal(fileStatuses.length, 1);
    assert.equal(fileStatuses[0].type, "M");
    assert.equal(fileStatuses[0].file, "a.txt");
  });

  it("returns empty for empty output", () => {
    assert.deepEqual(parseInterdiffSummary("", repoRoot), []);
    assert.deepEqual(parseInterdiffSummary("   \n  \n", repoRoot), []);
  });
});

describe("parseSubmodulePaths Test Suite", () => {
  it("returns the git-submodule paths of `jj file list` output as normalized absolute paths", () => {
    const output = [".gitmodules file", "README.md file", "child git-submodule", "link symlink", ""].join("\n");
    const paths = parseSubmodulePaths(output, repoRoot);

    assert.equal(paths.size, 1);
    assert.ok(paths.has(normalizePath(path.join(repoRoot, "child") as RealPath)));
  });

  it("splits path and type at the last space, so paths may contain spaces", () => {
    const output = ["with space.txt file", "sub module git-submodule"].join("\n");
    const paths = parseSubmodulePaths(output, repoRoot);

    assert.equal(paths.size, 1);
    assert.ok(paths.has(normalizePath(path.join(repoRoot, "sub module") as RealPath)));
  });

  it("ignores blank lines and lines without a separator", () => {
    assert.equal(parseSubmodulePaths("", repoRoot).size, 0);
    assert.equal(parseSubmodulePaths("\n\n", repoRoot).size, 0);
    assert.equal(parseSubmodulePaths("git-submodule", repoRoot).size, 0);
  });
});

describe("flagSubmoduleFileStatuses Test Suite", () => {
  const submodulePaths = parseSubmodulePaths(
    [".gitmodules file", "child git-submodule", "old git-submodule"].join("\n"),
    repoRoot,
  );

  it("flags the summary entries whose path is a git submodule", () => {
    const fileStatuses = parseInterdiffSummary(["M README.md", "M child", "D child"].join("\n"), repoRoot);
    const flagged = flagSubmoduleFileStatuses(fileStatuses, submodulePaths);

    assert.equal(flagged.length, 3);
    assert.deepEqual(
      flagged.map((f) => f.isSubmodule === true),
      [false, true, true],
    );
    assert.equal(flagged[0].isSubmodule, undefined);
    assert.equal(flagged[1].type, "M");
    assert.equal(path.relative(repoRoot, flagged[1].path), path.normalize("child"));
    assert.equal(flagged[2].type, "D");
  });

  it("flags renamed and copied entries by their pre-rename path", () => {
    const fileStatuses = parseInterdiffSummary(["R {old => new}", "R {src/a.ts => src/b.ts}"].join("\n"), repoRoot);
    const flagged = flagSubmoduleFileStatuses(fileStatuses, submodulePaths);

    assert.equal(flagged[0].isSubmodule, true);
    assert.equal(path.relative(repoRoot, flagged[0].path), path.normalize("new"));
    assert.equal(path.relative(repoRoot, flagged[0].renamedFrom!), path.normalize("old"));
    assert.equal(flagged[1].isSubmodule, undefined);
  });

  it("leaves regular entries untouched when no path matches", () => {
    const fileStatuses = parseInterdiffSummary(["A src/new.ts", "M README.md"].join("\n"), repoRoot);
    const flagged = flagSubmoduleFileStatuses(fileStatuses, new Set());
    assert.deepEqual(flagged, fileStatuses);
    assert.deepEqual(
      flagged.map((f) => f.isSubmodule),
      [undefined, undefined],
    );
  });
});
