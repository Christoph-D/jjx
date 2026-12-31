import type { Frame, Locator } from "@playwright/test";
import { test, expect } from "./base-test";
import { getParents } from "../test-repo";

async function closeRebaseMenu(graphFrame: Frame) {
  await graphFrame
    .locator("body")
    .press("Escape")
    .catch(() => {});
}

async function dragAndClickRebaseMenuItem(
  graphFrame: Frame,
  source: Locator,
  target: Locator,
  submenuAction: string,
  itemAction: string,
) {
  const submenu = graphFrame.locator(`[data-action="${submenuAction}"]`);
  const item = graphFrame.locator(`[data-action="${itemAction}"]`);
  await expect(async () => {
    await closeRebaseMenu(graphFrame);
    await source.dragTo(target);
    await expect(submenu).toBeVisible();
    await submenu.hover({ timeout: 2000 });
    await expect(item).toBeVisible();
    await item.click();
    await expect(submenu).toBeHidden();
  }).toPass();
}

test("rebase commit onto another via drag and drop", async ({ graphFrame, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "A");
  await testRepo.commitFile("b.txt", "content b", "B");
  await testRepo.commitFile("c.txt", "content c", "C");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(5);

  const commitC = nodes.nth(1);
  const commitA = nodes.nth(3);

  await dragAndClickRebaseMenuItem(graphFrame, commitC, commitA, "rebase", "rebaseOnto");

  await expect(nodes).toHaveCount(5);

  await expect(async () => {
    const logEntries = await testRepo.log();
    expect(getParents(logEntries, "C")).toEqual(["A"]);
  }).toPass();
});

test("rebase multiple selected commits onto another via drag and drop", async ({ graphFrame, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "A");
  await testRepo.commitFile("b.txt", "content b", "B");
  await testRepo.commitFile("c.txt", "content c", "C");
  await testRepo.commitFile("d.txt", "content d", "D");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(6);

  // Graph order, top to bottom: @(0), D(1), C(2), B(3), A(4), root(5).
  const commitA = nodes.nth(4);
  const commitB = nodes.nth(3);
  const commitD = nodes.nth(1);

  // Build a two-change selection (A and B) with Shift+click.
  await commitA.click();
  await commitB.click({ modifiers: ["Shift"] });

  // Drag the selected B onto D; because B is part of the {A, B} selection,
  // the rebase operates on both selected changes.
  await dragAndClickRebaseMenuItem(graphFrame, commitB, commitD, "rebase", "rebaseOnto");

  await expect(nodes).toHaveCount(6);

  // Before: root -> A -> B -> C -> D -> @
  // After:  root -> C -> D -> @, with D -> A -> B branching off of D.
  await expect(async () => {
    const logEntries = await testRepo.log();
    expect(getParents(logEntries, "A")).toEqual(["D"]);
    expect(getParents(logEntries, "B")).toEqual(["A"]);
    expect(getParents(logEntries, "D")).toEqual(["C"]);
    expect(getParents(logEntries, "@")).toEqual(["D"]);
  }).toPass();
});

test("rebase after another commit via drag and drop", async ({ graphFrame, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "A");
  await testRepo.commitFile("b.txt", "content b", "B");
  await testRepo.commitFile("c.txt", "content c", "C");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(5);

  const commitC = nodes.nth(1);
  const commitA = nodes.nth(3);

  await dragAndClickRebaseMenuItem(graphFrame, commitC, commitA, "rebase", "rebaseAfter");

  await expect(nodes).toHaveCount(5);

  await expect(async () => {
    const logEntries = await testRepo.log();
    expect(getParents(logEntries, "B")).toEqual(["C"]);
  }).toPass();
});

test("rebase before another commit via drag and drop", async ({ graphFrame, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "A");
  await testRepo.commitFile("b.txt", "content b", "B");
  await testRepo.commitFile("c.txt", "content c", "C");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(5);

  const commitC = nodes.nth(1);
  const commitB = nodes.nth(2);

  await dragAndClickRebaseMenuItem(graphFrame, commitC, commitB, "rebase", "rebaseBefore");

  await expect(nodes).toHaveCount(5);

  await expect(async () => {
    const logEntries = await testRepo.log();
    expect(getParents(logEntries, "C")).toEqual(["A"]);
    expect(getParents(logEntries, "B")).toEqual(["C"]);
  }).toPass();
});

test("rebase commit with descendants onto another via drag and drop", async ({ graphFrame, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "A");
  await testRepo.commitFile("b.txt", "content b", "B");
  await testRepo.commitFile("c.txt", "content c", "C");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(5);

  const commitC = nodes.nth(1);
  const commitA = nodes.nth(3);

  await dragAndClickRebaseMenuItem(graphFrame, commitC, commitA, "rebaseWithDescendants", "rebaseOntoWithDescendants");

  await expect(nodes).toHaveCount(5);

  // Before: A -> B -> C -> @
  // After:  A --> B
  //           \-> C -> @
  await expect(async () => {
    const logEntries = await testRepo.log();
    expect(getParents(logEntries, "@")).toEqual(["C"]);
    expect(getParents(logEntries, "C")).toEqual(["A"]);
    expect(getParents(logEntries, "B")).toEqual(["A"]);
  }).toPass();
});

test("rebase commit with descendants after another via drag and drop", async ({ graphFrame, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "A");
  await testRepo.commitFile("b.txt", "content b", "B");
  await testRepo.commitFile("c.txt", "content c", "C");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(5);

  const commitC = nodes.nth(1);
  const commitA = nodes.nth(3);

  await dragAndClickRebaseMenuItem(graphFrame, commitC, commitA, "rebaseWithDescendants", "rebaseAfterWithDescendants");

  await expect(nodes).toHaveCount(5);

  // Before: A -> B -> C -> @
  // After:  A -> C -> @ -> B
  await expect(async () => {
    const logEntries = await testRepo.log();
    expect(getParents(logEntries, "B")).toEqual(["@"]);
    expect(getParents(logEntries, "@")).toEqual(["C"]);
    expect(getParents(logEntries, "C")).toEqual(["A"]);
  }).toPass();
});

test("rebase commit with descendants before another via drag and drop", async ({ graphFrame, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "A");
  await testRepo.commitFile("b.txt", "content b", "B");
  await testRepo.commitFile("c.txt", "content c", "C");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(5);

  const commitC = nodes.nth(1);
  const commitA = nodes.nth(3);

  await dragAndClickRebaseMenuItem(
    graphFrame,
    commitC,
    commitA,
    "rebaseWithDescendants",
    "rebaseBeforeWithDescendants",
  );

  await expect(nodes).toHaveCount(5);

  // Before: A -> B -> C -> @
  // After:  C -> @ -> A -> B
  await expect(async () => {
    const logEntries = await testRepo.log();
    expect(getParents(logEntries, "B")).toEqual(["A"]);
    expect(getParents(logEntries, "A")).toEqual(["@"]);
    expect(getParents(logEntries, "@")).toEqual(["C"]);
  }).toPass();
});

test("add and remove parent of a merge via drag and drop and hide no-op actions", async ({ graphFrame, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "A");
  await testRepo.commitFile("b.txt", "content b", "B");
  await testRepo.commitFile("c.txt", "content c", "C");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(5);

  const commitC = nodes.nth(1);
  const commitA = nodes.nth(3);

  const rebaseWithDescendantsItem = graphFrame.locator('[data-action="rebaseWithDescendants"]');
  const rebaseAddParentItem = graphFrame.locator('[data-action="rebaseAddParentWithDescendants"]');
  const rebaseRemoveParentItem = graphFrame.locator('[data-action="rebaseRemoveParentWithDescendants"]');

  await test.step("add parent turns the change into a merge with the drop target as an extra parent", async () => {
    await dragAndClickRebaseMenuItem(
      graphFrame,
      commitC,
      commitA,
      "rebaseWithDescendants",
      "rebaseAddParentWithDescendants",
    );

    await expect(nodes).toHaveCount(5);

    // Before: A -> B -> C -> @
    // After:  C is rebased onto its existing parents plus A, becoming a merge of B and A.
    //         @ stays a child of C.
    await expect(async () => {
      const logEntries = await testRepo.log();
      expect(getParents(logEntries, "C").sort()).toEqual(["A", "B"]);
      expect(getParents(logEntries, "@")).toEqual(["C"]);
      expect(getParents(logEntries, "B")).toEqual(["A"]);
    }).toPass();
  });

  await test.step("remove parent removes a parent of the merge", async () => {
    // C is now a merge with parents A and B. Drag C onto A (an existing parent).
    // Since C has >= 2 parents, "Remove Parent" removes A from C's parents.
    await dragAndClickRebaseMenuItem(
      graphFrame,
      commitC,
      commitA,
      "rebaseWithDescendants",
      "rebaseRemoveParentWithDescendants",
    );

    await expect(nodes).toHaveCount(5);

    // Before: C is a merge of A and B. After: A is removed, C is left with only B.
    await expect(async () => {
      const logEntries = await testRepo.log();
      expect(getParents(logEntries, "C")).toEqual(["B"]);
      expect(getParents(logEntries, "@")).toEqual(["C"]);
    }).toPass();
  });

  const commitB = nodes.nth(2);

  await test.step("dropping onto an existing parent hides the no-op actions", async () => {
    // Stack is A -> B -> C -> @. B is already the only parent of C.
    await expect(async () => {
      await closeRebaseMenu(graphFrame);
      await commitC.dragTo(commitB);
      await expect(rebaseWithDescendantsItem).toBeVisible();
      await rebaseWithDescendantsItem.hover({ timeout: 2000 });

      // Adding B as a parent of C is a no-op, so the entry should be hidden.
      await expect(rebaseAddParentItem).toBeHidden();

      // C only has a single parent, so removing one would leave it with none;
      // the entry must be hidden.
      await expect(rebaseRemoveParentItem).toBeHidden();
      await expect(rebaseWithDescendantsItem).toBeVisible();
    }).toPass();
  });
});
