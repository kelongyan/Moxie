import { expect, test } from "@playwright/test";
import { emit, mockInvoke, openApp, pasteMarkdown } from "./helpers";

/**
 * The window bar's overflow menu, where the app draws the window frame: the
 * app's commands in groups, each opening beside the row that names it.
 */

test("each group opens its own list beside it", async ({ page }) => {
  await openApp(page, { settings: { language: "en" } });
  await page.locator(".window-bar-more").click();

  const groups = page.locator(".more-menu .app-menu-item");
  await expect(groups.first()).toContainText("New and open");

  // A group opens beside the row, with its own commands only.
  await page.getByRole("menuitem", { name: "New and open" }).hover();
  const list = page.locator(".app-menu-flyout");
  await expect(list.getByRole("menuitem", { name: /New Tab/ })).toBeVisible();
  await expect(list.getByRole("menuitem", { name: /Undo/ })).toHaveCount(0);

  // Another group replaces it on hover.
  await page.getByRole("menuitem", { name: "Edit" }).hover();
  await expect(list.getByRole("menuitem", { name: /Undo/ })).toBeVisible();

  // A row runs as any menu row does: View › Sidebar asks the backend.
  await mockInvoke(page, { trigger_menu_item: null });
  await page.getByRole("menuitem", { name: "View" }).hover();
  await list.getByRole("menuitemcheckbox", { name: "Sidebar" }).click();
  await expect(page.locator(".more-menu")).toHaveCount(0);
  const asked = await page.evaluate(
    () =>
      (window as unknown as { __devInvokeCalls?: { cmd: string }[] })
        .__devInvokeCalls ?? [],
  );
  expect(asked).toContainEqual(
    expect.objectContaining({ cmd: "trigger_menu_item" }),
  );
});

test("Edit › Undo and Redo take back a paste, from the menu and from the macOS menu", async ({
  page,
}) => {
  await openApp(page, { settings: { language: "en" } });
  const doc = page.locator('[data-active-tab="true"] .ProseMirror');
  const flyout = page.locator(".app-menu-flyout");
  await pasteMarkdown(page, "Pasted words");
  await expect(doc).toContainText("Pasted words");

  await page.locator(".window-bar-more").click();
  await page.getByRole("menuitem", { name: "Edit" }).hover();
  await flyout.getByRole("menuitem", { name: /Undo/ }).click();
  await expect(doc).not.toContainText("Pasted");

  await page.locator(".window-bar-more").click();
  await page.getByRole("menuitem", { name: "Edit" }).hover();
  await flyout.getByRole("menuitem", { name: /Redo/ }).click();
  await expect(doc).toContainText("Pasted words");

  // The macOS menu bar's items arrive as events.
  await doc.focus();
  await emit(page, "menu-undo");
  await expect(doc).not.toContainText("Pasted");
  await emit(page, "menu-redo");
  await expect(doc).toContainText("Pasted words");
});
