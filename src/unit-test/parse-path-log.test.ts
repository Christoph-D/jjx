/* eslint-disable @typescript-eslint/no-floating-promises */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parsePathLog } from "../parse-path-log";

const baseEntry = {
  change_id: "npvpmnzmlqvmokrtopmmuubmnofmztoor",
  change_id_shortest: "npvp",
  change_offset: "",
  divergent: false,
  commit_id: "4cfaa19f6d0b9e1b8a6cb1d0e7a8e0a9f3b3c1d0",
  description: "first line\n\nbody",
  author: { name: "Test User", email: "test@example.com", timestamp: "2026-12-20 18:10:47" },
  authored_date: "2026-12-20T10:10:47Z",
  current_working_copy: false,
  immutable: false,
  conflict: false,
  merge: false,
  mine: true,
  local_bookmarks: ["main"],
  local_tags: ["v1"],
};

function line(overrides: Partial<typeof baseEntry> & { diff_files?: unknown } = {}): string {
  return JSON.stringify({ ...baseEntry, ...overrides });
}

describe("parsePathLog Test Suite", () => {
  it("returns no entries for empty output", () => {
    assert.deepEqual(parsePathLog(""), []);
    assert.deepEqual(parsePathLog("\n"), []);
  });

  it("parses one entry per JSON line", () => {
    const entries = parsePathLog(
      `${line()}\n${line({ change_id: "uysxolsvpnvzkkouwrqsqrxwxmswlzpm", change_id_shortest: "uysx" })}\n`,
    );
    assert.equal(entries.length, 2);
    assert.equal(entries[0].description, "first line\n\nbody");
    assert.equal(entries[0].author.name, "Test User");
    assert.equal(entries[0].author.timestamp, "2026-12-20 18:10:47");
    assert.equal(entries[0].authoredDate, "2026-12-20T10:10:47Z");
    assert.equal(Date.parse(entries[0].authoredDate), Date.UTC(2026, 11, 20, 10, 10, 47));
    assert.deepEqual(entries[0].bookmarks, ["main"]);
    assert.deepEqual(entries[0].tags, ["v1"]);
    assert.equal(entries[0].mine, true);
    assert.equal(entries[0].merge, false);
    assert.equal(entries[0].currentWorkingCopy, false);
    assert.equal(entries[0].fileChange, undefined);
  });

  it("reports whether the commit is a merge", () => {
    const entries = parsePathLog(line({ merge: true }));
    assert.equal(entries[0].merge, true);
  });

  it("pads change ID prefixes to the longest shortest prefix", () => {
    const entries = parsePathLog(
      `${line()}\n${line({
        change_id: "uysxolsvpnvzkkouwrqsqrxwxmswlzpm",
        change_id_shortest: "uysxol",
      })}\n`,
    );
    assert.equal(entries[0].changeId.changeIdPrefix, "npvp");
    assert.equal(entries[0].changeId.changeIdSuffix, "mn");
    assert.equal(entries[1].changeId.changeIdPrefix, "uysxol");
    assert.equal(entries[1].changeId.changeIdSuffix, "");
    assert.equal(entries[0].changeId.changeOffset, null);
    assert.equal(entries[0].changeId.changeId, "npvpmnzmlqvmokrtopmmuubmnofmztoor");
  });

  it("keeps the offset of divergent changes", () => {
    const entries = parsePathLog(line({ divergent: true, change_offset: "1" }));
    assert.equal(entries[0].changeId.changeOffset, "1");
    assert.equal(entries[0].changeId.changeId, "npvpmnzmlqvmokrtopmmuubmnofmztoor/1");
  });

  it("reports how the logged file changed in the commit", () => {
    const entry = (status_char: string, source_path: string, target_path: string) =>
      line({ diff_files: [{ status_char, source_path, target_path, is_conflict: false }] });

    const [modified, added, deleted, renamedIn, copiedIn] = parsePathLog(
      [
        entry("M", "src/a.ts", "src/a.ts"),
        entry("A", "src/a.ts", "src/a.ts"),
        entry("D", "src/a.ts", "src/a.ts"),
        entry("R", "src/old.ts", "src/a.ts"),
        entry("C", "src/other.ts", "src/a.ts"),
      ].join("\n"),
      "src/a.ts",
    );
    assert.deepEqual(modified.fileChange, { type: "M", removed: false });
    assert.deepEqual(added.fileChange, { type: "A", removed: false });
    assert.deepEqual(deleted.fileChange, { type: "D", removed: true });
    assert.deepEqual(renamedIn.fileChange, { type: "R", renamedFrom: "src/old.ts", removed: false });
    assert.deepEqual(copiedIn.fileChange, { type: "C", renamedFrom: "src/other.ts", removed: false });
  });

  it("treats a rename away from the logged file as a removal, and a copy away as no change", () => {
    const entry = (status_char: string) =>
      line({ diff_files: [{ status_char, source_path: "src/a.ts", target_path: "src/b.ts", is_conflict: false }] });

    const [renamedAway, copiedAway] = parsePathLog([entry("R"), entry("C")].join("\n"), "src/a.ts");
    assert.deepEqual(renamedAway.fileChange, { type: "R", renamedTo: "src/b.ts", removed: true });
    assert.deepEqual(copiedAway.fileChange, { type: "C", renamedTo: "src/b.ts", removed: false });
  });

  it("prefers the target-side entry when the file is both renamed away and copied into place", () => {
    const renamedAway = { status_char: "R", source_path: "src/a.ts", target_path: "src/b.ts", is_conflict: false };
    const copiedIn = { status_char: "C", source_path: "src/other.ts", target_path: "src/a.ts", is_conflict: false };

    // jj's entry order is not defined, so both orders must yield the same result.
    const [renameFirst, copyFirst] = parsePathLog(
      [line({ diff_files: [renamedAway, copiedIn] }), line({ diff_files: [copiedIn, renamedAway] })].join("\n"),
      "src/a.ts",
    );
    assert.deepEqual(renameFirst.fileChange, { type: "C", renamedFrom: "src/other.ts", removed: false });
    assert.deepEqual(copyFirst.fileChange, { type: "C", renamedFrom: "src/other.ts", removed: false });
  });

  it("omits the file change when the commit has no diff entry for the file", () => {
    const entries = parsePathLog(line({ diff_files: [] }), "src/a.ts");
    assert.equal(entries[0].fileChange, undefined);
  });
});
