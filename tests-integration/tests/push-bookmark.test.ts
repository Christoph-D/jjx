import { test, expect, addRemoteRepo, clickPillMenuItem, expectPillMenuItems, type TestRepo } from "./base-test";
import type { Frame } from "@playwright/test";

async function setupRemotesWithTrackedBookmark(testRepo: TestRepo, graphFrame: Frame) {
  const remoteARepo = await addRemoteRepo(testRepo, "remote-a");
  const remoteBRepo = await addRemoteRepo(testRepo, "remote-b");
  await testRepo.jjCommand(["bookmark", "create", "my-bookmark"]);

  const bookmarkPill = graphFrame.locator('[data-bookmark="my-bookmark"]');
  await expect(bookmarkPill).toBeVisible();

  await clickPillMenuItem(graphFrame, bookmarkPill, "Track on remote-a");
  await clickPillMenuItem(graphFrame, bookmarkPill, "Track on remote-b");

  return { remoteARepo, remoteBRepo, bookmarkPill };
}

test("push bookmark to all and single remotes and untrack from another", async ({ graphFrame, testRepo }) => {
  test.slow();
  const { remoteARepo, remoteBRepo, bookmarkPill } = await setupRemotesWithTrackedBookmark(testRepo, graphFrame);

  await testRepo.commitFile("test.txt", "content", "initial commit");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(3);

  const unsyncedPill = graphFrame.locator('[data-bookmark="my-bookmark"][data-unsynced]');
  const uploadIcon = bookmarkPill.locator('[data-role="push-icon"]');

  await test.step("push bookmark to all remotes via upload icon", async () => {
    await expect(uploadIcon).toBeVisible();

    await uploadIcon.click();

    await expect(unsyncedPill).not.toBeVisible();
  });

  await test.step("push bookmark to single remote via context menu", async () => {
    const changeId = await testRepo.commitFile("new.txt", "new content", "second commit");
    await testRepo.jjCommand(["bookmark", "move", "my-bookmark", "--to", "@-"]);

    await expect(unsyncedPill).toBeVisible();
    await expect(uploadIcon).toBeVisible();

    await clickPillMenuItem(graphFrame, bookmarkPill, "Push to remote-a");

    await expect(async () => {
      await remoteARepo.jjCommand(["show", changeId]);
    }).toPass();

    const showResultB = await remoteBRepo.tryJjCommand(["show", changeId]);
    expect(showResultB.exitCode).not.toBe(0);

    await expect(unsyncedPill).toBeVisible();

    await expectPillMenuItems(graphFrame, bookmarkPill, {
      visible: ["Push to remote-b"],
      hidden: ["Push to remote-a"],
    });

    await clickPillMenuItem(graphFrame, bookmarkPill, "Push to remote-b");
    await expect(unsyncedPill).not.toBeVisible();
  });

  await test.step("push to one remote and untrack from another", async () => {
    const changeId = await testRepo.commitFile("third.txt", "third content", "third commit");
    await testRepo.jjCommand(["bookmark", "move", "my-bookmark", "--to", "@-"]);
    await expect(unsyncedPill).toBeVisible();

    await clickPillMenuItem(graphFrame, bookmarkPill, "Push to remote-a");

    await expect(async () => {
      await remoteARepo.jjCommand(["show", changeId]);
    }).toPass();

    await clickPillMenuItem(graphFrame, bookmarkPill, "Untrack from remote-b");
    await expect(unsyncedPill).not.toBeVisible();

    await clickPillMenuItem(graphFrame, bookmarkPill, "Untrack from remote-a");

    await expect(async () => {
      const trackedResult = await testRepo.jjCommand(["bookmark", "list", "my-bookmark", "--tracked"]);
      expect(trackedResult.stdout.trim()).toBe("");
    }).toPass();
  });
});
