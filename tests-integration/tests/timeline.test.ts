import { test, expect, mod } from "./base-test";
import type { Locator, Page } from "@playwright/test";

/**
 * Expands the Timeline view in the Explorer and returns its tree. The view follows the active
 * editor.
 */
async function openTimelineView(workbox: Page): Promise<Locator> {
  await openExplorer(workbox);
  const header = workbox.locator(".sidebar").getByRole("button", { name: /^Timeline/ });
  await expect(header).toBeVisible();
  if ((await header.getAttribute("aria-expanded")) === "false") {
    await header.click();
  }
  const timeline = workbox.getByRole("tree", { name: "Timeline" });
  await expect(timeline).toBeVisible();
  return timeline;
}

/** Shows the Explorer, unless it is already showing (clicking its tab again would hide it). */
async function openExplorer(workbox: Page): Promise<void> {
  await workbox.locator(".monaco-workbench").waitFor();
  const explorerTab = workbox.getByRole("tab", { name: /Explorer/i });
  await expect(explorerTab).toBeVisible();
  if ((await explorerTab.getAttribute("aria-expanded")) !== "true") {
    await explorerTab.click();
  }
}

/** Opens the file `fileName` in an editor and returns the Timeline view following it. */
async function openTimeline(workbox: Page, fileName: string): Promise<Locator> {
  const timeline = await openTimelineView(workbox);
  await workbox.keyboard.press(`${mod}+P`);
  const quickOpen = workbox.locator(".quick-input-widget");
  await expect(quickOpen).toBeVisible();
  await workbox.keyboard.type(fileName);
  await expect(quickOpen.locator(".monaco-list-row").first()).toBeVisible();
  await workbox.keyboard.press("Enter");
  return timeline;
}

/** Picks a context menu item. Clicks are swallowed on freshly opened menus, so use the keyboard. */
async function pickMenuItem(workbox: Page, name: string | RegExp): Promise<void> {
  const item = workbox.getByRole("menuitem", { name }).first();
  await expect(item).toBeVisible();
  await item.hover();
  await workbox.keyboard.press("Enter");
}

test("shows the history of a file in the Timeline view", async ({ workbox, testRepo }) => {
  await testRepo.commitFile("test.txt", "A", "commit A");
  await testRepo.commitFile("test.txt", "B", "commit B");
  await testRepo.writeFile("test.txt", "C");

  const timeline = await openTimeline(workbox, "test.txt");
  const rows = timeline.getByRole("treeitem");
  const row = (label: string) => rows.filter({ hasText: label });

  await expect(row("Working Copy")).toBeVisible();
  await expect(row("commit B")).toBeVisible();
  await expect(row("commit A")).toBeVisible();
  // Newest first.
  await expect(rows.first()).toContainText("Working Copy");
  await expect(row("commit B")).toContainText("• Test User");

  // Clicking an entry shows the change's diff of the file. The view reloads when a working-copy
  // snapshot lands, which can swallow a click, so retry.
  const diffEditor = workbox.locator(".editor-instance");
  await expect(async () => {
    await row("commit B").click();
    await expect(diffEditor.locator(".editor.original .view-lines").getByText("A", { exact: true })).toBeVisible({
      timeout: 3000,
    });
  }).toPass();
  await expect(diffEditor.locator(".editor.modified .view-lines").getByText("B", { exact: true })).toBeVisible();
  await workbox.keyboard.press(`${mod}+w`);

  // The context menu offers the file actions.
  await row("commit A").click({ button: "right" });
  await expect(workbox.getByRole("menuitem", { name: "Open File in Working Copy", exact: true })).toBeVisible();
  await expect(workbox.getByRole("menuitem", { name: "View as Diff", exact: true })).toBeVisible();
  await expect(workbox.getByRole("menuitem", { name: "Copy Change ID", exact: true })).toBeVisible();
  await pickMenuItem(workbox, "Open File");
  await expect(workbox.locator(".tab.active")).toHaveText(/test\.txt \(\w+\)/);
  await expect(workbox.locator(".monaco-editor .view-lines").getByText("A", { exact: true })).toBeVisible();

  // The history is also shown for the file opened at a revision (`jj://` editor).
  await expect(row("commit B")).toBeVisible();
});

test("updates the Timeline view when the repository changes", async ({ workbox, testRepo }) => {
  await testRepo.commitFile("test.txt", "A", "commit A");

  const timeline = await openTimeline(workbox, "test.txt");
  await expect(timeline.getByRole("treeitem").filter({ hasText: "commit A" })).toBeVisible();

  await testRepo.commitFile("test.txt", "B", "commit B");

  await expect(timeline.getByRole("treeitem").filter({ hasText: "commit B" })).toBeVisible();
});

test("shows the history of a folder via the Explorer's Open Timeline", async ({ workbox, testRepo }) => {
  await testRepo.commitFile("src/a.txt", "A", "commit A");
  await testRepo.commitFile("src/b.txt", "B", "commit B");
  await testRepo.commitFile("other.txt", "O", "commit other");

  await openExplorer(workbox);
  const explorer = workbox.getByRole("tree", { name: "Files Explorer" });
  await expect(explorer).toBeVisible();
  await explorer.getByRole("treeitem", { name: "src" }).click({ button: "right" });
  await pickMenuItem(workbox, "Open Timeline");

  const timeline = await openTimelineView(workbox);
  const rows = timeline.getByRole("treeitem");
  await expect(rows.filter({ hasText: "commit B" })).toBeVisible();
  await expect(rows.filter({ hasText: "commit A" })).toBeVisible();
  await expect(rows.filter({ hasText: "commit other" })).toHaveCount(0);

  // A folder entry changes several files: it offers the change's details instead of file actions.
  await rows.filter({ hasText: "commit B" }).click({ button: "right" });
  await expect(workbox.getByRole("menuitem", { name: "Show Details of This Change", exact: true })).toBeVisible();
  await expect(workbox.getByRole("menuitem", { name: "Open File", exact: true })).toHaveCount(0);
});

test("shows the repository history in the workspace timeline", async ({ workbox, testRepo }) => {
  await testRepo.commitFile("a.txt", "A", "commit A");
  await testRepo.commitFile("b.txt", "B", "commit B");

  // Without an open editor, the Timeline view shows the workspace timeline.
  const timeline = await openTimelineView(workbox);
  const rows = timeline.getByRole("treeitem");
  await expect(rows.filter({ hasText: "commit B" })).toBeVisible();
  await expect(rows.filter({ hasText: "commit A" })).toBeVisible();
  // The root commit has no history of its own.
  await expect(rows.filter({ hasText: "(no description set)" })).toHaveCount(0);

  // A workspace entry covers the whole change: it offers the change's details, not file actions.
  await rows.filter({ hasText: "commit A" }).click({ button: "right" });
  await expect(workbox.getByRole("menuitem", { name: "Show Details of This Change", exact: true })).toBeVisible();
  await expect(workbox.getByRole("menuitem", { name: "Open File", exact: true })).toHaveCount(0);
});
