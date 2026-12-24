import { expect, test, type Page } from "@playwright/test";
import { dropPaths, emit, openApp } from "./helpers";

const FILES: Record<string, string> = {
  "/notes/single.md": "# Single\n\n## Section one\n",
  "/notes/sibling.md": "# Sibling",
  "/notes/folder/opened.md": "# Opened\n\n## Inside",
};

async function openDisk(page: Page) {
  await page.addInitScript((files) => {
    (window as unknown as { __devFs: unknown }).__devFs = files;
  }, FILES);
}

async function openSingleFile(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { __devFiles: Record<string, string> }).__devFiles = {
      "/notes/single.md": "# Single\n\n## Section one\n",
    };
  });
  await emit(page, "menu-open-recent", "/notes/single.md");
  await expect(page.locator(".tab-pill-active .tab-pill-title")).toHaveText(
    "single.md",
  );
}

const tabs = (page: Page) => page.locator(".sidebar .sidebar-tab");
const filesButton = (page: Page) =>
  page.locator(".sidebar").getByRole("button", { name: "Files" });
const outlineButton = (page: Page) =>
  page.locator(".sidebar").getByRole("button", { name: "Outline" });

test("a single opened file shows only Outline in the sidebar", async ({
  page,
}) => {
  await openDisk(page);
  await openApp(page, { settings: { language: "en" } });
  await openSingleFile(page);
  await emit(page, "menu-toggle-sidebar");

  await expect(tabs(page)).toHaveCount(1);
  await expect(outlineButton(page)).toHaveClass(/sidebar-tab-active/);
  await expect(
    page.locator(".sidebar").getByRole("button", { name: "Files" }),
  ).toHaveCount(0);
  await expect(
    page.locator(".sidebar").getByRole("tree", { name: "Files" }),
  ).toHaveCount(0);
  await expect(page.locator(".outline-row .tree-label")).toHaveText([
    "Single",
    "Section one",
  ]);
  // A lone tab keeps a compact button at the sidebar's start, not stretched
  // across the sidebar with its icon centred.
  const boxes = await page.evaluate(() => {
    const header = document.querySelector(".sidebar-header")!;
    const button = document.querySelector(".sidebar-tab")!;
    return {
      header: header.getBoundingClientRect(),
      button: button.getBoundingClientRect(),
    };
  });
  expect(boxes.button.width).toBeLessThan(boxes.header.width / 3);
  expect(boxes.button.left - boxes.header.left).toBeLessThan(20);
});

test("opening or dropping a folder brings back Files and closing it returns to Outline", async ({
  page,
}) => {
  await openDisk(page);
  await openApp(page, { settings: { language: "en" } });
  await openSingleFile(page);
  await emit(page, "menu-toggle-sidebar");
  await expect(outlineButton(page)).toHaveClass(/sidebar-tab-active/);

  await page.evaluate(() => {
    (window as unknown as { __devPickFolder: string }).__devPickFolder =
      "/notes/folder";
  });
  await emit(page, "menu-open-folder");
  await expect(tabs(page)).toHaveCount(2);
  await expect(filesButton(page)).toHaveClass(/sidebar-tab-active/);
  await expect(
    page.locator(".sidebar .tree-row", { hasText: "opened.md" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Close Project" }).click();
  await expect(tabs(page)).toHaveCount(1);
  await expect(outlineButton(page)).toHaveClass(/sidebar-tab-active/);

  await page.evaluate(() => {
    (window as unknown as { __devFs: Record<string, string> }).__devFs[
      "/notes/single.md"
    ] = "# Single\n";
  });
  await dropPaths(page, ["/notes"]);
  await expect(tabs(page)).toHaveCount(2);
  await expect(filesButton(page)).toHaveClass(/sidebar-tab-active/);
  await expect(
    page.locator(".sidebar .tree-row", { hasText: "sibling.md" }),
  ).toBeVisible();
});
