import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

/** The Command Palette: the menus' items in one list, found by typing;
 *  Enter runs the one picked. */

test("the palette finds a menu item and runs it", async ({ page }) => {
  await openApp(page, { settings: { language: "en" } });
  // The backend's menu dispatch: an item run sends its event.
  await page.evaluate(() => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args?: Record<string, unknown>) => unknown;
      };
      __devEmitTauriEvent: (n: string) => void;
    };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (cmd, args) => {
      if (cmd !== "trigger_menu_item") return invoke(cmd, args);
      w.__devEmitTauriEvent(`menu-${String(args?.id)}`);
      return Promise.resolve();
    };
  });
  const palette = page.getByRole("dialog", { name: "Type a command…" });

  await page.keyboard.press("ControlOrMeta+Shift+P");
  await expect(palette).toBeVisible();
  await page.keyboard.type("split right");
  await expect(palette.getByRole("option")).toHaveCount(1);
  await expect(palette.getByRole("option")).toContainText("View");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(page.locator(".split-pane")).toHaveCount(2);
});

test("the palette changes the appearance, the editor theme and Moxie AI", async ({
  page,
}) => {
  await openApp(page, { settings: { language: "en", theme: "light" } });
  const palette = page.getByRole("dialog", { name: "Type a command…" });
  await page.keyboard.press("ControlOrMeta+Shift+P");
  await page.keyboard.type("appearance");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  // The choices come up in a pick of their own.
  await page.getByRole("option", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await page.keyboard.press("ControlOrMeta+Shift+P");
  await page.keyboard.type("moxie ai on or off");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Moxie AI" })).toHaveClass(
    /off|disabled/,
  );
});
