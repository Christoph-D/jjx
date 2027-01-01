import type { Frame } from "@playwright/test";
import { test, expect, graphPaneHeader } from "./base-test";

test.use({ customSettings: { "jjx.showChangedFiles": "include-lines" } });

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
