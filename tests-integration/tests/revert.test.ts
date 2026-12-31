import { test, expect, dragAndClickGraphMenuItem } from "./base-test";
import { getParents } from "../test-repo";

test("revert commit onto another via drag and drop", async ({ graphFrame, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "A");
  await testRepo.commitFile("b.txt", "content b", "B");
  await testRepo.commitFile("c.txt", "content c", "C");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(5);

  const commitC = nodes.nth(1);
  const commitA = nodes.nth(3);

  await dragAndClickGraphMenuItem(graphFrame, commitC, commitA, "revert", "revertOnto");

  await expect(nodes).toHaveCount(6);

  await expect(async () => {
    const logEntries = await testRepo.log();
    const revertCommits = logEntries.filter((e) => e.description.includes("Revert") && e.description.includes("C"));
    expect(revertCommits).toHaveLength(1);

    const revertCommit = revertCommits[0];
    expect(getParents(logEntries, revertCommit.description.trim())).toEqual(["A"]);
  }).toPass();
});

test("revert after another commit via drag and drop", async ({ graphFrame, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "A");
  await testRepo.commitFile("b.txt", "content b", "B");
  await testRepo.commitFile("c.txt", "content c", "C");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(5);

  const commitC = nodes.nth(1);
  const commitA = nodes.nth(3);

  await dragAndClickGraphMenuItem(graphFrame, commitC, commitA, "revert", "revertAfter");

  await expect(nodes).toHaveCount(6);

  await expect(async () => {
    const logEntries = await testRepo.log();
    const revertCommits = logEntries.filter((e) => e.description.includes("Revert") && e.description.includes("C"));
    expect(revertCommits).toHaveLength(1);

    const bParents = getParents(logEntries, "B");
    expect(bParents).toHaveLength(1);
    expect(bParents[0]).toContain("Revert");
    expect(bParents[0]).toContain("C");
    expect(getParents(logEntries, bParents[0])).toEqual(["A"]);
  }).toPass();
});

test("revert before another commit via drag and drop", async ({ graphFrame, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "A");
  await testRepo.commitFile("b.txt", "content b", "B");
  await testRepo.commitFile("c.txt", "content c", "C");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(5);

  const commitC = nodes.nth(1);
  const commitB = nodes.nth(2);

  await dragAndClickGraphMenuItem(graphFrame, commitC, commitB, "revert", "revertBefore");

  await expect(nodes).toHaveCount(6);

  await expect(async () => {
    const logEntries = await testRepo.log();
    const revertCommits = logEntries.filter((e) => e.description.includes("Revert") && e.description.includes("C"));
    expect(revertCommits).toHaveLength(1);

    const bParents = getParents(logEntries, "B");
    expect(bParents).toHaveLength(1);
    expect(bParents[0]).toContain("Revert");
    expect(bParents[0]).toContain("C");
    expect(getParents(logEntries, bParents[0])).toEqual(["A"]);
  }).toPass();
});

test.describe("with immutable ancestors visible", () => {
  test.use({ customSettings: { "jjx.elideImmutableCommits": false } });

  test("revert before an immutable commit prompts for confirmation", async ({ graphFrame, testRepo, workbox }) => {
    await testRepo.commitFile("a.txt", "content a", "A");
    const changeIdB = await testRepo.commitFile("b.txt", "content b", "B");
    await testRepo.commitFile("c.txt", "content c", "C");

    await testRepo.createTag("immutable-tag", changeIdB);

    const nodes = graphFrame.locator("#nodes > div");
    await expect(nodes).toHaveCount(5);

    const commitC = nodes.nth(1);
    const commitB = nodes.nth(2);

    await dragAndClickGraphMenuItem(graphFrame, commitC, commitB, "revert", "revertBefore");

    const dialog = workbox.locator(".monaco-dialog-box");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("This revert modifies one or more immutable commits");
    await dialog.getByRole("button", { name: "Modify Immutable Change" }).click();
    await expect(dialog).not.toBeVisible();

    await expect(nodes).toHaveCount(6);

    await expect(async () => {
      const logEntries = await testRepo.log();
      const revertCommits = logEntries.filter((e) => e.description.includes("Revert") && e.description.includes("C"));
      expect(revertCommits).toHaveLength(1);

      const bParents = getParents(logEntries, "B");
      expect(bParents).toHaveLength(1);
      expect(bParents[0]).toContain("Revert");
      expect(bParents[0]).toContain("C");
    }).toPass();
  });
});
