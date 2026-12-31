import { test, expect, waitForSCMView, clickTreeItemAction, clickDialogButton, expectChangedFiles } from "./base-test";

test("discard changes for a single file and an entire resource group via inline buttons", async ({
  graphFrame,
  testRepo,
  workbox,
}) => {
  await testRepo.commitFile("a.txt", "original", "A");

  await testRepo.writeFile("a.txt", "modified");
  await testRepo.writeFile("b.txt", "new file");

  await expect(graphFrame.locator("#nodes > div")).toHaveCount(3);

  const scmView = await waitForSCMView(workbox, ["a.txt", "b.txt"], ["a.txt"]);

  await test.step("discard changes for a single file", async () => {
    const aFileItems = scmView.getByRole("treeitem", { name: /^a\.txt/ });
    await expect(aFileItems).toHaveCount(2);
    const aFileItem = aFileItems.first();
    await expect(aFileItem).toBeVisible();
    await clickTreeItemAction(aFileItem, "Discard Changes");
    await clickDialogButton(workbox, "Discard");

    const scmTree = workbox.getByRole("tree", { name: "Source Control Management" });
    await expect(scmTree.getByRole("treeitem", { name: /^a\.txt/ })).toHaveCount(1);

    await expect(async () => {
      const content = await testRepo.readFile("a.txt");
      expect(content).toBe("original");
    }).toPass();

    const bFileItem = scmTree.getByRole("treeitem", { name: /^b\.txt/ });
    await expect(bFileItem).toBeVisible();
  });

  await test.step("discard changes for the entire resource group", async () => {
    // Re-modify a.txt so the working copy holds both files again.
    await testRepo.writeFile("a.txt", "modified");

    await waitForSCMView(workbox, ["a.txt", "b.txt"], ["a.txt"]);

    const bFileItem = scmView.getByRole("treeitem", { name: /^b\.txt/ }).first();
    await expect(bFileItem).toBeVisible();

    const workingCopyItem = scmView.getByRole("treeitem", { name: "Working Copy" });
    await expect(workingCopyItem).toBeVisible();
    await clickTreeItemAction(workingCopyItem, "Discard Changes");
    await clickDialogButton(workbox, "Discard");

    const scmTree = workbox.getByRole("tree", { name: "Source Control Management" });
    await expect(scmTree.getByRole("treeitem", { name: /^a\.txt/ })).toHaveCount(1);
    await expect(scmTree.getByRole("treeitem", { name: /^b\.txt/ })).toHaveCount(0);

    await expect(async () => {
      const content = await testRepo.readFile("a.txt");
      expect(content).toBe("original");
    }).toPass();

    await expectChangedFiles(testRepo, []);
  });
});
