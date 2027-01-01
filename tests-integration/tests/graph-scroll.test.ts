import type { Frame, Page } from "@playwright/test";
import { test, expect, clickGraphMenuItem, graphPaneHeader, mod, type TestRepo } from "./base-test";

test.use({ customSettings: { "jjx.showChangedFilesMode": "include-lines" } });

function rowSelector(changeId: string): string {
  return `#nodes > div[data-change-id^="${changeId}/"]`;
}

function rowTop(graphFrame: Frame, changeId: string): Promise<number> {
  return graphFrame.locator(rowSelector(changeId)).evaluate((el) => el.getBoundingClientRect().top);
}

async function scrollRowToTop(graphFrame: Frame, changeId: string): Promise<void> {
  await graphFrame.locator(rowSelector(changeId)).evaluate((el) => {
    window.scrollBy(0, el.getBoundingClientRect().top);
  });
  expect(Math.abs(await rowTop(graphFrame, changeId))).toBeLessThan(1);
}

async function expectRowAtTop(graphFrame: Frame, changeId: string): Promise<void> {
  await expect.poll(async () => Math.abs(await rowTop(graphFrame, changeId))).toBeLessThan(2);
}

async function focusSCMInput(workbox: Page): Promise<void> {
  const scmEditor = workbox.locator(".scm-view .scm-editor").first();
  await expect(async () => {
    await scmEditor.click({ timeout: 5000 });
    const focused = await workbox.evaluate(() => !!document.activeElement?.closest(".scm-view .scm-editor"));
    expect(focused).toBe(true);
  }).toPass();
}

test("toggling changed files keeps the top commit in place", async ({ graphFrame, testRepo, scmView }) => {
  test.slow();

  let targetChangeId = "";
  let headChangeId = "";
  for (let i = 1; i <= 45; i++) {
    const changeId = await testRepo.commitFile(`file-${i}.txt`, `content ${i}\n`, `commit ${i}`);
    if (i === 35) {
      targetChangeId = changeId;
    }
    headChangeId = changeId;
  }

  const targetRow = graphFrame.locator(rowSelector(targetChangeId));
  await expect(targetRow).toBeVisible();
  await expect(graphFrame.locator(rowSelector(headChangeId))).toBeVisible();
  await scrollRowToTop(graphFrame, targetChangeId);

  const scrollBefore = await graphFrame.evaluate(() => window.scrollY);
  const graphPane = graphPaneHeader(scmView);

  await test.step("showing changed files keeps the top commit in place", async () => {
    await graphPane.getByRole("button", { name: "Show Changed Files" }).click();
    await expect(targetRow.locator('[data-role="changed-file"]')).toBeVisible();
    await expectRowAtTop(graphFrame, targetChangeId);
    const scrollAfter = await graphFrame.evaluate(() => window.scrollY);
    expect(scrollAfter).toBeGreaterThan(scrollBefore + 100);
  });

  await test.step("hiding changed files keeps the top commit in place", async () => {
    await graphPane.getByRole("button", { name: "Hide Changed Files" }).click();
    await expect(targetRow.locator('[data-role="changed-file"]')).toHaveCount(0);
    await expectRowAtTop(graphFrame, targetChangeId);
    const scrollAfterHide = await graphFrame.evaluate(() => window.scrollY);
    expect(scrollAfterHide).toBeLessThan(scrollBefore + 10);
  });
});

async function expectSCMInputScrollsGraphToTop(
  graphFrame: Frame,
  testRepo: TestRepo,
  workbox: Page,
  description: string,
  checkDescriptionOnParent: boolean,
): Promise<void> {
  test.slow();

  let targetChangeId = "";
  for (let i = 1; i <= 35; i++) {
    const changeId = await testRepo.commitFile(`file-${i}.txt`, `content ${i}\n`, `commit ${i}`);
    if (i === 28) {
      targetChangeId = changeId;
    }
  }

  await scrollRowToTop(graphFrame, targetChangeId);
  expect(await graphFrame.evaluate(() => window.scrollY)).toBeGreaterThan(0);

  await testRepo.writeFile("new.txt", "new content\n");
  await focusSCMInput(workbox);
  await workbox.keyboard.type(description);
  await workbox.keyboard.press(`${mod}+Enter`);

  const descriptionRev = checkDescriptionOnParent ? "@-" : "@";
  await expect.poll(async () => (await testRepo.log(descriptionRev))[0]?.description.trim()).toBe(description);
  const workingCopyChangeId = (await testRepo.log("@"))[0].change_id;
  await expectRowAtTop(graphFrame, workingCopyChangeId);
}

test("committing scrolls the graph to the top", async ({ graphFrame, testRepo, workbox }) => {
  await expectSCMInputScrollsGraphToTop(graphFrame, testRepo, workbox, "new commit", true);
});

test.describe("commitAction = new", () => {
  test.use({ customSettings: { "jjx.showChangedFilesMode": "include-lines", "jjx.commitAction": "new" } });

  test("creating a new change scrolls the graph to the top", async ({ graphFrame, testRepo, workbox }) => {
    await expectSCMInputScrollsGraphToTop(graphFrame, testRepo, workbox, "new change", false);
  });
});

test("editing an existing commit scrolls the working copy to the top", async ({ graphFrame, testRepo, workbox }) => {
  test.slow();

  let targetChangeId = "";
  for (let i = 1; i <= 45; i++) {
    const changeId = await testRepo.commitFile(`file-${i}.txt`, `content ${i}\n`, `commit ${i}`);
    if (i === 22) {
      targetChangeId = changeId;
    }
  }

  await expect(graphFrame.locator("#nodes > div")).toHaveCount(47);
  const targetRow = graphFrame.locator(rowSelector(targetChangeId));
  await targetRow.click();
  await graphFrame.evaluate(() => window.scrollTo(0, 0));
  await expect(targetRow).not.toBeInViewport();

  await workbox.keyboard.press("e");

  await expect.poll(async () => (await testRepo.log("@"))[0].change_id).toBe(targetChangeId);
  await expectRowAtTop(graphFrame, targetChangeId);
});

test("editing a visible commit keeps the scroll position", async ({ graphFrame, testRepo }) => {
  test.slow();

  let targetChangeId = "";
  let aboveTargetChangeId = "";
  for (let i = 1; i <= 45; i++) {
    const changeId = await testRepo.commitFile(`file-${i}.txt`, `content ${i}\n`, `commit ${i}`);
    if (i === 22) {
      targetChangeId = changeId;
    }
    if (i === 30) {
      aboveTargetChangeId = changeId;
    }
  }

  await expect(graphFrame.locator("#nodes > div")).toHaveCount(47);
  await scrollRowToTop(graphFrame, aboveTargetChangeId);
  const scrollBefore = await graphFrame.evaluate(() => window.scrollY);
  expect(scrollBefore).toBeGreaterThan(0);

  const targetRow = graphFrame.locator(rowSelector(targetChangeId));
  await expect(targetRow).toBeInViewport();
  await clickGraphMenuItem(graphFrame, targetRow, "edit");

  await expect.poll(async () => (await testRepo.log("@"))[0].change_id).toBe(targetChangeId);
  await expect.poll(async () => graphFrame.evaluate(() => window.scrollY)).toBe(scrollBefore);
});

test("toggling elided commits keeps the top commit in place", async ({ graphFrame, testRepo, scmView }) => {
  test.slow();

  let targetChangeId = "";
  for (let i = 1; i <= 35; i++) {
    const changeId = await testRepo.commitFile(`m-${i}.txt`, `content ${i}\n`, `M${i}`);
    if (i === 35) {
      targetChangeId = changeId;
    }
  }

  await testRepo.jjCommand(["new", "root()"]);
  let immutableHeadId = "";
  for (let i = 1; i <= 10; i++) {
    immutableHeadId = await testRepo.commitFile(`i-${i}.txt`, `content ${i}\n`, `I${i}`);
  }
  await testRepo.createTag("itag", immutableHeadId);
  await testRepo.jjCommand(["new", targetChangeId, immutableHeadId, "-m", "MERGE"]);

  const targetRow = graphFrame.locator(rowSelector(targetChangeId));
  await expect(targetRow).toBeVisible();
  await expect(graphFrame.locator('#nodes > div[data-change-id^="~"]')).toBeVisible();

  await scrollRowToTop(graphFrame, targetChangeId);
  const scrollBefore = await graphFrame.evaluate(() => window.scrollY);
  const graphPane = graphPaneHeader(scmView);

  await test.step("showing elided commits keeps the top commit in place", async () => {
    await graphPane.getByRole("button", { name: "Show Elided Commits" }).click();
    await expect(graphFrame.locator('#nodes > div[data-change-id^="~"]')).toHaveCount(0);
    await expectRowAtTop(graphFrame, targetChangeId);
    const scrollAfter = await graphFrame.evaluate(() => window.scrollY);
    expect(scrollAfter).toBeGreaterThan(scrollBefore + 100);
  });

  await test.step("eliding immutable commits keeps the top commit in place", async () => {
    await graphPane.getByRole("button", { name: "Elide Immutable Commits" }).click();
    await expect(graphFrame.locator('#nodes > div[data-change-id^="~"]')).toBeVisible();
    await expectRowAtTop(graphFrame, targetChangeId);
    const scrollAfterElide = await graphFrame.evaluate(() => window.scrollY);
    expect(scrollAfterElide).toBeLessThan(scrollBefore + 10);
  });
});
