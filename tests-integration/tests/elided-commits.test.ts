import { test, expect, runCommand, graphPaneHeader } from "./base-test";

test("elided commits appear when ancestors are immutable and respect settings", async ({ graphFrame, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "commit A");
  await testRepo.commitFile("b.txt", "content b", "commit B");

  const nodes = graphFrame.locator("#nodes > div");
  const elidedNode = graphFrame.getByText("~");

  await test.step("tagging an ancestor elides immutable commits", async () => {
    await expect(nodes).toHaveCount(4);
    await expect(elidedNode).toBeHidden();

    await testRepo.createTag("test-tag", "@-");

    await expect(nodes).toHaveCount(3);
    await expect(elidedNode).toBeVisible();
  });

  await test.step("elision can be disabled via settings", async () => {
    await testRepo.writeFile(".vscode/settings.json", '{"jjx.elideImmutableCommits": false}');
    await expect(nodes).toHaveCount(4);
    await expect(elidedNode).toBeHidden();
  });

  await test.step("elidedVisibleImmutableParents controls how many elided commits stay visible", async () => {
    await testRepo.writeFile(".vscode/settings.json", '{"jjx.elidedVisibleImmutableParents": 2}');
    await expect(nodes).toHaveCount(4);
    await expect(elidedNode).toBeVisible();

    await testRepo.writeFile(".vscode/settings.json", '{"jjx.elidedVisibleImmutableParents": 3}');
    await expect(nodes).toHaveCount(4);
    await expect(elidedNode).toBeHidden();
  });
});

test("single click expands one squiggle, double click and right click do not", async ({
  graphFrame,
  scmView,
  testRepo,
  workbox,
}) => {
  await testRepo.commitFile("a.txt", "content a", "commit A");
  await testRepo.commitFile("b.txt", "content b", "commit B");
  await testRepo.commitFile("c.txt", "content c", "commit C");
  await testRepo.createTag("test-tag", "@-");

  const nodes = graphFrame.locator("#nodes > div");
  const selectedNodes = graphFrame.locator("#nodes > div[data-selected]");
  const squiggle = graphFrame.locator('#nodes > div[data-change-id^="~"]');
  const graphPane = graphPaneHeader(scmView);
  const showButton = graphPane.getByRole("button", { name: "Show Elided Commits" });
  const elideButton = graphPane.getByRole("button", { name: "Elide Immutable Commits" });

  await expect(nodes).toHaveCount(3); // @, commit C, elided B/A/root
  await expect(squiggle).toBeVisible();
  await expect(showButton).toBeVisible();

  await test.step("right click on a squiggle is ignored", async () => {
    await squiggle.click({ button: "right" });
    await workbox.waitForTimeout(450);
    await expect(graphFrame.locator("#context-menu")).toHaveCount(0);
    await expect(nodes).toHaveCount(3);
    await expect(squiggle).toBeVisible();
  });

  await test.step("double click on a squiggle does not expand it", async () => {
    await squiggle.dblclick();
    await workbox.waitForTimeout(450);
    await expect(nodes).toHaveCount(3);
    await expect(squiggle).toBeVisible();
  });

  await test.step("single click expands the squiggle without changing selection", async () => {
    await nodes.nth(0).click();
    await expect(selectedNodes).toHaveCount(1);

    await squiggle.click();
    await expect(nodes).toHaveCount(5); // @, C, B, A, root
    await expect(squiggle).toHaveCount(0);
    await expect(selectedNodes).toHaveCount(1);
    await expect(nodes.nth(0)).toHaveAttribute("data-selected");
    await expect(showButton).toHaveCount(0);
    await expect(elideButton).toBeVisible();
  });

  await test.step("Elide Immutable Commits clears the local expansion", async () => {
    await elideButton.click();
    await expect(nodes).toHaveCount(3);
    await expect(squiggle).toBeVisible();
    await expect(showButton).toBeVisible();
    await expect(elideButton).toHaveCount(0);
  });

  await test.step("the global toggle also clears local expansions", async () => {
    await squiggle.click();
    await expect(nodes).toHaveCount(5);
    await runCommand(workbox, "Show Elided Commits");
    await expect(nodes).toHaveCount(5);
    await expect(squiggle).toHaveCount(0);
    await runCommand(workbox, "Elide Immutable Commits");
    await expect(nodes).toHaveCount(3);
    await expect(squiggle).toBeVisible();
  });

  await test.step("toggle elided commits command toggles the effective state", async () => {
    await runCommand(workbox, "Toggle Elided Commits");
    await expect(nodes).toHaveCount(5);
    await expect(squiggle).toHaveCount(0);
    await expect(elideButton).toBeVisible();

    await runCommand(workbox, "Toggle Elided Commits");
    await expect(nodes).toHaveCount(3);
    await expect(squiggle).toBeVisible();
    await expect(showButton).toBeVisible();

    await squiggle.click();
    await expect(nodes).toHaveCount(5);
    await runCommand(workbox, "Toggle Elided Commits");
    await expect(nodes).toHaveCount(3);
    await expect(squiggle).toBeVisible();
    await expect(showButton).toBeVisible();
  });
});

test("clicking a squiggle for a missing parent temporarily increases the log limit", async ({
  graphFrame,
  scmView,
  testRepo,
}) => {
  await testRepo.commitFile("a.txt", "content a", "commit A");
  await testRepo.commitFile("b.txt", "content b", "commit B");
  await testRepo.commitFile("c.txt", "content c", "commit C");
  await testRepo.writeFile(".vscode/settings.json", '{"jjx.logLimit": 2}');

  const nodes = graphFrame.locator("#nodes > div");
  const squiggle = graphFrame.locator('#nodes > div[data-change-id^="~"]');
  const graphPane = graphPaneHeader(scmView);
  const elideButton = graphPane.getByRole("button", { name: "Elide Immutable Commits" });
  await expect(nodes).toHaveCount(3); // @, commit C, missing B
  await expect(squiggle).toBeVisible();

  await squiggle.click();
  await expect(nodes).toHaveCount(5); // @, C, B, A, root
  await expect(squiggle).toHaveCount(0);
  await expect(elideButton).toBeVisible();

  await elideButton.click();
  await expect(nodes).toHaveCount(3); // back to configured log limit
  await expect(squiggle).toBeVisible();
});

test("local expansion survives a rebase of mutable commits", async ({ graphFrame, testRepo, workbox }) => {
  await testRepo.commitFile("a.txt", "content a", "commit A");
  const commitB = await testRepo.commitFile("b.txt", "content b", "commit B");
  const commitC = await testRepo.commitFile("c.txt", "content c", "commit C");
  await testRepo.createTag("test-tag", commitB);

  const nodes = graphFrame.locator("#nodes > div");
  const squiggle = graphFrame.locator('#nodes > div[data-change-id^="~"]');
  await expect(nodes).toHaveCount(4); // @, C, B, elided A/root
  await expect(squiggle).toBeVisible();

  await squiggle.click();
  await expect(nodes).toHaveCount(5); // @, C, B, A, root
  await expect(squiggle).toHaveCount(0);

  await testRepo.jjCommand(["rebase", "-s", commitC, "-d", "root()"]);
  await runCommand(workbox, "Refresh JJ Graph");

  await expect(nodes).toHaveCount(5);
  await expect(squiggle).toHaveCount(0);
  await expect(nodes.filter({ hasText: "commit A" })).toBeVisible();
  await expect(nodes.filter({ hasText: "root()" })).toBeVisible();
});
