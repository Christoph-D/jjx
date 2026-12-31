import { test, expect, handleEditor, waitForSCMView, clickTreeItemAction, expectChangedFiles } from "./base-test";

test("move single file and all working copy changes to parent", async ({ graphFrame, testRepo, workbox }) => {
  test.slow();
  await testRepo.commitFile("a.txt", "original", "A");

  await testRepo.writeFile("a.txt", "modified");
  await testRepo.writeFile("b.txt", "new file");

  await expect(graphFrame.locator("#nodes > div")).toHaveCount(3);

  const scmView = await waitForSCMView(workbox, ["a.txt", "b.txt"], ["a.txt"]);

  await test.step("move single file changes from working copy to parent", async () => {
    const aFileItems = scmView.getByRole("treeitem", { name: /^a\.txt/ });
    await expect(aFileItems).toHaveCount(2);
    const aFileItem = aFileItems.first();
    await expect(aFileItem).toBeVisible();
    await clickTreeItemAction(aFileItem, "Move Changes to Parent");

    await expectChangedFiles(testRepo, ["b.txt"]);

    await expectChangedFiles(testRepo, ["a.txt"], "@-");
  });

  await test.step("move all working copy changes to parent", async () => {
    await waitForSCMView(workbox, ["b.txt"], ["a.txt"]);
    const bFileItem = scmView.getByRole("treeitem", { name: /^b\.txt/ });
    await expect(bFileItem).toBeVisible();

    const workingCopyItem = scmView.getByRole("treeitem", { name: "Working Copy" });
    await expect(workingCopyItem).toBeVisible();
    await clickTreeItemAction(workingCopyItem, "Move Changes to Parent");

    await expectChangedFiles(testRepo, []);

    await expectChangedFiles(testRepo, ["a.txt", "b.txt"], "@-");
  });
});

test("move last single file changes from working copy to parent with squash message editor", async ({
  graphFrame,
  testRepo,
  workbox,
}) => {
  test.slow();
  await testRepo.commitFile("a.txt", "original", "A");

  await testRepo.writeFile("a.txt", "modified");
  await testRepo.jjCommand(["describe", "-m", "B"]);

  await expect(graphFrame.locator("#nodes > div")).toHaveCount(3);

  const scmView = await waitForSCMView(workbox, ["a.txt"], ["a.txt"]);

  const aFileItems = scmView.getByRole("treeitem", { name: /^a\.txt/ });
  await expect(aFileItems).toHaveCount(2);
  const aFileItem = aFileItems.first();
  await expect(aFileItem).toBeVisible();
  await clickTreeItemAction(aFileItem, "Move Changes to Parent");

  await handleEditor(workbox, "", "moved");

  await expectChangedFiles(testRepo, []);

  await expectChangedFiles(testRepo, ["a.txt"], "@-");
});

test("move single file and all parent changes to working copy", async ({ graphFrame, testRepo, workbox }) => {
  test.slow();
  await testRepo.writeFile("a.txt", "content a");
  await testRepo.commitFile("b.txt", "content b", "A");

  await expect(graphFrame.locator("#nodes > div")).toHaveCount(3);

  const scmView = await waitForSCMView(workbox, [], ["a.txt", "b.txt"]);

  await test.step("move single file changes from parent to working copy", async () => {
    const aFileItem = scmView.getByRole("treeitem", { name: /^a\.txt/ });
    await expect(aFileItem).toBeVisible();
    await clickTreeItemAction(aFileItem, "Move Changes to Working Copy");

    await expectChangedFiles(testRepo, ["a.txt"]);

    await expectChangedFiles(testRepo, ["b.txt"], "@-");
  });

  await test.step("move all parent changes to working copy", async () => {
    await waitForSCMView(workbox, ["a.txt"], ["b.txt"]);
    const parentItem = scmView.getByRole("treeitem", { name: /Parent Commit/ });
    await expect(parentItem).toBeVisible();
    await clickTreeItemAction(parentItem, "Move Changes to Working Copy");

    await expectChangedFiles(testRepo, ["a.txt", "b.txt"]);

    await expectChangedFiles(testRepo, [], "@-");
  });
});
