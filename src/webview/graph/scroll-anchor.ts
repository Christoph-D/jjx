export interface ScrollAnchor {
  changeId: string;
  top: number;
}

function isElidedRow(row: HTMLElement): boolean {
  return row.dataset.changeId?.startsWith("~") ?? false;
}

export function captureScrollAnchors(): ScrollAnchor[] {
  const rows = Array.from(document.querySelectorAll<HTMLElement>("#nodes > [data-change-id]"));
  if (rows.length === 0) {
    return [];
  }
  let topIndex = rows.findIndex((row) => row.getBoundingClientRect().bottom > 0);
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

export function restoreScrollAnchor(anchors: readonly ScrollAnchor[]): boolean {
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

export function scrollWorkingCopyToTop(): boolean {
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
