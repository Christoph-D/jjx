import { test as base, expect, newTestRepo, waitForSCMView, mod, type TestRepo } from "./base-test";
import type { Locator, Page } from "@playwright/test";
import { execFile } from "child_process";
import { promisify } from "util";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// jj has no submodule support, so a git submodule is set up through git in a colocated
// repository. jj imports the git commits on its next run and lists a submodule pointer change
// as a single entry that looks like a modified file.

const execFileAsync = promisify(execFile);

// git >= 2.38 refuses `submodule add`/`submodule update` with a local path unless the file
// protocol is allowed explicitly. The identity flags keep commits working on machines without
// a configured git user.
const GIT_CONFIG_ARGS = [
  "-c",
  "protocol.file.allow=always",
  "-c",
  "user.name=test",
  "-c",
  "user.email=test@example.com",
];

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", [...GIT_CONFIG_ARGS, ...args], { cwd });
}

const FILE_ACTIONS = ["View as Diff", "Open File", "Open File at Revision", "Open File in Working Copy"];

const ADD_SUBMODULE = "super: add submodule";
const BUMP_SUBMODULE = "super: bump submodule";

// Adds a git submodule and bumps its pointer in a follow-up commit that also modifies README.md.
async function addSubmoduleAndBumpItsPointer(testRepo: TestRepo): Promise<void> {
  const superPath = testRepo.repoPath;
  const childPath = path.join(path.dirname(superPath), "child");

  await fs.promises.mkdir(childPath, { recursive: true });
  await git(childPath, ["init", "-q"]);
  await fs.promises.writeFile(path.join(childPath, "file.txt"), "v1\n");
  await git(childPath, ["add", "."]);
  await git(childPath, ["commit", "-q", "-m", "child: v1"]);

  // The superproject needs an initial commit before a submodule can be added.
  await git(superPath, ["checkout", "-q", "-b", "main"]);
  await fs.promises.writeFile(path.join(superPath, "README.md"), "hi\n");
  await git(superPath, ["add", "."]);
  await git(superPath, ["commit", "-q", "-m", "super: initial"]);
  await git(superPath, ["submodule", "add", "-q", "../child", "child"]);
  await git(superPath, ["commit", "-q", "-m", ADD_SUBMODULE]);

  // Bump the submodule pointer alongside a regular file change in the same commit.
  await fs.promises.appendFile(path.join(childPath, "file.txt"), "v2\n");
  await git(childPath, ["commit", "-q", "-a", "-m", "child: v2"]);
  await git(superPath, ["submodule", "update", "-q", "--remote", "child"]);
  await fs.promises.appendFile(path.join(superPath, "README.md"), "more\n");
  await git(superPath, ["add", "."]);
  await git(superPath, ["commit", "-q", "-m", BUMP_SUBMODULE]);

  // Any jj command imports the git commits. jj's own snapshot ignores submodules, so the
  // entry surfaces under the parent commit only.
  await testRepo.jjCommand(["status"]);
  const summary = await testRepo.jjCommand(["diff", "-r", "@-", "--summary"]);
  expect(summary.stdout.trim().split("\n").sort()).toEqual(["M README.md", "M child"]);
}

const test = base.extend({
  testRepo: [
    // The submodule setup runs before VS Code starts: the extension's first poll would otherwise
    // import the git commits while they are still being created and leave the working copy on an
    // older commit than the submodule bump.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "jjx-test-"));
      const repoPath = path.join(tempDir, "super");
      const repo = await newTestRepo(repoPath, { colocate: true });
      await addSubmoduleAndBumpItsPointer(repo);
      await use(repo);
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    },
    { scope: "test" },
  ],
});

function submoduleDiffUnavailableToast(workbox: Page): Locator {
  return workbox
    .locator(".notifications-toasts .notification-list-item")
    .filter({ hasText: "Submodule diff unavailable" });
}

test("git submodule entries are marked and offer no file actions", async ({
  testRepo: _testRepo,
  workbox,
  scmView: _scmView,
}) => {
  test.slow();

  const scmView = await waitForSCMView(workbox, [], ["child", "README.md"]);
  const childItem = scmView.getByRole("treeitem", { name: /^child/ });
  const readmeItem = scmView.getByRole("treeitem", { name: /^README\.md/ });
  await expect(childItem).toHaveCount(1);
  await expect(childItem).toHaveAttribute("aria-label", "child, child (submodule)");
  await expect(childItem.locator(".resource")).toHaveAttribute("data-tooltip", "child (submodule)");
  await expect(readmeItem).toHaveCount(1);
  await expect(readmeItem.locator(".resource")).toHaveAttribute("data-tooltip", "README.md");

  await test.step("hovering the row offers no file actions, but keeps the tree-level ones", async () => {
    await childItem.hover();

    // The action bar is rendered as a whole: once "Discard Changes" is there, the file
    // actions would be too if they were offered.
    await expect(childItem.getByRole("button", { name: "Discard Changes" })).toBeVisible();
    await expect(childItem.getByRole("button", { name: "Move Changes to Working Copy" })).toBeVisible();
    for (const name of FILE_ACTIONS) {
      await expect(childItem.getByRole("button", { name }), name).toHaveCount(0);
    }
  });

  await test.step("the context menu offers no file actions either", async () => {
    await childItem.click({ button: "right" });
    const menu = workbox.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Copy Path" })).toBeVisible();
    for (const name of FILE_ACTIONS) {
      await expect(menu.getByRole("menuitem", { name }), name).toHaveCount(0);
    }
    await workbox.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  });

  await test.step("clicking the row explains that the submodule diff is unavailable", async () => {
    await childItem.click();

    const toast = submoduleDiffUnavailableToast(workbox);
    await expect(toast).toBeVisible();

    // jj does not materialize gitlinks, so no (blank) diff editor may open.
    await expect(workbox.locator(".monaco-diff-editor")).toHaveCount(0);
    await expect(workbox.locator(".editor-group-container .tab").filter({ hasText: "child" })).toHaveCount(0);
  });

  await test.step("a regular file in the same commit keeps its file actions", async () => {
    await readmeItem.hover();
    await expect(readmeItem.getByRole("button", { name: "Discard Changes" })).toBeVisible();
    await expect(readmeItem.getByRole("button", { name: "Open File", exact: true })).toBeVisible();
    await expect(readmeItem.getByRole("button", { name: "Open File in Working Copy" })).toBeVisible();

    await readmeItem.click({ button: "right" });
    const menu = workbox.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "View as Diff" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Open File", exact: true })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Open File in Working Copy" })).toBeVisible();
    await workbox.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  });
});

test("git submodule entries in the Diff and Interdiff sections are marked and open no diff", async ({
  graphFrame,
  testRepo: _testRepo,
  workbox,
}) => {
  test.slow();

  await waitForSCMView(workbox, [], ["child", "README.md"]);

  // Selecting the two commits (first clicked is the "from" side) opens the Diff section. Both
  // sections list the two files, so the comparison's rows are the last ones.
  const nodes = graphFrame.locator("#nodes > div");
  await nodes.filter({ hasText: ADD_SUBMODULE }).click();
  await nodes.filter({ hasText: BUMP_SUBMODULE }).click({ modifiers: ["Shift"] });

  const scmView = workbox.locator(".scm-view").first();
  const childItems = scmView.getByRole("treeitem", { name: /^child/ });
  const readmeItems = scmView.getByRole("treeitem", { name: /^README\.md/ });
  const expectComparisonRows = async (section: "Diff" | "Interdiff") => {
    await expect(scmView.getByRole("treeitem", { name: new RegExp(`^${section} `) })).toBeVisible();
    await expect(childItems).toHaveCount(2);
    await expect(readmeItems).toHaveCount(2);
  };

  // The comparison sections offer no file quick actions on hover or in the context menu, only the
  // copy commands, which the submodule marker must not hide.
  const checkContextMenu = async (row: Locator) => {
    await row.click({ button: "right" });
    const menu = workbox.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Copy Path" })).toBeVisible();
    for (const name of FILE_ACTIONS) {
      await expect(menu.getByRole("menuitem", { name }), name).toHaveCount(0);
    }
    await workbox.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  };

  const checkSubmoduleRow = async (row: Locator) => {
    await expect(row).toHaveAttribute("aria-label", "child, child (submodule)");
    await expect(row.locator(".resource")).toHaveAttribute("data-tooltip", "child (submodule)");
    await checkContextMenu(row);
  };

  const checkSubmoduleClick = async (row: Locator) => {
    await row.click();
    await expect(submoduleDiffUnavailableToast(workbox)).toBeVisible();
    // jj does not materialize gitlinks, so no (blank) diff editor may open.
    await expect(workbox.locator(".monaco-diff-editor")).toHaveCount(0);
    await expect(workbox.locator(".editor-group-container .tab").filter({ hasText: "child" })).toHaveCount(0);
  };

  await test.step("the Diff section marks the submodule row, which opens no diff", async () => {
    await expectComparisonRows("Diff");
    await checkSubmoduleRow(childItems.last());
    await checkSubmoduleClick(childItems.last());

    // A regular file keeps its plain row.
    await expect(readmeItems.last().locator(".resource")).toHaveAttribute("data-tooltip", "README.md");
  });

  await test.step("the Interdiff section does too", async () => {
    // Dismiss the toast so the next click has to raise a new one.
    const toast = submoduleDiffUnavailableToast(workbox);
    await toast.hover();
    await toast.getByRole("button", { name: "Clear Notification" }).click();
    await expect(toast).toBeHidden();

    const diffSection = scmView.getByRole("treeitem", { name: /^Diff / });
    await diffSection.hover();
    await diffSection.getByRole("button", { name: "View Interdiff" }).click();

    await expectComparisonRows("Interdiff");
    await expect(scmView.getByRole("treeitem", { name: /^Diff / })).toHaveCount(0);
    await checkSubmoduleRow(childItems.last());
    await checkSubmoduleClick(childItems.last());
  });

  await test.step("regular files in the sections keep their plain rows and open a diff", async () => {
    await expect(readmeItems.last().locator(".resource")).toHaveAttribute("data-tooltip", "README.md");

    const diffEditor = workbox.locator(".editor-instance");
    const checkRegularFile = async (row: Locator) => {
      await row.click();
      await expect(diffEditor).toBeVisible();
      await expect(
        diffEditor.locator(".editor.modified .view-lines").getByText("more", { exact: true }).first(),
      ).toBeVisible();
      await workbox.keyboard.press(`${mod}+w`);
      await expect(workbox.locator(".editor-group-container .tab")).toHaveCount(0);
    };

    await checkRegularFile(readmeItems.last());

    const interdiffSection = scmView.getByRole("treeitem", { name: /^Interdiff / });
    await interdiffSection.hover();
    await interdiffSection.getByRole("button", { name: "View Regular Diff" }).click();
    await expectComparisonRows("Diff");
    await checkRegularFile(readmeItems.last());
  });
});
