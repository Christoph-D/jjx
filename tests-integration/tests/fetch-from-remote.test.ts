import {
  test,
  expect,
  addRemoteRepo,
  clickGraphPaneSubmenuItem,
  graphPaneHeader,
  runCommand,
  selectQuickPickOption,
} from "./base-test";
import path from "path";

test("fetch from selected remote, default remote, and all remotes", async ({
  graphFrame,
  scmView,
  testRepo,
  workbox,
}) => {
  const originRepo = await addRemoteRepo(testRepo, "origin", { path: path.join(testRepo.repoPath, "origin") });
  const remoteBRepo = await addRemoteRepo(testRepo, "remote-b", { path: path.join(testRepo.repoPath, "remote-b") });

  await expect(graphFrame.locator("#nodes > div")).toHaveCount(2);

  const graphPane = graphPaneHeader(scmView);

  // === Part 1: Fetch from selected remote via submenu ===

  await originRepo.commitFile("origin.txt", "origin content", "origin commit 1");
  await originRepo.jjCommand(["bookmark", "create", "bookmark-origin-1"]);

  await remoteBRepo.commitFile("remote-b.txt", "remote-b content", "remote-b commit 1");
  await remoteBRepo.jjCommand(["bookmark", "create", "bookmark-remote-b-1"]);

  if (process.platform === "darwin") {
    await runCommand(workbox, "Fetch from Selected Remote");
  } else {
    await clickGraphPaneSubmenuItem(workbox, scmView, "Fetch from Selected Remote...");
  }
  await selectQuickPickOption(workbox, "origin");

  await expect(async () => {
    expect(await testRepo.hasRemoteBookmark("bookmark-origin-1", "origin")).toBe(true);
  }).toPass();
  expect(await testRepo.hasRemoteBookmark("bookmark-remote-b-1", "remote-b")).toBe(false);

  // === Part 2: Fetch From Default Remote via toolbar button ===

  await originRepo.commitFile("origin2.txt", "origin content 2", "origin commit 2");
  await originRepo.jjCommand(["bookmark", "create", "bookmark-origin-2"]);

  await graphPane.getByRole("button", { name: /Fetch from Default Remote/ }).click();

  await expect(async () => {
    expect(await testRepo.hasRemoteBookmark("bookmark-origin-2", "origin")).toBe(true);
  }).toPass();
  expect(await testRepo.hasRemoteBookmark("bookmark-remote-b-1", "remote-b")).toBe(false);

  // === Part 3: Fetch From All Remotes via submenu ===

  await originRepo.commitFile("origin3.txt", "origin content 3", "origin commit 3");
  await originRepo.jjCommand(["bookmark", "create", "bookmark-origin-3"]);

  await remoteBRepo.commitFile("remote-b2.txt", "remote-b content 2", "remote-b commit 2");
  await remoteBRepo.jjCommand(["bookmark", "create", "bookmark-remote-b-2"]);

  if (process.platform === "darwin") {
    await runCommand(workbox, "Fetch from All Remotes");
  } else {
    await clickGraphPaneSubmenuItem(workbox, scmView, "Fetch from All Remotes");
  }

  await expect(async () => {
    expect(await testRepo.hasRemoteBookmark("bookmark-origin-3", "origin")).toBe(true);
  }).toPass();
  await expect(async () => {
    expect(await testRepo.hasRemoteBookmark("bookmark-remote-b-2", "remote-b")).toBe(true);
  }).toPass();
});
