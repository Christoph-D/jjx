const ANCHOR_OFFSET = 2;
const VIEWPORT_MARGIN = 10;
const COLUMN_GAP = 8;
const COLUMN_RULE = "1px solid var(--vscode-menu-separatorBackground)";
const COLUMN_LAYOUT_PROPERTIES = [
  "boxSizing",
  "columnCount",
  "columnFill",
  "columnGap",
  "columnRule",
  "maxHeight",
  "maxWidth",
  "overflowY",
  "width",
] as const;

// The menu element is position: fixed, so clientX/clientY (viewport coordinates) map
// directly onto style.left/style.top: the anchor stays at the click point regardless of
// scroll position or where in the DOM the menu is rendered.
export function positionMenu(menu: HTMLElement, clientX: number, clientY: number): void {
  fitMenuToViewport(menu);

  const menuRect = menu.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  let left = clientX + ANCHOR_OFFSET;
  let top = clientY + ANCHOR_OFFSET;

  if (left + menuRect.width > viewportWidth - VIEWPORT_MARGIN) {
    left = clientX - ANCHOR_OFFSET - menuRect.width;
  }

  if (top + menuRect.height > viewportHeight - VIEWPORT_MARGIN) {
    top = clientY - ANCHOR_OFFSET - menuRect.height;
  }

  if (left < VIEWPORT_MARGIN) {
    left = VIEWPORT_MARGIN;
  }

  if (top < VIEWPORT_MARGIN) {
    top = VIEWPORT_MARGIN;
  }

  menu.style.left = left + "px";
  menu.style.top = top + "px";
}

// Worst-case fallback for views shorter than the menu itself (e.g. the graph view squeezed
// down to a handful of rows): flow the entries into as many side-by-side columns as needed for
// all of them to stay reachable, at the cost of width. The regular flip/clamp logic above then
// shifts the widened menu left and up. Menus that fit vertically keep their single-column layout.
function fitMenuToViewport(menu: HTMLElement): void {
  clearColumnLayout(menu);

  const availableHeight = window.innerHeight - 2 * VIEWPORT_MARGIN;
  const availableWidth = window.innerWidth - 2 * VIEWPORT_MARGIN;
  if (availableWidth <= 0) {
    return;
  }

  menu.style.boxSizing = "border-box";
  menu.style.maxWidth = availableWidth + "px";
  const { width, height } = menu.getBoundingClientRect();
  if (availableHeight <= 0 || height <= availableHeight) {
    return;
  }

  menu.style.columnFill = "auto";
  menu.style.columnGap = COLUMN_GAP + "px";
  menu.style.columnRule = COLUMN_RULE;
  menu.style.maxHeight = availableHeight + "px";

  // Entries that do not fit flow into further columns outside the menu's box (without
  // background and border), so the column count can only be found by laying it out.
  for (let columns = Math.ceil(height / availableHeight); columns <= menu.children.length; columns++) {
    const menuWidth = columns * width + (columns - 1) * COLUMN_GAP;
    if (menuWidth > availableWidth) {
      break;
    }
    menu.style.columnCount = String(columns);
    menu.style.width = menuWidth + "px";
    if (menu.scrollWidth <= menu.clientWidth) {
      return;
    }
  }

  clearColumnLayout(menu);
  menu.style.boxSizing = "border-box";
  menu.style.maxHeight = availableHeight + "px";
  menu.style.maxWidth = availableWidth + "px";
  menu.style.overflowY = "auto";
}

function clearColumnLayout(menu: HTMLElement): void {
  for (const property of COLUMN_LAYOUT_PROPERTIES) {
    menu.style[property] = "";
  }
}
