import {
  test as base,
  expect,
  findDetailsFrame,
  expectClipboard,
  newTestRepo,
  addSubmoduleAndBumpItsPointer,
  graphPaneHeader,
} from "./base-test";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// Like submodule.test.ts, which covers the SCM view: jj has no submodule support, so a git
// submodule is set up through git in a colocated repository. jj imports the git commits on its
// next run and lists a submodule pointer change as a single entry that looks like a modified
// file.

const test = base.extend({
  testRepo: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "jjx-test-"));
      const repoPath = path.join(tempDir, "super");
      const repo = await newTestRepo(repoPath, { colocate: true });
      await use(repo);
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    },
    { scope: "test" },
  ],
});

test.describe("with showChangedFilesMode enabled", () => {
  test.use({ customSettings: { "jjx.showChangedFilesMode": "include-lines" } });

  test("git submodule entries are marked in the graph changed-files list and the Details view", async ({
    testRepo,
    graphFrame,
    scmView,
    workbox,
    electronApp,
  }) => {
    test.slow();
    await test.step("add a git submodule and bump its pointer with git", async () => {
      await addSubmoduleAndBumpItsPointer(testRepo);
    });

    const bumpCommit = (await testRepo.log("@-"))[0];
    const changeRow = graphFrame.locator(`#nodes > div[data-change-id^="${bumpCommit.change_id}"]`);
    const childFile = changeRow.locator('[data-role="changed-file"][data-path="child"]');
    const readmeFile = changeRow.locator('[data-role="changed-file"][data-path="README.md"]');

    await test.step("the changed-files list marks the submodule entry", async () => {
      await graphPaneHeader(scmView).getByRole("button", { name: "Show Changed Files" }).click();
      await expect(childFile).toBeVisible();
      await expect(childFile).toHaveText(/child\s*\(submodule\)/);
      await expect(childFile).toHaveAttribute("title", "Submodule diff unavailable");

      // A regular file of the same commit keeps its plain look plus its line delta.
      await expect(readmeFile).toBeVisible();
      await expect(readmeFile).toHaveText(/README\.md\s*\+1$/);
      await expect(readmeFile).toHaveAttribute("title", "Open diff");
    });

    await test.step("the context menu offers only the copy actions", async () => {
      await childFile.click({ button: "right" });
      const menu = graphFrame.locator("#file-context-menu");
      await expect(menu).toBeVisible();
      await expect(menu.locator("[data-action]")).toHaveText(["Copy Path", "Copy Relative Path"]);

      await menu.locator('[data-action="copyRelativePath"]').click();
      await expect(menu).toHaveCount(0);
      await expectClipboard(electronApp, "child");
    });

    await test.step("clicking the entry explains that the submodule diff is unavailable", async () => {
      await childFile.click();

      const toast = workbox
        .locator(".notifications-toasts .notification-list-item")
        .filter({ hasText: "Submodule diff unavailable" });
      await expect(toast).toBeVisible();

      // jj does not materialize gitlinks, so no (blank) diff editor may open.
      await expect(workbox.locator(".monaco-diff-editor")).toHaveCount(0);
      await expect(workbox.locator(".editor-group-container .tab").filter({ hasText: "child" })).toHaveCount(0);
    });

    await test.step("the Details view marks the submodule entry instead of showing line counts", async () => {
      await changeRow.locator('[data-role="change-id"]').click();
      await expect(changeRow).toHaveAttribute("data-selected");

      const detailsButton = graphPaneHeader(scmView).getByRole("button", {
        name: "Show Details of Selected Change",
      });
      await detailsButton.click();
      const detailsFrame = await findDetailsFrame(workbox);
      await expect(detailsFrame.locator(".detailsDescription")).toHaveText("super: bump submodule");

      const childDelta = detailsFrame.locator('[data-role="changed-file"][data-path="child"]');
      await expect(childDelta).toBeVisible();
      await expect(childDelta.locator(".detailsFileDetail")).toHaveText(["submodule"]);
      await expect(childDelta.locator(".detailsAdded, .detailsRemoved")).toHaveCount(0);

      const readmeDelta = detailsFrame.locator('[data-role="changed-file"][data-path="README.md"]');
      await expect(readmeDelta).toBeVisible();
      // The added-lines count is the entry's only detail.
      await expect(readmeDelta.locator(".detailsFileDetail")).toHaveText(["+1"]);
      await expect(readmeDelta.locator(".detailsRemoved")).toHaveCount(0);
    });
  });
});
