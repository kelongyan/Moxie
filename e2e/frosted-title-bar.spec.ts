import { expect, test, type Page } from "@playwright/test";
import { changeSettings, openApp } from "./helpers";

const sidebarToggle = '.window-bar [aria-label="Sidebar"]';
const sidebar = ".sidebar";

async function surfaces(page: Page) {
  return page.evaluate(() => {
    const bar = document.querySelector(".window-bar")!;
    const tabs = document.querySelector(".window-bar-tabs")!;
    const strip = getComputedStyle(bar, "::before");
    return {
      bar: getComputedStyle(bar).backgroundColor,
      barImage: getComputedStyle(bar).backgroundImage,
      tabs: getComputedStyle(tabs).backgroundColor,
      strip: strip.backgroundColor,
      stripBorder: strip.borderRightColor,
      glass: getComputedStyle(document.querySelector(".window-bar-glass")!)
        .display,
    };
  });
}

test("frosting the title bar covers the sidebar strip and tabs as one surface", async ({
  page,
}) => {
  await openApp(page, { settings: { language: "en" } });
  await page.locator(sidebarToggle).click();
  await expect(page.locator(sidebar)).not.toHaveClass(/sidebar-collapsed/);

  const opaque = await surfaces(page);
  expect(opaque.tabs).toBe(opaque.bar);
  expect(opaque.strip).not.toBe(opaque.bar);
  expect(opaque.glass).toBe("none");
  expect(opaque.barImage).toBe("none");

  await changeSettings(page, { frostedTitleBar: true });
  await expect(page.locator("html")).toHaveAttribute(
    "data-frosted-title-bar",
    "",
  );
  const frosted = await surfaces(page);
  expect(frosted.tabs).toBe("rgba(0, 0, 0, 0)");
  expect(frosted.strip).toBe("rgba(0, 0, 0, 0)");
  expect(frosted.stripBorder).toBe("rgba(0, 0, 0, 0)");
  expect(frosted.glass).toBe("block");
  expect(frosted.barImage).toContain("linear-gradient");

  await changeSettings(page, { frostedTitleBar: false });
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-frosted-title-bar",
  );
  const restored = await surfaces(page);
  expect(restored.tabs).toBe(opaque.tabs);
  expect(restored.strip).toBe(opaque.strip);
  expect(restored.glass).toBe("none");
});
