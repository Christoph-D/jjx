/* eslint-disable @typescript-eslint/no-floating-promises */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeArrowKeySelection,
  computeSelection,
  computeShiftArrowKeySelection,
  elidedRangeSelectionWarning,
  lastSelectedChangeId,
} from "../webview/graph/selection";
import type { ChangeNode, FullChangeId, RegularChangeNode } from "../graph-protocol";

function full(id: string): FullChangeId {
  return id as FullChangeId;
}

function regular(id: string): RegularChangeNode {
  return {
    id: {
      changeId: full(id),
      changeIdPrefix: id.slice(0, 4),
      changeIdSuffix: "",
      changeOffset: null,
    },
    commitId: id,
    label: id,
    description: id,
    tooltip: id,
    currentWorkingCopy: false,
    localBookmarks: [],
    remoteBookmarks: [],
    localTags: [],
    remoteTags: [],
    workingCopies: [],
    branchType: "○",
    authorName: "Test",
    authorEmail: "test@test.com",
    authorTimestamp: "2024-01-01",
    fullDescription: id,
    mine: true,
    conflict: false,
    isEmpty: false,
  };
}

function elided(fakeId: string): ChangeNode {
  return { fakeId, branchType: "~" };
}

function ids(selection: Set<FullChangeId>): string[] {
  return [...selection].sort();
}

describe("computeSelection", () => {
  const plain = { shiftKey: false, toggleKey: false };
  const shift = { shiftKey: true, toggleKey: false };
  const toggle = { shiftKey: false, toggleKey: true };

  it("selects only the clicked change on plain click and sets the anchor", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeSelection(changes, 2, null, new Set([full("a")]), plain);

    assert.equal(outcome.kind, "applied");
    if (outcome.kind === "applied") {
      assert.deepEqual(ids(outcome.selection), ["c"]);
      assert.equal(outcome.anchor, full("c"));
    }
  });

  it("toggles a single change in on ctrl+click", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeSelection(changes, 1, full("a"), new Set([full("a")]), toggle);

    assert.equal(outcome.kind, "applied");
    if (outcome.kind === "applied") {
      assert.deepEqual(ids(outcome.selection), ["a", "b"]);
      assert.equal(outcome.anchor, full("b"));
    }
  });

  it("toggles a single change out on ctrl+click", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeSelection(changes, 1, full("c"), new Set([full("b"), full("c")]), toggle);

    assert.equal(outcome.kind, "applied");
    if (outcome.kind === "applied") {
      assert.deepEqual(ids(outcome.selection), ["c"]);
      assert.equal(outcome.anchor, full("b"));
    }
  });

  it("selects a contiguous range on shift+click", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c"), regular("d")];
    const outcome = computeSelection(changes, 3, full("b"), new Set([full("b")]), shift);

    assert.equal(outcome.kind, "applied");
    if (outcome.kind === "applied") {
      assert.deepEqual([...outcome.selection], [full("b"), full("c"), full("d")]);
      assert.equal(outcome.anchor, full("b"));
    }
  });

  it("selects a contiguous range backwards on shift+click, ordered from the anchor", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c"), regular("d")];
    const outcome = computeSelection(changes, 0, full("c"), new Set([full("c")]), shift);

    assert.equal(outcome.kind, "applied");
    if (outcome.kind === "applied") {
      assert.deepEqual([...outcome.selection], [full("c"), full("b"), full("a")]);
      assert.equal(outcome.anchor, full("c"));
    }
  });

  it("replaces the selection when shift+clicking a new range", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c"), regular("d")];
    const outcome = computeSelection(changes, 3, full("a"), new Set([full("b"), full("c")]), shift);

    assert.equal(outcome.kind, "applied");
    if (outcome.kind === "applied") {
      assert.deepEqual([...outcome.selection], [full("a"), full("b"), full("c"), full("d")]);
    }
  });

  it("warns when the range contains an elided change", () => {
    const changes: ChangeNode[] = [regular("a"), elided("e1"), regular("c"), regular("d")];
    const outcome = computeSelection(changes, 3, full("a"), new Set([full("a")]), shift);

    assert.deepEqual(outcome, { kind: "warning", message: elidedRangeSelectionWarning });
  });

  it("warns when a backwards range contains an elided change", () => {
    const changes: ChangeNode[] = [regular("a"), elided("e1"), regular("c"), regular("d")];
    const outcome = computeSelection(changes, 0, full("d"), new Set([full("d")]), shift);

    assert.deepEqual(outcome, { kind: "warning", message: elidedRangeSelectionWarning });
  });

  it("warns when shift+clicking an elided change directly", () => {
    const changes: ChangeNode[] = [regular("a"), elided("e1"), regular("c")];
    const outcome = computeSelection(changes, 1, full("a"), new Set([full("a")]), shift);

    assert.deepEqual(outcome, { kind: "warning", message: elidedRangeSelectionWarning });
  });

  it("selects only the clicked change on shift+click without an anchor", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeSelection(changes, 1, null, new Set(), shift);

    assert.equal(outcome.kind, "applied");
    if (outcome.kind === "applied") {
      assert.deepEqual(ids(outcome.selection), ["b"]);
      assert.equal(outcome.anchor, full("b"));
    }
  });

  it("selects only the clicked change when the anchor is no longer visible", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeSelection(changes, 1, full("zzz"), new Set(), shift);

    assert.equal(outcome.kind, "applied");
    if (outcome.kind === "applied") {
      assert.deepEqual(ids(outcome.selection), ["b"]);
      assert.equal(outcome.anchor, full("b"));
    }
  });

  it("selects a single change when shift+clicking the anchor itself", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeSelection(changes, 1, full("b"), new Set([full("a"), full("b"), full("c")]), shift);

    assert.equal(outcome.kind, "applied");
    if (outcome.kind === "applied") {
      assert.deepEqual(ids(outcome.selection), ["b"]);
      assert.equal(outcome.anchor, full("b"));
    }
  });
});

describe("computeArrowKeySelection", () => {
  it("moves the selection down one row", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeArrowKeySelection(changes, new Set([full("b")]), 1);

    assert.deepEqual(outcome, { selection: new Set([full("c")]), anchor: full("c") });
  });

  it("moves the selection up one row", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeArrowKeySelection(changes, new Set([full("b")]), -1);

    assert.deepEqual(outcome, { selection: new Set([full("a")]), anchor: full("a") });
  });

  it("skips elided rows when moving down", () => {
    const changes: ChangeNode[] = [regular("a"), elided("e1"), elided("e2"), regular("d")];
    const outcome = computeArrowKeySelection(changes, new Set([full("a")]), 1);

    assert.deepEqual(outcome, { selection: new Set([full("d")]), anchor: full("d") });
  });

  it("skips elided rows when moving up", () => {
    const changes: ChangeNode[] = [regular("a"), elided("e1"), elided("e2"), regular("d")];
    const outcome = computeArrowKeySelection(changes, new Set([full("d")]), -1);

    assert.deepEqual(outcome, { selection: new Set([full("a")]), anchor: full("a") });
  });

  it("selects the top-most change on ArrowDown without a selection", () => {
    const changes: ChangeNode[] = [regular("a"), elided("e1"), regular("c")];
    const outcome = computeArrowKeySelection(changes, new Set(), 1);

    assert.deepEqual(outcome, { selection: new Set([full("a")]), anchor: full("a") });
  });

  it("selects the bottom-most change on ArrowUp without a selection", () => {
    const changes: ChangeNode[] = [regular("a"), elided("e1"), regular("c")];
    const outcome = computeArrowKeySelection(changes, new Set(), -1);

    assert.deepEqual(outcome, { selection: new Set([full("c")]), anchor: full("c") });
  });

  it("uses the last selected change as the reference for a multi-selection", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c"), regular("d")];
    const outcome = computeArrowKeySelection(changes, new Set([full("a"), full("c")]), 1);

    assert.deepEqual(outcome, { selection: new Set([full("d")]), anchor: full("d") });
  });

  it("uses the last selected change still in the graph as the reference", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeArrowKeySelection(changes, new Set([full("b"), full("gone")]), -1);

    assert.deepEqual(outcome, { selection: new Set([full("a")]), anchor: full("a") });
  });

  it("starts from the top when no selected change is in the graph", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b")];
    const outcome = computeArrowKeySelection(changes, new Set([full("gone")]), 1);

    assert.deepEqual(outcome, { selection: new Set([full("a")]), anchor: full("a") });
  });

  it("does nothing on ArrowUp at the top-most change", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeArrowKeySelection(changes, new Set([full("a")]), -1);

    assert.equal(outcome, null);
  });

  it("does nothing on ArrowDown at the bottom-most change", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeArrowKeySelection(changes, new Set([full("c")]), 1);

    assert.equal(outcome, null);
  });

  it("does nothing on ArrowDown at the last change followed by elided rows", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), elided("e1")];
    const outcome = computeArrowKeySelection(changes, new Set([full("b")]), 1);

    assert.equal(outcome, null);
  });

  it("does nothing for a graph without selectable changes", () => {
    const changes: ChangeNode[] = [elided("e1"), elided("e2")];
    const outcome = computeArrowKeySelection(changes, new Set(), 1);

    assert.equal(outcome, null);
  });
});

describe("lastSelectedChangeId", () => {
  it("returns null for an empty selection", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b")];

    assert.equal(lastSelectedChangeId(changes, new Set()), null);
  });

  it("returns the single selected change", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b")];

    assert.equal(lastSelectedChangeId(changes, new Set([full("b")])), full("b"));
  });

  it("returns the most recently added id of a multi-selection", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];

    assert.equal(lastSelectedChangeId(changes, new Set([full("a"), full("c"), full("b")])), full("b"));
  });

  it("skips selected ids that are no longer in the graph", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b")];

    assert.equal(lastSelectedChangeId(changes, new Set([full("a"), full("gone")])), full("a"));
  });

  it("returns null when no selected id is in the graph", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b")];

    assert.equal(lastSelectedChangeId(changes, new Set([full("gone")])), null);
  });

  it("ignores elided rows", () => {
    const changes: ChangeNode[] = [regular("a"), elided("e1")];

    assert.equal(lastSelectedChangeId(changes, new Set([full("e1"), full("a")])), full("a"));
  });
});

describe("computeShiftArrowKeySelection", () => {
  it("extends the selection down one row from a single selection, keeping the anchor", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c"), regular("d")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("b")]), full("b"), 1);

    assert.deepEqual(outcome, { kind: "applied", selection: new Set([full("b"), full("c")]), anchor: full("b") });
  });

  it("keeps extending downward on repeated presses", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c"), regular("d")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("b"), full("c")]), full("b"), 1);

    assert.deepEqual(outcome, {
      kind: "applied",
      selection: new Set([full("b"), full("c"), full("d")]),
      anchor: full("b"),
    });
  });

  it("extends the selection up one row, ordered from the anchor", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("c")]), full("c"), -1);

    assert.deepEqual(outcome, { kind: "applied", selection: new Set([full("b"), full("c")]), anchor: full("c") });
    if (outcome !== null) {
      assert.deepEqual([...outcome.selection], [full("c"), full("b")]);
    }
  });

  it("shrinks a downward-grown range", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c"), regular("d")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("a"), full("b"), full("c")]), full("a"), -1);

    assert.deepEqual(outcome, { kind: "applied", selection: new Set([full("a"), full("b")]), anchor: full("a") });
  });

  it("shrinks back to just the anchor", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("a"), full("b")]), full("a"), -1);

    assert.deepEqual(outcome, { kind: "applied", selection: new Set([full("a")]), anchor: full("a") });
  });

  it("grows past the anchor in the other direction", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    // The range grew upward from the anchor b, so the last selected change is a.
    const shrunk = computeShiftArrowKeySelection(changes, new Set([full("b"), full("a")]), full("b"), 1);
    assert.deepEqual(shrunk, { kind: "applied", selection: new Set([full("b")]), anchor: full("b") });

    const regrown = computeShiftArrowKeySelection(changes, new Set([full("b")]), full("b"), 1);
    assert.deepEqual(regrown, { kind: "applied", selection: new Set([full("b"), full("c")]), anchor: full("b") });
  });

  it("extends a multi-selection by its last selected change", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c"), regular("d")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("a"), full("b"), full("c")]), full("a"), 1);

    assert.deepEqual(outcome, {
      kind: "applied",
      selection: new Set([full("a"), full("b"), full("c"), full("d")]),
      anchor: full("a"),
    });
  });

  it("replaces a non-contiguous selection with the anchor range", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c"), regular("d")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("a"), full("c")]), full("c"), 1);

    assert.deepEqual(outcome, { kind: "applied", selection: new Set([full("c"), full("d")]), anchor: full("c") });
  });

  it("warns instead of extending down over elided rows", () => {
    const changes: ChangeNode[] = [regular("a"), elided("e1"), elided("e2"), regular("d")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("a")]), full("a"), 1);

    assert.deepEqual(outcome, { kind: "warning", message: elidedRangeSelectionWarning });
  });

  it("warns instead of extending up over elided rows", () => {
    const changes: ChangeNode[] = [regular("a"), elided("e1"), elided("e2"), regular("d")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("d")]), full("d"), -1);

    assert.deepEqual(outcome, { kind: "warning", message: elidedRangeSelectionWarning });
  });

  it("warns when extending past a boundary that has elided rows", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), elided("e1")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("b")]), full("a"), 1);

    assert.deepEqual(outcome, { kind: "warning", message: elidedRangeSelectionWarning });
  });

  it("warns when extending up past a boundary that has elided rows", () => {
    const changes: ChangeNode[] = [elided("e1"), regular("a"), regular("b")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("a")]), full("a"), -1);

    assert.deepEqual(outcome, { kind: "warning", message: elidedRangeSelectionWarning });
  });

  it("still extends across a range without elided rows", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c"), regular("d")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("a"), full("b")]), full("a"), 1);

    assert.deepEqual(outcome, {
      kind: "applied",
      selection: new Set([full("a"), full("b"), full("c")]),
      anchor: full("a"),
    });
  });

  it("seeds the anchor at the last selected change when there is none", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("b")]), null, 1);

    assert.deepEqual(outcome, { kind: "applied", selection: new Set([full("b"), full("c")]), anchor: full("b") });
  });

  it("selects the top-most change on Shift+ArrowDown without a selection", () => {
    const changes: ChangeNode[] = [regular("a"), elided("e1"), regular("c")];
    const outcome = computeShiftArrowKeySelection(changes, new Set(), null, 1);

    assert.deepEqual(outcome, { kind: "applied", selection: new Set([full("a")]), anchor: full("a") });
  });

  it("selects the bottom-most change on Shift+ArrowUp without a selection", () => {
    const changes: ChangeNode[] = [regular("a"), elided("e1"), regular("c")];
    const outcome = computeShiftArrowKeySelection(changes, new Set(), null, -1);

    assert.deepEqual(outcome, { kind: "applied", selection: new Set([full("c")]), anchor: full("c") });
  });

  it("extends from the anchor when the selection is no longer in the graph", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("gone")]), full("b"), 1);

    assert.deepEqual(outcome, { kind: "applied", selection: new Set([full("b"), full("c")]), anchor: full("b") });
  });

  it("seeds the anchor at the last selected change still in the graph", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("b"), full("gone")]), null, -1);

    assert.deepEqual(outcome, { kind: "applied", selection: new Set([full("a"), full("b")]), anchor: full("b") });
  });

  it("does nothing on Shift+ArrowUp at the top-most change", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("a")]), full("a"), -1);

    assert.equal(outcome, null);
  });

  it("does nothing on Shift+ArrowDown at the bottom-most change", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), regular("c")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("b"), full("c")]), full("a"), 1);

    assert.equal(outcome, null);
  });

  it("warns on Shift+ArrowDown at the last change followed by elided rows", () => {
    const changes: ChangeNode[] = [regular("a"), regular("b"), elided("e1")];
    const outcome = computeShiftArrowKeySelection(changes, new Set([full("b")]), full("a"), 1);

    assert.deepEqual(outcome, { kind: "warning", message: elidedRangeSelectionWarning });
  });

  it("does nothing for a graph without selectable changes", () => {
    const changes: ChangeNode[] = [elided("e1"), elided("e2")];
    const outcome = computeShiftArrowKeySelection(changes, new Set(), null, 1);

    assert.equal(outcome, null);
  });
});
