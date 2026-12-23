import { expect, test } from "@playwright/test";
import { emit, mockInvoke, openApp, pasteMarkdown } from "./helpers";

/**
 * The window bar's app menu: a compact Textus-style cascade. Top-level menus
 * stay in the first column and their submenus open beside the row.
 */

test("opens a compact cascade from the window bar's start", async ({
  page,
}) => {
  await openApp(page, { settings: { language: "en" } });
  const trigger = page.locator(".window-bar-more");
  const triggerBox = await trigger.boundingBox();
  const toggleBox = await page
    .locator(".window-bar-sidebar-toggle")
    .boundingBox();
  expect(triggerBox).not.toBeNull();
  expect(toggleBox).not.toBeNull();
  expect(triggerBox!.x + triggerBox!.width).toBeLessThanOrEqual(toggleBox!.x);

  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const menu = page.locator(".app-menu");
  const root = menu.locator(":scope > .app-menu-list");
  await expect(root).toBeVisible();
  await expect(root).toHaveClass(/floating-surface/);
  await expect(page.locator(".more-menu, .more-menu-input")).toHaveCount(0);
  await expect(root.locator(".app-menu-heading")).toHaveCount(0);

  // Top-level entries stay in one compact column, not a wide command card.
  for (const name of [/^File$/, /^Edit$/, /^Format$/, /^View$/, /^Settings/]) {
    await expect(root.getByRole("menuitem", { name })).toBeVisible();
  }
  await expect(root.getByRole("menuitem", { name: /^Exit/ })).toBeVisible();
  await expect(root.getByRole("menuitem", { name: /New Tab/ })).toHaveCount(0);
  expect((await root.boundingBox())!.width).toBeLessThan(280);

  // A top-level row opens its submenu beside the first column.
  const file = root.getByRole("menuitem", { name: "File", exact: true });
  await file.hover();
  await expect(page.getByRole("menuitem", { name: /New Tab/ })).toBeVisible();
  const rootBox = (await root.boundingBox())!;
  const flyout = page.locator(".app-menu-flyout");
  await expect(flyout).toHaveCount(1);
  const flyoutBox = (await flyout.boundingBox())!;
  expect(flyoutBox.x).toBeGreaterThanOrEqual(rootBox.x + rootBox.width - 1);

  // Moving along the first column swaps the flyout instead of stacking cards.
  await root.getByRole("menuitem", { name: "Format", exact: true }).hover();
  await expect(page.getByRole("menuitem", { name: /Heading 1/ })).toBeVisible();
  await expect(flyout).toHaveCount(1);

  // A row in a flyout runs as any menu row does: View › Sidebar asks the
  // backend and closes the menu.
  await mockInvoke(page, { trigger_menu_item: null });
  await root.getByRole("menuitem", { name: "View", exact: true }).hover();
  const sidebar = page.getByRole("menuitemcheckbox", { name: "Sidebar" });
  await expect(sidebar).toBeVisible();
  await sidebar.click();
  await expect(menu).toHaveCount(0);
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  const asked = await page.evaluate(
    () =>
      (window as unknown as { __devInvokeCalls?: { cmd: string }[] })
        .__devInvokeCalls ?? [],
  );
  expect(asked).toContainEqual(
    expect.objectContaining({ cmd: "trigger_menu_item" }),
  );
});

test("the arrow keys walk the cascade, and Escape closes one level at a time", async ({
  page,
}) => {
  await openApp(page, { settings: { language: "en" } });
  const tabs = page.locator(".tab-pill");
  const before = await tabs.count();
  const trigger = page.locator(".window-bar-more");

  await trigger.focus();
  await page.keyboard.press("Enter");
  const root = page.locator(".app-menu > .app-menu-list");
  const file = root.getByRole("menuitem", { name: "File", exact: true });
  await expect(file).toBeFocused();

  await page.keyboard.press("ArrowRight");
  const newTab = page.getByRole("menuitem", { name: /New Tab/ });
  await expect(newTab).toBeFocused();

  // Escape folds the submenu first and keeps the cascade open.
  await page.keyboard.press("Escape");
  await expect(file).toBeFocused();
  await expect(page.locator(".app-menu-flyout")).toHaveCount(0);
  await expect(root).toBeVisible();

  // A second Escape closes the menu and restores the trigger.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // Enter runs the focused command.
  await trigger.click();
  await expect(file).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(newTab).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tabs).toHaveCount(before + 1);
  await expect(trigger).toBeFocused();
});

test("Edit › Undo and Redo take back a paste, from the menu and from the macOS menu", async ({
  page,
}) => {
  await openApp(page, { settings: { language: "en" } });
  const doc = page.locator('[data-active-tab="true"] .ProseMirror');
  const trigger = page.locator(".window-bar-more");
  await pasteMarkdown(page, "Pasted words");
  await expect(doc).toContainText("Pasted words");

  await trigger.click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await page.getByRole("menuitem", { name: /Undo/ }).click();
  await expect(doc).not.toContainText("Pasted");

  await trigger.click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await page.getByRole("menuitem", { name: /Redo/ }).click();
  await expect(doc).toContainText("Pasted words");

  // The macOS menu bar's items arrive as events.
  await doc.focus();
  await emit(page, "menu-undo");
  await expect(doc).not.toContainText("Pasted");
  await emit(page, "menu-redo");
  await expect(doc).toContainText("Pasted words");
});
