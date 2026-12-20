import fs from "fs";
import os from "os";
import path from "path";
import type { Locator, Page } from "@playwright/test";
import { test as base, expect, mod, runCommand, type TestRepo, newTestRepo } from "./base-test";

// Opens a multi-root workspace with two independent jj repositories so that
// repository selection across the graph view, operation log view, and SCM view
// can be exercised, and the workspace timeline spans several repositories.
const test = base.extend<{ repoA: TestRepo; repoB: TestRepo }>({
  repoA: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "jjx-multiroot-a-"));
      const repo = await newTestRepo(path.join(tempDir, "repo-alpha"));
      await use(repo);
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    },
    { scope: "test" },
  ],
  repoB: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "jjx-multiroot-b-"));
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

function graphPaneHeader(scmView: Locator): Locator {
  return scmView.locator(".pane-header", { hasText: "JJ Graph" }).first();
}

function opLogPaneHeader(scmView: Locator): Locator {
  return scmView.locator(".pane-header", { hasText: "Operation Log" }).first();
}

async function openRepoPicker(workbox: Page, paneHeader: Locator): Promise<Locator> {
  await paneHeader.getByRole("button", { name: "Select Repository" }).click();
  const quickInput = workbox.locator(".quick-input-widget");
  await expect(quickInput).toBeVisible();
  return quickInput;
}

async function openFileViaQuickOpen(workbox: Page, fileName: string): Promise<Locator> {
  await workbox.keyboard.press(`${mod}+p`);
  const quickOpen = workbox.locator(".quick-input-widget");
  await expect(quickOpen).toBeVisible();
  await workbox.keyboard.type(fileName);
  const result = quickOpen.locator(".monaco-list-row").first();
  await expect(result).toBeVisible();
  await result.click();

  const editor = workbox.locator(`.monaco-editor[role="code"][data-uri*="${fileName}"]`);
  await expect(editor).toBeVisible();
  return editor;
}

test("multi-root workspace exposes both repos and follows the active editor's repository", async ({
  workbox,
  scmView,
  graphFrame,
  opLog,
  repoA,
  repoB,
}) => {
  await repoA.commitFile("alpha.txt", "alpha", "alpha commit one");
  await repoB.commitFile("beta.txt", "beta", "beta commit one");

  // The graph and operation log share a single selected repository, so the
  // default state is verified before any switches and each switch trigger is
  // then exercised in turn (graph picker A->B, op-log picker B->A, active
  // editor A->B->A).

  await test.step("initial selection defaults to the first workspace folder", async () => {
    await expect(graphFrame.getByText("alpha commit one")).toBeVisible();
    await expect(graphPaneHeader(scmView).locator("h3.title")).toHaveText(/repo-alpha/);
    await expect(opLogPaneHeader(scmView).locator("h3.title")).toHaveText(/repo-alpha/);
  });

  await test.step("graph view repo picker lists and switches repositories", async () => {
    const graphPicker = await openRepoPicker(workbox, graphPaneHeader(scmView));
    await expect(graphPicker.locator("input").first()).toHaveAttribute("placeholder", "Select a Repository");
    await expect(graphPicker.getByRole("option")).toHaveCount(2);
    await expect(graphPicker.getByRole("option", { name: /repo-alpha/ })).toBeVisible();
    await expect(graphPicker.getByRole("option", { name: /repo-beta/ })).toBeVisible();

    // Switching the selected repo via the graph picker refreshes the graph.
    await graphPicker.getByRole("option", { name: /repo-beta/ }).click();
    await expect(graphFrame.getByText("beta commit one")).toBeVisible();
    await expect(graphFrame.getByText("alpha commit one")).toHaveCount(0);
    await expect(graphPaneHeader(scmView).locator("h3.title")).toHaveText(/repo-beta/);
  });

  await test.step("operation log view repo picker lists and switches repositories", async () => {
    const opLogPicker = await openRepoPicker(workbox, opLogPaneHeader(scmView));
    await expect(opLogPicker.locator("input").first()).toHaveAttribute("placeholder", "Select a Repository");
    await expect(opLogPicker.getByRole("option")).toHaveCount(2);
    await expect(opLogPicker.getByRole("option", { name: /repo-alpha/ })).toBeVisible();
    await expect(opLogPicker.getByRole("option", { name: /repo-beta/ })).toBeVisible();
    await opLogPicker.getByRole("option", { name: /repo-alpha/ }).click();

    // The operation log refreshes to show the other repository's history.
    await expect(opLogPaneHeader(scmView).locator("h3.title")).toHaveText(/repo-alpha/);
    await expect(opLog.locator('[role="treeitem"]').filter({ hasText: "alpha commit one" }).first()).toBeVisible();
    await expect(opLog.locator('[role="treeitem"]').filter({ hasText: "beta commit one" })).toHaveCount(0);
  });

  await test.step("source control view registers both repos independently", async () => {
    const scmTree = scmView.getByRole("tree", { name: "Source Control Management" });
    const repoItems = scmTree.locator('[role="treeitem"][aria-level="1"]');
    await expect(repoItems).toHaveCount(2);
    await expect(repoItems.filter({ hasText: "repo-alpha" })).toHaveAttribute("aria-label", /repo-alpha Jujutsu/);
    await expect(repoItems.filter({ hasText: "repo-beta" })).toHaveAttribute("aria-label", /repo-beta Jujutsu/);

    // Each repository tracks its own independent working copy state.
    await expect(
      scmTree.locator('[role="treeitem"][aria-level="2"]').filter({ hasText: "alpha commit one" }),
    ).toBeVisible();
    await expect(
      scmTree.locator('[role="treeitem"][aria-level="2"]').filter({ hasText: "beta commit one" }),
    ).toBeVisible();
  });

  await test.step("graph and operation log follow the active editor's repository", async () => {
    // Opening a file from repo-beta switches the selected repository.
    await openFileViaQuickOpen(workbox, "beta.txt");
    await expect(graphPaneHeader(scmView).locator("h3.title")).toHaveText(/repo-beta/);
    await expect(opLogPaneHeader(scmView).locator("h3.title")).toHaveText(/repo-beta/);
    await expect(graphFrame.getByText("beta commit one")).toBeVisible();
    await expect(graphFrame.getByText("alpha commit one")).toHaveCount(0);
    await expect(opLog.locator('[role="treeitem"]').filter({ hasText: "beta commit one" }).first()).toBeVisible();

    // Opening a file from repo-alpha switches it back.
    await openFileViaQuickOpen(workbox, "alpha.txt");
    await expect(graphPaneHeader(scmView).locator("h3.title")).toHaveText(/repo-alpha/);
    await expect(opLogPaneHeader(scmView).locator("h3.title")).toHaveText(/repo-alpha/);
    await expect(graphFrame.getByText("alpha commit one")).toBeVisible();
    await expect(graphFrame.getByText("beta commit one")).toHaveCount(0);
  });
});

/** Shows a sidebar view, unless it is already showing (clicking its tab again would hide it). */
async function openSidebarView(workbox: Page, name: RegExp): Promise<void> {
  await workbox.locator(".monaco-workbench").waitFor();
  const tab = workbox.getByRole("tab", { name });
  await expect(tab).toBeVisible();
  if ((await tab.getAttribute("aria-expanded")) !== "true") {
    await tab.click();
  }
}

/** The Timeline view's header in the Explorer. */
const timelineHeader = (workbox: Page): Locator =>
  workbox.locator(".sidebar").getByRole("button", { name: /^Timeline/ });

/** Expands the Timeline view in the Explorer and returns its tree, which shows the workspace timeline while no editor is open. */
async function openTimelineView(workbox: Page): Promise<Locator> {
  await openSidebarView(workbox, /Explorer/i);
  await expect(timelineHeader(workbox)).toBeVisible();
  if ((await timelineHeader(workbox).getAttribute("aria-expanded")) === "false") {
    await timelineHeader(workbox).click();
  }
  const timeline = workbox.getByRole("tree", { name: "Timeline" });
  await expect(timeline).toBeVisible();
  return timeline;
}

test("workspace timeline no longer lists the commits of a repository removed from the workspace", async ({
  workbox,
  scmView,
  repoA,
  repoB,
}) => {
  await repoA.commitFile("alpha.txt", "alpha", "alpha commit one");
  await repoB.commitFile("beta.txt", "beta", "beta commit one");

  // The Timeline reads each repository at the operation its Source Control view was last refreshed at.
  const scmItems = scmView.getByRole("tree", { name: "Source Control Management" }).getByRole("treeitem");
  await expect(scmItems.filter({ hasText: "alpha commit one" })).toBeVisible();
  await expect(scmItems.filter({ hasText: "beta commit one" })).toBeVisible();

  const timeline = await openTimelineView(workbox);
  const rows = timeline.getByRole("treeitem");
  await expect(rows.filter({ hasText: "alpha commit one" })).toBeVisible();
  await expect(rows.filter({ hasText: "beta commit one" })).toBeVisible();

  // Removing a folder from the workspace drops its repository without updating the remaining one, so nothing
  // tells the Timeline view to reload.
  await runCommand(workbox, "Remove Folder from Workspace");
  const folder = workbox.locator(".quick-input-widget .monaco-list-row").filter({ hasText: "repo-beta" });
  await expect(folder).toBeVisible();
  await folder.click();

  // The extension has dropped the repository once the Source Control view no longer lists it.
  await openSidebarView(workbox, /Source Control/i);
  await expect(scmItems.filter({ hasText: "alpha commit one" })).toBeVisible();
  await expect(scmItems.filter({ hasText: "repo-beta" })).toHaveCount(0);

  // The view keeps its items until VS Code asks again, which it does when the active editor changes.
  await openSidebarView(workbox, /Explorer/i);
  await openFileViaQuickOpen(workbox, "alpha.txt");
  await workbox.keyboard.press(`${mod}+w`);
  await expect(timelineHeader(workbox)).toHaveText(/Workspace$/);

  await expect(rows.filter({ hasText: "alpha commit one" })).toBeVisible();
  await expect(rows.filter({ hasText: "beta commit one" })).toHaveCount(0);
});
