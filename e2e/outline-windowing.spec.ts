import { expect, test } from "@playwright/test";
import { emit, openApp, pasteMarkdown } from "./helpers";

test("a 5,000-heading outline mounts only a window of rows and still jumps to the end", async ({
  page,
}) => {
  await openApp(page, { settings: { language: "en" } });
  const doc = Array.from(
    { length: 5000 },
    (_, i) => `## Heading ${i + 1}\n\nText under heading ${i + 1}.`,
  ).join("\n\n");
  await pasteMarkdown(page, doc);
  await emit(page, "menu-toggle-sidebar");
  await page.getByRole("button", { name: "Outline" }).click();

  const tree = page.getByRole("tree", { name: "Outline" });
  const mounted = tree.locator('[role="treeitem"]');
  // Windowed: far fewer than all 5,000 headings in the DOM.
  await expect.poll(() => mounted.count()).toBeLessThan(150);
  await expect(
    tree.getByRole("treeitem", { name: "Heading 1", exact: true }),
  ).toBeVisible();

  // End scrolls the window to the bottom and focuses the last heading.
  await tree.getByRole("treeitem", { name: "Heading 1", exact: true }).focus();
  await page.keyboard.press("End");
  const last = tree.getByRole("treeitem", {
    name: "Heading 5000",
    exact: true,
  });
  await expect(last).toBeFocused();
  await expect(mounted).toHaveCount(await mounted.count());
  expect(await mounted.count()).toBeLessThan(150);

  // Clicking the last heading scrolls the document to it.
  await last.click();
  const target = page
    .locator('[data-active-tab="true"] .ProseMirror')
    .getByRole("heading", { name: "Heading 5000", exact: true });
  await expect(target).toBeInViewport({ timeout: 10_000 });
});
