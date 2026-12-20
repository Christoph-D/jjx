import { test, expect, mod, newTestRepo, type TestRepo } from "./base-test";
import type { Locator, Page } from "@playwright/test";
import fs from "fs";
import os from "os";
import path from "path";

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

/** The view's header; its description carries "(pinned)" while the view does not follow the active editor. */
const timelineHeader = (workbox: Page): Locator =>
  workbox.locator(".sidebar").getByRole("button", { name: /^Timeline/ });

/** The view's Refresh button, which shows on hover. */
const timelineRefresh = (workbox: Page): Locator =>
  timelineHeader(workbox).locator(".action-label[aria-label='Refresh']");

/** The view's scroll position; rows scrolled out of view may still be rendered, so it is the reliable measure. */
const scrollOffset = (timeline: Locator): Promise<number> =>
  timeline.evaluate((el) => -parseFloat((el.querySelector(".monaco-list-rows") as HTMLElement).style.top ?? "0"));

/** Whether the entry with the text `label` lies within the view's viewport. */
function entryInView(timeline: Locator, label: string): Promise<boolean> {
  return timeline.evaluate((el, label) => {
    const entry = Array.from(el.querySelectorAll<HTMLElement>('[role="treeitem"]')).find((e) =>
      e.textContent?.includes(label),
    );
    if (!entry) {
      return false;
    }
    const viewport = el.getBoundingClientRect();
    const box = entry.getBoundingClientRect();
    return box.top >= viewport.top - 1 && box.bottom <= viewport.bottom + 1;
  }, label);
}

/** Scrolls the view down until the entry with the text `label` is in view. */
async function scrollToEntry(workbox: Page, timeline: Locator, label: string): Promise<void> {
  await timeline.hover();
  for (let i = 0; i < 20 && !(await entryInView(timeline, label)); i++) {
    await workbox.mouse.wheel(0, 40);
    await workbox.waitForTimeout(200);
  }
  expect(await entryInView(timeline, label)).toBe(true);
}

/** Opens a file through Quick Open and waits for its editor to be the active one. */
async function openFile(workbox: Page, fileName: string): Promise<void> {
  await workbox.keyboard.press(`${mod}+P`);
  const quickOpen = workbox.locator(".quick-input-widget");
  await expect(quickOpen).toBeVisible();
  await workbox.keyboard.type(fileName);
  await expect(quickOpen.locator(".monaco-list-row").first()).toContainText(fileName);
  await workbox.keyboard.press("Enter");
  await expect(workbox.locator(".tab.active")).toContainText(fileName);
}

/** Commits the file 20 times, more entries than the view has room for, plus a second file. */
async function createLongHistory(testRepo: TestRepo): Promise<void> {
  for (let i = 1; i <= 20; i++) {
    await testRepo.commitFile("test.txt", `line ${i}\n`, `commit ${i}`);
  }
  await testRepo.commitFile("other.txt", "other\n", "other commit");
}

/**
 * Opens the context menu of a Timeline entry. The view reloads when a working-copy snapshot lands,
 * which can swallow the click, so retry until the menu is up.
 */
async function openContextMenu(workbox: Page, row: Locator): Promise<void> {
  // "Copy Change ID" is offered on every kind of entry.
  const marker = workbox.getByRole("menuitem", { name: "Copy Change ID", exact: true });
  await expect(async () => {
    await workbox.keyboard.press("Escape");
    await row.click({ button: "right" });
    await expect(marker).toBeVisible({ timeout: 2000 });
  }).toPass();
}

test("shows the history of a file in the Timeline view", async ({ workbox, testRepo, electronApp }) => {
  const commitAId = await testRepo.commitFile("test.txt", "A", "commit A");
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

  // Hovering an entry offers opening the file at that revision and showing the details; the diff
  // is what a click does.
  await row("commit B").hover();
  await expect(row("commit B").locator(".action-label[aria-label='Open File']")).toBeVisible();
  await expect(row("commit B").locator(".action-label[aria-label='Show Details of This Change']")).toBeVisible();
  await expect(row("commit B").locator(".action-label[aria-label='View as Diff']")).toHaveCount(0);
  await expect(row("commit B").locator(".action-label[aria-label='Open File in Working Copy']")).toHaveCount(0);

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
  await openContextMenu(workbox, row("commit A"));
  await expect(workbox.getByRole("menuitem", { name: "View as Diff", exact: true })).toBeVisible();

  // "Copy Change ID" copies the full ID without the offset jj reports for this non-divergent
  // change, like the graph view and the Details view do.
  await pickMenuItem(workbox, "Copy Change ID");
  await expect
    .poll(() =>
      electronApp.evaluate(({ clipboard }: { clipboard: { readText: () => string } }) => clipboard.readText()),
    )
    .toBe(commitAId);

  await openContextMenu(workbox, row("commit A"));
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

test("keeps the refreshed history when the view follows the active editor again", async ({ workbox, testRepo }) => {
  await testRepo.commitFile("test.txt", "A", "commit A");
  await testRepo.commitFile("other.txt", "O", "other commit");

  const timeline = await openTimeline(workbox, "test.txt");
  const rows = timeline.getByRole("treeitem");
  const row = (label: string) => rows.filter({ hasText: label });
  const tab = (fileName: string) => workbox.locator(".tab").filter({ hasText: fileName });
  await openFile(workbox, "other.txt");
  await expect(row("other commit")).toBeVisible();
  await tab("test.txt").click();
  await expect(row("commit A")).toBeVisible();

  // Refreshing snapshots the working copy. The Source Control view catches up with the new
  // operation only a moment later.
  await testRepo.writeFile("test.txt", "B");
  await timelineHeader(workbox).hover();
  await timelineRefresh(workbox).click();
  await expect(row("Working Copy")).toBeVisible();

  // Making another file the active editor and coming back re-requests the timeline automatically,
  // which must still be the refreshed one rather than the state from before the snapshot.
  await tab("other.txt").click();
  await expect(row("other commit")).toBeVisible();
  await tab("test.txt").click();
  await expect(row("commit A")).toBeVisible();
  expect(await row("Working Copy").count()).toBe(1);
  await expect(row("Working Copy")).toBeVisible();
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
  await openContextMenu(workbox, rows.filter({ hasText: "commit B" }));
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
  await openContextMenu(workbox, rows.filter({ hasText: "commit A" }));
  await expect(workbox.getByRole("menuitem", { name: "Show Details of This Change", exact: true })).toBeVisible();
  await expect(workbox.getByRole("menuitem", { name: "Open File", exact: true })).toHaveCount(0);
});

test("shows the history of a file in a nested repository", async ({ workbox, testRepo }) => {
  // A second jj repository inside the workspace folder. Its files are not tracked by the outer one.
  const nested = await newTestRepo(path.join(testRepo.repoPath, "nested"));
  await nested.commitFile("a.txt", "A", "nested commit A");
  await nested.commitFile("a.txt", "B", "nested commit B");
  await testRepo.commitFile("outer.txt", "O", "outer commit");

  const timeline = await openTimeline(workbox, "nested/a.txt");
  const rows = timeline.getByRole("treeitem");
  await expect(rows.filter({ hasText: "nested commit B" })).toBeVisible();
  await expect(rows.filter({ hasText: "nested commit A" })).toBeVisible();
  await expect(rows.filter({ hasText: "outer commit" })).toHaveCount(0);

  // The file's versions are read from the nested repository as well.
  const diffEditor = workbox.locator(".editor-instance");
  await expect(async () => {
    await rows.filter({ hasText: "nested commit B" }).click();
    await expect(diffEditor.locator(".editor.original .view-lines").getByText("A", { exact: true })).toBeVisible({
      timeout: 3000,
    });
  }).toPass();
  await expect(diffEditor.locator(".editor.modified .view-lines").getByText("B", { exact: true })).toBeVisible();
});

test("shows the history of a file below a stray `.jj` file in the outer repository", async ({ workbox, testRepo }) => {
  // Only a `.jj` directory starts a nested workspace; jj skips a directory holding a plain `.jj`
  // file when snapshotting, so the file must be committed before the stray `.jj` is created.
  await testRepo.commitFile("sub/a.txt", "A", "sub commit A");
  await testRepo.commitFile("sub/a.txt", "B", "sub commit B");
  await testRepo.commitFile("outer.txt", "O", "outer commit");
  await testRepo.writeFile("sub/.jj", "");

  const timeline = await openTimeline(workbox, "sub/a.txt");
  const rows = timeline.getByRole("treeitem");
  await expect(rows.filter({ hasText: "sub commit B" })).toBeVisible();
  await expect(rows.filter({ hasText: "sub commit A" })).toBeVisible();
  await expect(rows.filter({ hasText: "outer commit" })).toHaveCount(0);

  // The file's versions are read from the outer repository.
  const diffEditor = workbox.locator(".editor-instance");
  await expect(async () => {
    await rows.filter({ hasText: "sub commit B" }).click();
    await expect(diffEditor.locator(".editor.original .view-lines").getByText("A", { exact: true })).toBeVisible({
      timeout: 3000,
    });
  }).toPass();
  await expect(diffEditor.locator(".editor.modified .view-lines").getByText("B", { exact: true })).toBeVisible();
});

test.describe("with the at-revision file click action", () => {
  test.use({ customSettings: { "jjx.fileClickAction": "at-revision" } });

  test("clicking an entry still opens the diff", async ({ workbox, testRepo }) => {
    await testRepo.commitFile("test.txt", "A", "commit A");
    await testRepo.commitFile("test.txt", "B", "commit B");

    const timeline = await openTimeline(workbox, "test.txt");
    const rows = timeline.getByRole("treeitem");
    await expect(rows.filter({ hasText: "commit B" })).toBeVisible();

    const diffEditor = workbox.locator(".editor-instance");
    await expect(async () => {
      await rows.filter({ hasText: "commit B" }).click();
      await expect(diffEditor.locator(".editor.original .view-lines").getByText("A", { exact: true })).toBeVisible({
        timeout: 3000,
      });
    }).toPass();
    await expect(diffEditor.locator(".editor.modified .view-lines").getByText("B", { exact: true })).toBeVisible();
  });
});

test.describe("with more entries than the Timeline view has room for", () => {
  test("keeps the view's place while an entry's editor is open", async ({ workbox, testRepo }) => {
    await createLongHistory(testRepo);

    const timeline = await openTimeline(workbox, "test.txt");
    const rows = timeline.getByRole("treeitem");
    const row = (label: string) => rows.filter({ hasText: label });
    await expect(row("commit 20")).toBeVisible();
    await scrollToEntry(workbox, timeline, "commit 15");
    expect(await entryInView(timeline, "commit 20")).toBe(false);
    const offset = await scrollOffset(timeline);

    // Clicking an entry shows the change's diff without the view starting over. The view reloads when a working-copy
    // snapshot lands, which can swallow a click, so retry.
    const diffEditor = workbox.locator(".editor-instance");
    await expect(async () => {
      await row("commit 15").click();
      await expect(
        diffEditor.locator(".editor.original .view-lines").getByText("line 14", { exact: true }),
      ).toBeVisible({
        timeout: 3000,
      });
    }).toPass();
    await expect(timelineHeader(workbox)).toHaveText(/test\.txt \(pinned\)$/);
    expect(await scrollOffset(timeline)).toBe(offset);
    expect(await entryInView(timeline, "commit 15")).toBe(true);

    // The view follows the active editor again once the diff is closed, still where it was.
    await workbox.keyboard.press(`${mod}+w`);
    await expect(timelineHeader(workbox)).toHaveText(/test\.txt$/);
    expect(await scrollOffset(timeline)).toBe(offset);
    expect(await entryInView(timeline, "commit 15")).toBe(true);

    // The file opened at a revision keeps the view's place as well.
    await openContextMenu(workbox, row("commit 15"));
    await pickMenuItem(workbox, "Open File");
    await expect(workbox.locator(".tab.active")).toHaveText(/test\.txt \(\w+\)/);
    await expect(timelineHeader(workbox)).toHaveText(/test\.txt \(pinned\)$/);
    expect(await scrollOffset(timeline)).toBe(offset);
    expect(await entryInView(timeline, "commit 15")).toBe(true);
    await workbox.keyboard.press(`${mod}+w`);
    await expect(timelineHeader(workbox)).toHaveText(/test\.txt$/);

    // So does the change's details.
    await openContextMenu(workbox, row("commit 15"));
    await pickMenuItem(workbox, "Show Details of This Change");
    await expect(workbox.locator(".tab.active")).toContainText("JJ Commit Details");
    await expect(timelineHeader(workbox)).toHaveText(/test\.txt \(pinned\)$/);
    expect(await scrollOffset(timeline)).toBe(offset);
    expect(await entryInView(timeline, "commit 15")).toBe(true);
    await workbox.keyboard.press(`${mod}+w`);
    await expect(timelineHeader(workbox)).toHaveText(/test\.txt$/);

    // Another file opened: the view follows it again.
    await openFile(workbox, "other.txt");
    await expect(timelineHeader(workbox)).toHaveText(/other\.txt$/);
    await expect(row("other commit")).toBeVisible();
  });

  test("keeps the user's pin when an entry opens a diff", async ({ workbox, testRepo }) => {
    await createLongHistory(testRepo);

    // The Explorer's Open Timeline pins the view to the file, whatever the active editor is.
    await openExplorer(workbox);
    const explorer = workbox.getByRole("tree", { name: "Files Explorer" });
    await expect(explorer).toBeVisible();
    await explorer.getByRole("treeitem", { name: "test.txt" }).click({ button: "right" });
    await pickMenuItem(workbox, "Open Timeline");

    const timeline = await openTimelineView(workbox);
    const rows = timeline.getByRole("treeitem");
    await expect(rows.filter({ hasText: "commit 20" })).toBeVisible();
    await expect(timelineHeader(workbox)).toHaveText(/test\.txt \(pinned\)$/);
    await scrollToEntry(workbox, timeline, "commit 15");
    const offset = await scrollOffset(timeline);

    // Another file is the active editor when an entry is clicked.
    await openFile(workbox, "other.txt");
    await expect(timelineHeader(workbox)).toHaveText(/test\.txt \(pinned\)$/);

    const diffEditor = workbox.locator(".editor-instance");
    await expect(async () => {
      await rows.filter({ hasText: "commit 15" }).click();
      await expect(
        diffEditor.locator(".editor.original .view-lines").getByText("line 14", { exact: true }),
      ).toBeVisible({
        timeout: 3000,
      });
    }).toPass();
    expect(await scrollOffset(timeline)).toBe(offset);
    expect(await entryInView(timeline, "commit 15")).toBe(true);

    // Closing the diff leaves the view pinned to the file.
    await workbox.keyboard.press(`${mod}+w`);
    await expect(workbox.locator(".tab.active")).toContainText("other.txt");
    await expect(timelineHeader(workbox)).toHaveText(/test\.txt \(pinned\)$/);
    expect(await scrollOffset(timeline)).toBe(offset);
    expect(await entryInView(timeline, "commit 15")).toBe(true);
  });
});

/** Requests the timeline shown by the Timeline view anew, through the view's Refresh button. */
async function refreshTimeline(workbox: Page): Promise<void> {
  const actions = workbox.locator(".sidebar").getByRole("toolbar", { name: "Timeline actions" });
  await actions.getByRole("button", { name: "Refresh" }).click();
}

// Two independent repositories in a multi-root workspace; the workspace timeline merges both.
const multiRepoTest = test.extend<{ repoA: TestRepo; repoB: TestRepo }>({
  repoA: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "jjx-timeline-a-"));
      const repo = await newTestRepo(path.join(tempDir, "repo-alpha"));
      await use(repo);
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    },
    { scope: "test" },
  ],
  repoB: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "jjx-timeline-b-"));
      const repo = await newTestRepo(path.join(tempDir, "repo-beta"));
      await use(repo);
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    },
    { scope: "test" },
  ],
  workspaceFolders: [
    async ({ repoA, repoB }, use) => {
      await use([repoA.repoPath, repoB.repoPath]);
    },
    { scope: "test" },
  ],
});

/** What the extension's "Jujutsu X" output channel has written to disk so far. */
async function extensionLog(userDataDir: string): Promise<string> {
  const logsDir = path.join(userDataDir, "logs");
  const files = await fs.promises.readdir(logsDir, { recursive: true }).catch((): string[] => []);
  const channelLogs = files.filter((file) => file.endsWith("Jujutsu X.log"));
  const contents = await Promise.all(channelLogs.map((file) => fs.promises.readFile(path.join(logsDir, file), "utf8")));
  return contents.join("\n");
}

multiRepoTest(
  "keeps listing the other repositories when one of them fails to load",
  async ({ workbox, scmView, userDataDir, repoA, repoB }) => {
    await repoA.commitFile("alpha.txt", "alpha", "alpha commit one");
    await repoB.commitFile("beta.txt", "beta", "beta commit one");
    // The extension lists both repositories.
    const scmRows = scmView.getByRole("treeitem");
    await expect(scmRows.filter({ hasText: "alpha commit one" })).toBeVisible();
    await expect(scmRows.filter({ hasText: "beta commit one" })).toBeVisible();

    // An operation store of an unsupported type makes every jj command of the repository fail.
    const opStoreType = path.join(repoB.repoPath, ".jj/repo/op_store/type");
    const opStoreTypeContent = await fs.promises.readFile(opStoreType);
    await fs.promises.writeFile(opStoreType, "broken");
    // A change in the other repository drops whatever the workspace timeline cached before.
    await repoA.commitFile("alpha.txt", "alpha two", "alpha commit two");

    const timeline = await openTimelineView(workbox);
    const rows = timeline.getByRole("treeitem");
    await expect(rows.filter({ hasText: "alpha commit two" })).toBeVisible();
    await expect(rows.filter({ hasText: "alpha commit one" })).toBeVisible();
    await expect(rows.filter({ hasText: "beta commit one" })).toHaveCount(0);
    // The failing repository is reported.
    await expect
      .poll(() => extensionLog(userDataDir))
      .toMatch(
        new RegExp(`Failed to load the Jujutsu timeline of .*${path.basename(repoB.repoPath)} in the workspace`),
      );

    // Once it loads again, the next request lists it, although no repository changed in between.
    await fs.promises.writeFile(opStoreType, opStoreTypeContent);
    await refreshTimeline(workbox);
    await expect(rows.filter({ hasText: "beta commit one" })).toBeVisible();
  },
);
