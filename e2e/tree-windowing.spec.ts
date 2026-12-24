import { expect, test } from "@playwright/test";
import { emit, openApp } from "./helpers";

test("a folder with 5,000 files mounts a window of rows and still opens a file", async ({
  page,
}) => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 5000; i++) {
    const name = `note-${String(i).padStart(4, "0")}.md`;
    files[`/big/${name}`] = `# Note ${i}\n\nBody of note ${i}.`;
  }
  await page.addInitScript((fs) => {
    const w = window as unknown as Record<string, unknown>;
    w.__devFs = fs;
    w.__devPickFolder = "/big";
  }, files);
  await openApp(page, { settings: { language: "en" } });
  await emit(page, "menu-open-folder");
  await expect(page.locator(".sidebar .tree-root-label")).toHaveText("big");
  const rows = page.locator(".sidebar .tree-main .tree-row");
  await expect.poll(() => rows.count()).toBeLessThan(200);
  expect(await rows.count()).toBeGreaterThan(30);

  // Scroll the sidebar body to the middle and click a file far down the list.
  await page.locator(".sidebar-body").evaluate((el) => {
    el.scrollTop = el.scrollHeight / 2;
  });
  const target = page.locator(".sidebar .tree-main .tree-row", {
    hasText: "note-2500.md",
  });
  await expect(target).toBeVisible();
  await target.click();
  await expect(
    page.locator('[data-active-tab="true"] .ProseMirror'),
  ).toContainText("Note 2500");
});
