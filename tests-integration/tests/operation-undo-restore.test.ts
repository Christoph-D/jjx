import type { Locator } from "@playwright/test";
import { test, expect } from "./base-test";

async function clickTreeItemAction(item: Locator, actionName: string) {
  const button = item.getByRole("button", { name: actionName });
  await expect(async () => {
    await item.scrollIntoViewIfNeeded();
    await item.hover({ timeout: 2000 });
    await expect(button).toBeVisible();
    await button.click({ timeout: 5000 });
  }).toPass();
}

test("undo and restore operations from the operation log tree view", async ({ graphFrame, opLog, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "A");
  await testRepo.commitFile("b.txt", "content b", "B");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(4);

  const paneBody = opLog.locator(".pane-body");
  const treeItems = paneBody.locator('[role="treeitem"]');
  await expect(treeItems.first()).toBeVisible();

  await test.step("undo a specific operation from operation log tree view", async () => {
    const firstItem = treeItems.filter({ hasText: /^jj .*commit/ }).first();
    await clickTreeItemAction(firstItem, "Revert Operation");

    await expect(async () => {
      await expect(nodes).toHaveCount(3);
      const logEntries = await testRepo.log();
      expect(logEntries.find((e) => e.description.trim() === "B")).toBeUndefined();
      expect(logEntries.find((e) => e.description.trim() === "A")).toBeDefined();
    }).toPass();
  });

  await test.step("restore repo to a specific operation from operation log tree view", async () => {
    await testRepo.jjCommand(["describe", "-m", "commit A", "-r", "@-"]);
    await testRepo.commitFile("a.txt", "content b", "commit B");
    await testRepo.commitFile("a.txt", "content c", "commit C");

    await expect(nodes).toHaveCount(5);
    await expect(treeItems.filter({ hasText: /commit C/ }).first()).toBeVisible();

    const targetItem = treeItems.filter({ hasText: /commit A/ }).first();
    await clickTreeItemAction(targetItem, "Restore Repo to the State at This Operation");

    await expect(async () => {
      const logEntries = await testRepo.log();
      expect(logEntries.find((e) => e.description.trim() === "commit B")).toBeUndefined();
      expect(logEntries.find((e) => e.description.trim() === "commit C")).toBeUndefined();
      expect(logEntries.find((e) => e.description.trim() === "commit A")).toBeDefined();
    }).toPass();

    const fileContent = await testRepo.readFile("a.txt");
    expect(fileContent.trim()).toBe("content a");
  });
});
