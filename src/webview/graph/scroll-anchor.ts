import type { GraphScrollMode } from "../../graph-protocol";

export interface ScrollAnchor {
  changeId: string;
  top: number;
}

export type ScrollRestore =
  { mode: "preserve"; y: number; anchors: ScrollAnchor[] } | { mode: "top" } | { mode: "workingCopy" };

function isElidedRow(row: HTMLElement): boolean {
  return row.dataset.changeId?.startsWith("~") ?? false;
}

/**
 * Captures rows whose positions should be preserved across a graph update. The primary anchor is
 * the visible row whose top edge is closest to the viewport top. Choosing by proximity rather
 * than by first intersecting row prevents a barely visible sliver above the intended row (for
 * example from subpixel scrolling) from becoming the anchor when row heights change. The nearest
 * non-elided rows below and above are added as fallbacks in case the primary row disappears;
 * elided rows are skipped because their synthetic change IDs may not survive the update.
 */
function captureScrollAnchors(): ScrollAnchor[] {
  const rows = Array.from(document.querySelectorAll<HTMLElement>("#nodes > [data-change-id]"));
  if (rows.length === 0) {
    return [];
  }
  const viewportHeight = window.innerHeight;
  let topIndex = -1;
  let closestTop = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const rect = rows[i].getBoundingClientRect();
    if (rect.bottom <= 0 || rect.top >= viewportHeight) {
      continue;
    }
    const distance = Math.abs(rect.top);
    if (distance < closestTop) {
      closestTop = distance;
      topIndex = i;
    }
  }
  if (topIndex === -1) {
    topIndex = rows.findIndex((row) => row.getBoundingClientRect().bottom > 0);
  }
  if (topIndex === -1) {
    topIndex = rows.length - 1;
  }
  const candidateIndexes = [topIndex];
  for (let i = topIndex + 1; i < rows.length; i++) {
    if (!isElidedRow(rows[i])) {
      candidateIndexes.push(i);
      break;
    }
  }
  for (let i = topIndex - 1; i >= 0; i--) {
    if (!isElidedRow(rows[i])) {
      candidateIndexes.push(i);
      break;
    }
  }
  const anchors: ScrollAnchor[] = [];
  for (const index of candidateIndexes) {
    const row = rows[index];
    const changeId = row.dataset.changeId;
    if (changeId && !anchors.some((anchor) => anchor.changeId === changeId)) {
      anchors.push({ changeId, top: row.getBoundingClientRect().top });
    }
  }
  return anchors;
}

function restoreScrollAnchor(anchors: readonly ScrollAnchor[]): boolean {
  const rows = Array.from(document.querySelectorAll<HTMLElement>("#nodes > [data-change-id]"));
  for (const anchor of anchors) {
    const row = rows.find((candidate) => candidate.dataset.changeId === anchor.changeId);
    if (!row) {
      continue;
    }
    const delta = row.getBoundingClientRect().top - anchor.top;
    if (delta !== 0) {
      window.scrollBy(0, delta);
    }
    return true;
  }
  return false;
}

function scrollWorkingCopyToTop(): boolean {
  const row = document.querySelector<HTMLElement>("#nodes > [data-working-copy]");
  if (!row) {
    return false;
  }
  const rect = row.getBoundingClientRect();
  if (rect.bottom > 0 && rect.top < window.innerHeight) {
    return true;
  }
  if (rect.top !== 0) {
    window.scrollBy(0, rect.top);
  }
  return true;
}

export function captureScrollRestore(mode: GraphScrollMode): ScrollRestore {
  if (mode === "preserve") {
    return { mode, y: window.scrollY, anchors: captureScrollAnchors() };
  }
  return { mode };
}

export function restoreScroll(restore: ScrollRestore): void {
  if (restore.mode === "workingCopy" && scrollWorkingCopyToTop()) {
    return;
  }
  if (restore.mode === "preserve" && restoreScrollAnchor(restore.anchors)) {
    return;
  }
  window.scrollTo(0, restore.mode === "preserve" ? restore.y : 0);
}
