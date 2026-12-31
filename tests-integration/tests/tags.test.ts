import {
  test,
  expect,
  clickPillMenuItem,
  clickGraphMenuItem,
  clickDialogButton,
  fillAndSubmitInput,
} from "./base-test";

test("create and delete tag from context menu", async ({ graphFrame, testRepo, workbox }) => {
  await testRepo.commitFile("test.txt", "content", "test commit");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(3);

  const commitNode = nodes.nth(1);

  const createTagViaContextMenu = async (name: string) => {
    await clickGraphMenuItem(graphFrame, commitNode.locator('[data-role="change-id"]'), "createTag");
    await fillAndSubmitInput(workbox, name);
  };

  await createTagViaContextMenu("test-tag");

  const tagPill = graphFrame.locator('[data-tag="test-tag"]');
  await expect(tagPill).toBeVisible();

  const tag = await testRepo.getTag("test-tag");
  expect(tag).toBeDefined();

  await createTagViaContextMenu("#special");

  const specialTagPill = graphFrame.locator('[data-tag="#special"]');
  await expect(specialTagPill).toBeVisible();

  expect(await testRepo.getTag("#special")).toBeDefined();

  await clickPillMenuItem(graphFrame, tagPill, "Delete Tag");

  const dialog = workbox.locator(".monaco-dialog-box");
  await expect(dialog).toContainText("test-tag");
  await clickDialogButton(workbox, "Delete Tag");

  await expect(tagPill).not.toBeVisible();

  expect(await testRepo.getTag("test-tag")).toBeUndefined();

  await clickPillMenuItem(graphFrame, specialTagPill, "Delete Tag");

  await expect(dialog).toContainText("#special");
  await clickDialogButton(workbox, "Delete Tag");

  await expect(specialTagPill).not.toBeVisible();

  expect(await testRepo.getTag("#special")).toBeUndefined();
});
