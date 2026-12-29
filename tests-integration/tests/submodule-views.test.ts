import { test as base, expect, findDetailsFrame, newTestRepo } from "./base-test";
import { execFile } from "child_process";
import { promisify } from "util";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// Like submodule.test.ts, which covers the SCM view: jj has no submodule support, so a git
// submodule is set up through git in a colocated repository. jj imports the git commits on its
// next run and lists a submodule pointer change as a single entry that looks like a modified
// file.

const execFileAsync = promisify(execFile);

// git >= 2.38 refuses `submodule add`/`submodule update` with a local path unless the file
// protocol is allowed explicitly. The identity flags keep commits working on machines without
// a configured git user.
const GIT_CONFIG_ARGS = [
  "-c",
  "protocol.file.allow=always",
  "-c",
  "user.name=test",
  "-c",
  "user.email=test@example.com",
];

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", [...GIT_CONFIG_ARGS, ...args], { cwd });
}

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

test.describe("with showChangedFiles enabled", () => {
  test.use({ customSettings: { "jjx.showChangedFiles": true } });

  test("git submodule entries are marked in the graph changed-files list and the Details view", async ({
    testRepo,
    graphFrame,
    scmView,
    workbox,
    electronApp,
  }) => {
    test.slow();
    const superPath = testRepo.repoPath;
    const childPath = path.join(path.dirname(superPath), "child");

    await test.step("add a git submodule and bump its pointer with git", async () => {
      await fs.promises.mkdir(childPath, { recursive: true });
      await git(childPath, ["init", "-q"]);
      await fs.promises.writeFile(path.join(childPath, "file.txt"), "v1\n");
      await git(childPath, ["add", "."]);
      await git(childPath, ["commit", "-q", "-m", "child: v1"]);

      // The superproject needs an initial commit before a submodule can be added.
      await git(superPath, ["checkout", "-q", "-b", "main"]);
      await fs.promises.writeFile(path.join(superPath, "README.md"), "hi\n");
      await git(superPath, ["add", "."]);
      await git(superPath, ["commit", "-q", "-m", "super: initial"]);
      await git(superPath, ["submodule", "add", "-q", "../child", "child"]);
      await git(superPath, ["commit", "-q", "-m", "super: add submodule"]);

      // Bump the submodule pointer alongside a regular file change in the same commit.
      await fs.promises.appendFile(path.join(childPath, "file.txt"), "v2\n");
      await git(childPath, ["commit", "-q", "-a", "-m", "child: v2"]);
      await git(superPath, ["submodule", "update", "-q", "--remote", "child"]);
      await fs.promises.appendFile(path.join(superPath, "README.md"), "more\n");
      await git(superPath, ["add", "."]);
      await git(superPath, ["commit", "-q", "-m", "super: bump submodule"]);

      // Any jj command imports the git commits.
      await testRepo.jjCommand(["status"]);
      const summary = await testRepo.jjCommand(["diff", "-r", "@-", "--summary"]);
      expect(summary.stdout.trim().split("\n").sort()).toEqual(["M README.md", "M child"]);
    });

    const bumpCommit = (await testRepo.log("@-"))[0];
    const changeRow = graphFrame.locator(`#nodes > div[data-change-id^="${bumpCommit.change_id}"]`);
    const childFile = changeRow.locator('[data-role="changed-file"][data-path="child"]');
    const readmeFile = changeRow.locator('[data-role="changed-file"][data-path="README.md"]');

    await test.step("the changed-files list marks the submodule entry", async () => {
      await expect(childFile).toBeVisible();
      await expect(childFile).toHaveText(/child\s*\(submodule\)/);
      await expect(childFile).toHaveAttribute("title", "Submodule diff unavailable");

      // A regular file of the same commit keeps its plain look.
      await expect(readmeFile).toBeVisible();
      await expect(readmeFile).toHaveText(/README\.md$/);
      await expect(readmeFile).toHaveAttribute("title", "Open diff");
    });

    await test.step("the context menu offers only the copy actions", async () => {
      await childFile.click({ button: "right" });
      const menu = graphFrame.locator("#file-context-menu");
      await expect(menu).toBeVisible();
      await expect(menu.locator("[data-action]")).toHaveText(["Copy Path", "Copy Relative Path"]);

      await menu.locator('[data-action="copyRelativePath"]').click();
      await expect(menu).toHaveCount(0);
      await expect
        .poll(() =>
          electronApp.evaluate(({ clipboard }: { clipboard: { readText(): () => string } }) => clipboard.readText()),
        )
        .toBe("child");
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

      const detailsButton = scmView
        .locator(".pane-header", { hasText: "JJ Graph" })
        .first()
        .getByRole("button", { name: "Show Details of Selected Change" });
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
