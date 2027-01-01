import { test, expect, runCommand, waitForSCMView, graphPaneHeader, type TestRepo } from "./base-test";

/** The descriptions of the two most recent operations (newest first), without snapshotting the working copy. */
async function latestOperations(testRepo: TestRepo): Promise<string[]> {
  const result = await testRepo.jjCommand([
    "--ignore-working-copy",
    "op",
    "log",
    "--limit",
    "2",
    "--no-graph",
    "-T",
    'description.first_line() ++ "\\n"',
  ]);
  return result.stdout.split("\n").filter((line) => line.trim());
}

test.describe("auto snapshot disabled", () => {
  test.use({ customSettings: { "jjx.autoSnapshot": false } });

  test("automatic refreshes are read-only and an explicit Refresh snapshots the working copy", async ({
    graphFrame,
    testRepo,
    workbox,
    scmView,
  }) => {
    test.slow();

    await testRepo.commitFile("a.txt", "content", "base commit");
    await waitForSCMView(workbox, [], ["a.txt"]);

    // Edit the working copy without running a snapshotting jj command, then create an operation
    // from outside the extension so the automatic refresh has something to pick up.
    await testRepo.writeFile("a.txt", "modified");
    await testRepo.writeFile("b.txt", "new");
    await testRepo.jjCommand(["--ignore-working-copy", "bookmark", "set", "marker", "-r", "@-"]);

    // The automatic refresh observed the bookmark operation, but stayed read-only: it added no
    // snapshot operation and the edits are not shown yet.
    await expect(graphFrame.locator('[data-bookmark="marker"]')).toBeVisible();
    expect(await latestOperations(testRepo)).toEqual([
      expect.stringMatching(/^point bookmark marker to commit /),
      expect.stringMatching(/^commit /),
    ]);
    const scmTree = workbox.getByRole("tree", { name: "Source Control Management" });
    await expect(scmTree).not.toContainText("b.txt");

    // Passive view refreshes honor the setting as well: changing a graph setting re-renders the
    // graph (now with changed files) without snapshotting.
    await testRepo.writeFile(".vscode/settings.json", '{"jjx.showChangedFilesMode": "include-lines"}');
    await graphPaneHeader(scmView).getByRole("button", { name: "Show Changed Files" }).click();
    await expect(graphFrame.locator('[data-role="changed-file"][data-path="a.txt"]')).toBeVisible();
    expect(await latestOperations(testRepo)).toEqual([
      expect.stringMatching(/^point bookmark marker to commit /),
      expect.stringMatching(/^commit /),
    ]);

    // An explicit Refresh snapshots the working copy.
    await runCommand(workbox, "Jujutsu: Refresh");
    await waitForSCMView(workbox, ["a.txt", "b.txt"], ["a.txt"]);
    expect(await latestOperations(testRepo)).toEqual([
      "snapshot working copy",
      expect.stringMatching(/^point bookmark marker to commit /),
    ]);
  });
});
