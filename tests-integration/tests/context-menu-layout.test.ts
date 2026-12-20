import { test, expect, shrinkJJGraphView, widenSidebar } from "./base-test";
import type { Locator } from "@playwright/test";

// Number of distinct left edges among the menu's entries, i.e. the columns they flow into.
function columns(menu: Locator): Promise<number> {
  return menu.evaluate((el) => {
    const lefts = Array.from(el.querySelectorAll(":scope > [data-action]")).map((entry) =>
      Math.round(entry.getBoundingClientRect().left),
    );
    return new Set(lefts).size;
  });
}

test("context menu flows into columns when the graph view is shorter than the menu", async ({
  graphFrame,
  workbox,
  testRepo,
}) => {
  test.slow();
  await testRepo.commitFile("a.txt", "content a", "A");
  const nodes = graphFrame.locator("#nodes > div");
  await expect(nodes).toHaveCount(3);
  const node = nodes.nth(1);
  const menu = graphFrame.locator("#context-menu");

  await node.click({ button: "right" });
  await expect(menu).toBeVisible();
  await expect(menu).not.toHaveCSS("left", "-9999px");
  expect(await columns(menu)).toBe(1);
  const singleColumnHeight = (await menu.boundingBox())!.height;
  await workbox.keyboard.press("Escape");
  await expect(menu).not.toBeVisible();

  // A view too short for the menu, but wide enough for the columns.
  await widenSidebar(workbox, 300);
  await shrinkJJGraphView(workbox, 260);
  const viewport = await graphFrame.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
  expect(viewport.height).toBeLessThan(singleColumnHeight);

  await node.click({ button: "right" });
  await expect(menu).toBeVisible();
  await expect(menu).not.toHaveCSS("left", "-9999px");
  expect(await columns(menu)).toBeGreaterThan(1);
  const menuBounds = await menu.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { right: rect.right, bottom: rect.bottom };
  });
  expect(menuBounds.right).toBeLessThanOrEqual(viewport.width - 10);
  expect(menuBounds.bottom).toBeLessThanOrEqual(viewport.height - 10);

  // The lowermost entry is reachable.
  await menu.locator('[data-action="abandon"]').click();
  const dialog = workbox.locator(".monaco-dialog-box");
  await expect(dialog).toContainText("Are you sure you want to abandon change");
  await workbox.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
});
