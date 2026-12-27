import { test, expect, newTestRepo, runCommand } from "./base-test";
import type { Page } from "@playwright/test";
import path from "path";
import fs from "fs/promises";

async function expectRejectedPushToast(workbox: Page, rejected: { entry: string; hint: string; warning: string }) {
  const toast = workbox.locator(".notifications-toasts .notification-list-item").filter({ hasText: rejected.entry });
  await expect(toast).toBeVisible();
  const text = await toast.innerText();
  const errorIndex = text.indexOf("Failed to push to remote: Failed to push some bookmarks");
  const hintIndex = text.indexOf(`Hint: ${rejected.hint}`);
  const warningIndex = text.indexOf(`${rejected.warning} ${rejected.entry}`);
  expect(errorIndex).toBeGreaterThanOrEqual(0);
  expect(hintIndex).toBeGreaterThan(errorIndex);
  expect(warningIndex).toBeGreaterThan(hintIndex);
  expect(text).not.toContain("exit code");
  expect(text).not.toContain("Changes to push");
}

test("push to selected remote via flag picker and report rejected pushes", async ({
  graphFrame,
  scmView,
  testRepo,
  workbox,
}) => {
  test.slow();
  const originPath = path.join(path.dirname(testRepo.repoPath), "push-origin");
  const originRepo = await newTestRepo(originPath, { colocate: true });

  await testRepo.jjCommand(["git", "remote", "add", "origin", originPath]);

  await expect(graphFrame.locator("#nodes > div")).toHaveCount(2);

  const graphPaneHeader = scmView.locator(".pane-header", { hasText: "JJ Graph" }).first();

  const clickSubmenuItem = async (text: string) => {
    const contextView = workbox.locator(".context-view");
    await expect(async () => {
      if (await contextView.isVisible()) {
        await workbox.keyboard.press("Escape");
        await expect(contextView).toBeHidden();
      }
      await graphPaneHeader.getByRole("button", { name: /Fetch & Push\.\.\./ }).click();
      await expect(contextView).toBeVisible();
      const item = workbox
        .getByRole("menuitem", {
          name: new RegExp(`^${text.replace(/\./g, "\\.")}$`),
        })
        .first();
      await expect(item).toBeVisible();
      // We can't use click() because VS Code inserts a deliberate 100ms delay before
      // registering click handlers on the submenu items.
      // There is no change in the DOM to wait for, so we have to use the keyboard to bypass
      // the click handler. Retrying the full interaction handles the case where polling or
      // file watchers cause the context menu to re-render and detach menu items.
      await item.hover();
      await workbox.keyboard.press("Enter");
      await expect(contextView).toBeHidden();
    }).toPass();
  };

  const selectQuickPickOption = async (label: string) => {
    const option = workbox.getByRole("option", { name: label, exact: true }).first();
    await expect(option).toBeVisible();
    await option.click();
  };

  const toggleQuickPickCheckbox = async (label: string) => {
    const option = workbox.locator(".quick-input-widget .monaco-list-row").filter({ hasText: label }).first();
    await expect(option).toBeVisible();
    await option.click();
  };

  const flagCheckbox = (flag: string) =>
    workbox.locator(`.quick-input-widget .monaco-custom-toggle[role="checkbox"][aria-label="${flag}"]`);

  const expectFlagsChecked = async (flags: string[]) => {
    for (const flag of ["--tracked", "--deleted", "--all"]) {
      await expect(flagCheckbox(flag)).toHaveAttribute("aria-checked", flags.includes(flag) ? "true" : "false");
    }
  };

  const openPushToSelectedRemote = async () => {
    if (process.platform === "darwin") {
      await runCommand(workbox, "Push to Selected Remote");
    } else {
      await clickSubmenuItem("Push to Selected Remote...");
    }
    await selectQuickPickOption("origin");
    // The flag picker opens with --tracked checked by default.
    await expect(
      workbox.locator(".quick-input-widget .monaco-list-row").filter({ hasText: "--tracked" }),
    ).toBeVisible();
    await expectFlagsChecked(["--tracked"]);
  };

  const changeId1 = await test.step("push a new bookmark with --all", async () => {
    await testRepo.jjCommand(["bookmark", "create", "bookmark-push"]);
    const changeId = await testRepo.commitFile("push-all.txt", "content 1", "push commit 1");

    await openPushToSelectedRemote();

    // Checking --all automatically unchecks the conflicting --tracked flag.
    await toggleQuickPickCheckbox("--all");
    await expectFlagsChecked(["--all"]);

    // Checking --tracked back unchecks --all in turn.
    await toggleQuickPickCheckbox("--tracked");
    await expectFlagsChecked(["--tracked"]);

    await toggleQuickPickCheckbox("--all");
    await expectFlagsChecked(["--all"]);
    await workbox.keyboard.press("Enter");

    await expect(async () => {
      await originRepo.jjCommand(["show", changeId]);
    }).toPass();
    return changeId;
  });

  await test.step("push the tracked bookmark with the default --tracked selection", async () => {
    const changeId = await testRepo.commitFile("push-tracked.txt", "content 2", "push commit 2");
    await testRepo.jjCommand(["bookmark", "move", "bookmark-push", "--to", "@-"]);

    await openPushToSelectedRemote();
    // Accept the default selection (--tracked only).
    await workbox.keyboard.press("Enter");

    await expect(async () => {
      await originRepo.jjCommand(["show", changeId]);
    }).toPass();

    await expect(async () => {
      const bookmarkList = await originRepo.jjCommand(["bookmark", "list"]);
      expect(bookmarkList.stdout).toContain("push commit 2");
    }).toPass();
  });

  await test.step("report refs the remote rejected", async () => {
    // Make the remote refuse to move the bookmark backwards.
    const originGitConfig = path.join(originPath, ".git", "config");
    const originalGitConfig = await fs.readFile(originGitConfig);
    await fs.appendFile(originGitConfig, "\n[receive]\n\tdenyNonFastForwards = true\n");
    await testRepo.jjCommand(["bookmark", "move", "bookmark-push", "--allow-backwards", "--to", changeId1]);

    await openPushToSelectedRemote();
    await workbox.keyboard.press("Enter");

    await expectRejectedPushToast(workbox, {
      entry: "refs/heads/bookmark-push (reason: non-fast-forward)",
      hint: "Try checking if you have permission to push to all the bookmarks.",
      warning: "Warning: The remote rejected the following updates:",
    });
    await fs.writeFile(originGitConfig, originalGitConfig);
  });

  await test.step("report refs that moved on the remote since the last fetch", async () => {
    await originRepo.jjCommand(["new", "bookmark-push"]);
    await originRepo.commitFile("remote.txt", "remote", "remote commit");
    await originRepo.jjCommand(["bookmark", "move", "bookmark-push", "--to", "@-"]);

    await testRepo.commitFile("push-stale.txt", "content 3", "push commit 3");
    await testRepo.jjCommand(["bookmark", "move", "bookmark-push", "--to", "@-"]);

    await openPushToSelectedRemote();
    await workbox.keyboard.press("Enter");

    await expectRejectedPushToast(workbox, {
      entry: "refs/heads/bookmark-push (reason: stale info)",
      hint: "Try fetching from the remote, then make the bookmark point to where you want it to be, and push again.",
      warning: "Warning: The following references unexpectedly moved on the remote:",
    });
  });
});
