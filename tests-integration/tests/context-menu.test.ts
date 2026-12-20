import { test, expect } from "./base-test";
import type { Locator } from "@playwright/test";

// Right-clicks `locator` at a point of it that the menu with the given id does not cover, so
// that the click lands outside the menu wherever the menu was positioned.
async function rightClickOutsideMenu(locator: Locator, menuId: string): Promise<void> {
  const position = await locator.evaluate((el, menuId) => {
    const rect = el.getBoundingClientRect();
    for (let y = 1; y < rect.height; y += 2) {
      for (let x = 1; x < rect.width; x += 2) {
        const hit = document.elementFromPoint(rect.left + x, rect.top + y);
        if (hit && !hit.closest(`#${menuId}`)) {
          return { x, y };
        }
      }
    }
    return { x: rect.width / 2, y: rect.height / 2 };
  }, menuId);
  await locator.click({ button: "right", position });
}

test("right-clicking a change outside its open context menu only closes the menu", async ({ graphFrame, testRepo }) => {
  await testRepo.commitFile("a.txt", "content a", "A");
  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(3);
  const workingCopy = nodes.nth(0);
  const commitA = nodes.nth(1);
  const menu = graphFrame.locator("#context-menu");
  const changeIdA = commitA.locator('[data-role="change-id"]');

  // A right-click must not alter this selection.
  await workingCopy.click();
  await expect(workingCopy).toHaveAttribute("data-selected");

  await changeIdA.click({ button: "right" });
  await expect(menu).toBeVisible();

  // The right-click outside the menu neither moves the selection to the clicked change nor
  // opens that change's menu afresh. (A menu stays hidden until positioned, so a re-opened
  // one would count as not visible; it must be gone entirely.)
  await rightClickOutsideMenu(commitA, "context-menu");
  await expect(menu).toHaveCount(0);
  await expect(workingCopy).toHaveAttribute("data-selected");
  await expect(commitA).not.toHaveAttribute("data-selected");

  // Only the right-click that closed the menu is swallowed; the next one opens the menu as usual.
  await changeIdA.click({ button: "right" });
  await expect(menu).toBeVisible();
  await expect(workingCopy).toHaveAttribute("data-selected");
});

test("right-clicking a change outside an open pill menu only closes the menu", async ({ graphFrame, testRepo }) => {
  const commitAId = await testRepo.commitFile("a.txt", "content a", "A");
  await testRepo.jjCommand(["bookmark", "create", "my-bookmark", "-r", commitAId]);

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(3);
  const commitA = nodes.nth(1);
  const pill = commitA.locator('[data-bookmark="my-bookmark"]');
  await expect(pill).toBeVisible();

  await pill.click({ button: "right" });
  const pillMenu = graphFrame.locator("#pill-context-menu");
  await expect(pillMenu).toBeVisible();

  // The change under the right-click does not open its own menu either.
  await rightClickOutsideMenu(commitA, "pill-context-menu");
  await expect(pillMenu).toHaveCount(0);
  await expect(graphFrame.locator("#context-menu")).toHaveCount(0);
});

test("Copy Change ID copies the full change ID without the offset of a non-divergent change", async ({
  graphFrame,
  testRepo,
  electronApp,
}) => {
  const commitAId = await testRepo.commitFile("a.txt", "content a", "A");

  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(3);
  const commitA = nodes.nth(1);
  const menu = graphFrame.locator("#context-menu");

  await commitA.locator('[data-role="change-id"]').click({ button: "right" });
  await expect(menu).toBeVisible();
  await menu.locator('[data-action="copyId"]').click();
  await expect(menu).toHaveCount(0);

  // jj reports offset 0 for this non-divergent change; it is not part of the copied ID, like in
  // the Details view.
  await expect
    .poll(() =>
      electronApp.evaluate(({ clipboard }: { clipboard: { readText: () => string } }) => clipboard.readText()),
    )
    .toBe(commitAId);
});
