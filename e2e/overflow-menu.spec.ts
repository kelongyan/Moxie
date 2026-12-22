import { expect, test } from "@playwright/test";
import { emit, mockInvoke, openApp, pasteMarkdown } from "./helpers";

/**
 * The window bar's menu: one card of grouped commands with a search box,
 * submenus opening inline under their row.
 */

test("shows every group in one card and opens submenus inline", async ({
  page,
}) => {
  await openApp(page, { settings: { language: "en" } });
  const more = page.locator(".window-bar-more");
  // The button leads the row, left of the sidebar's toggle, on the same line.
  const moreBox = await more.boundingBox();
  const toggleBox = await page
    .locator(".window-bar-sidebar-toggle")
    .boundingBox();
  expect(moreBox).not.toBeNull();
  expect(toggleBox).not.toBeNull();
  expect(moreBox!.x + moreBox!.width).toBeLessThanOrEqual(toggleBox!.x);
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".more-menu")).toBeVisible();
  await expect(page.locator(".more-menu")).toHaveClass(/floating-surface/);
  // The card hangs from the button, its left edge aligned with the button's.
  await expect
    .poll(async () => {
      const box = await page.locator(".more-menu").boundingBox();
      return box ? Math.abs(box.x - moreBox!.x) : Infinity;
    })
    .toBeLessThanOrEqual(1);

  // The groups stand in the card itself, not behind another click.
  await expect(page.locator(".app-menu-heading").first()).toHaveText(
    "New and open",
  );
  await expect(page.getByRole("menuitem", { name: /New Tab/ })).toBeVisible();

  // A submenu opens in place under its row, and closes again.
  const format = page.getByRole("menuitem", { name: "Format" });
  await expect(format).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("menuitem", { name: "Heading 1" })).toHaveCount(
    0,
  );
  await format.click();
  await expect(format).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("menuitem", { name: "Heading 1" })).toBeVisible();
  await format.click();
  await expect(page.getByRole("menuitem", { name: "Heading 1" })).toHaveCount(
    0,
  );

  // A row runs as any menu row does: View › Sidebar asks the backend.
  await mockInvoke(page, { trigger_menu_item: null });
  await page.getByRole("menuitemcheckbox", { name: "Sidebar" }).click();
  await expect(page.locator(".more-menu")).toHaveCount(0);
  await expect(more).toHaveAttribute("aria-expanded", "false");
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
  await pasteMarkdown(page, "Pasted words");
  await expect(doc).toContainText("Pasted words");

  await page.locator(".window-bar-more").click();
  await page.getByRole("menuitem", { name: /Undo/ }).click();
  await expect(doc).not.toContainText("Pasted");

  await page.locator(".window-bar-more").click();
  await page.getByRole("menuitem", { name: /Redo/ }).click();
  await expect(doc).toContainText("Pasted words");

  // The macOS menu bar's items arrive as events.
  await doc.focus();
  await emit(page, "menu-undo");
  await expect(doc).not.toContainText("Pasted");
  await emit(page, "menu-redo");
  await expect(doc).toContainText("Pasted words");
});

test("search finds a command, walks the matches and runs one", async ({
  page,
}) => {
  await openApp(page, { settings: { language: "en" } });
  const doc = page.locator('[data-active-tab="true"] .ProseMirror');
  await pasteMarkdown(page, "Pasted words");
  await expect(doc).toContainText("Pasted words");

  await page.locator(".window-bar-more").click();
  const input = page.locator(".more-menu-input");
  await expect(input).toBeFocused();
  await input.fill("undo");
  await expect(page.locator(".more-menu-item")).toHaveCount(1);
  await expect(page.locator(".more-menu-item")).toContainText("Undo");
  await page.keyboard.press("Enter");
  await expect(doc).not.toContainText("Pasted");

  // Arrow keys move the active row while typing stays in the box.
  await page.locator(".window-bar-more").click();
  await input.fill("save");
  const rows = page.locator(".more-menu-item");
  await expect(rows.first()).toContainText("Save");
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toHaveAttribute("data-active", "true");

  // Clear puts the groups back; nonsense shows the empty state.
  await page.locator(".more-menu-clear").click();
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await expect(page.locator(".app-menu-heading").first()).toHaveText(
    "New and open",
  );
  await input.fill("zzzz");
  await expect(page.locator(".more-menu-empty")).toContainText(
    "No matching commands",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator(".more-menu")).toHaveCount(0);
});
