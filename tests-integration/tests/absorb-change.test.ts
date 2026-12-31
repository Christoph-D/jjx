import { test, expect, clickGraphMenuItem, expectChangedFiles } from "./base-test";

test("absorb working-copy changes into the change that last touched the file via context menu", async ({
  graphFrame,
  testRepo,
}) => {
  // Build a stack: change A touches a.txt, its child change B touches b.txt.
  await testRepo.commitFile("a.txt", "line1\nline2\nline3\n", "A");
  await testRepo.commitFile("b.txt", "b-content\n", "B");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(4);

  // Edit a file in the working copy that was last touched by change A.
  await testRepo.writeFile("a.txt", "line1\nMODIFIED-line2\nline3\n");

  // Trigger "Absorb" on the working-copy change via the graph context menu.
  const workingCopyNode = nodes.first();
  await clickGraphMenuItem(graphFrame, workingCopyNode, "absorb");

  // The absorbed hunks are removed from the working copy.
  await expectChangedFiles(testRepo, []);

  // Change A now contains the absorbed modification...
  await expect(async () => {
    const logEntries = await testRepo.log();
    const changeA = logEntries.find((e) => e.description.trim() === "A");
    expect(changeA).toBeDefined();
    const diffResult = await testRepo.jjCommand(["diff", "-r", changeA!.change_id]);
    expect(diffResult.stdout).toContain("MODIFIED-line2");
  }).toPass();

  // ...while the unrelated child change B is left untouched.
  const changeB = (await testRepo.log()).find((e) => e.description.trim() === "B");
  expect(changeB).toBeDefined();
  await expectChangedFiles(testRepo, ["b.txt"], changeB!.change_id);

  // The graph refreshes and still shows the stack of changes.
  await expect(nodes).toHaveCount(4);
});
