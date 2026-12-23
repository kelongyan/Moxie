import { expect, test, type Page } from "@playwright/test";
import { openApp, pasteMarkdown, sourceOf } from "./helpers";

// A single click on rendered rich content keeps it rendered, as in
// Typora's rich-text view; an explicit edit (typing, a double click, the
// keyboard) shows the Markdown source.

const editor = '[data-active-tab="true"] .ProseMirror';

async function open(page: Page, markdown: string) {
  await openApp(page, { settings: { language: "en" } });
  await pasteMarkdown(page, markdown);
}

test("inline and block formulas stay drawn on a click and show their source on a double click", async ({
  page,
}) => {
  await open(
    page,
    "Energy $E=mc^2$ here.\n\n$$\ne^{ix} = \\cos x + i\\sin x\n$$\n\nEnd.\n",
  );
  const inline = page.locator(`${editor} .math-inline-rendered`);
  const block = page.locator(`${editor} .math-block-rendered`);
  await expect(inline.locator(".katex")).toHaveCount(1);
  await expect(block.locator(".katex")).toHaveCount(1);

  // The inline KaTeX box's centre can fall between its glyphs, so the mouse
  // goes to its own coordinates rather than Playwright's actionability hit test.
  const box = (await inline.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.click(x, y);
  await expect(inline).toHaveCount(1);
  await expect(page.locator(`${editor} .enclosure-delimiter`)).toHaveCount(0);

  // A double click opens its source.
  await page.mouse.dblclick(x, y);
  await expect(inline).toHaveCount(0);
  await expect(page.locator(`${editor} .enclosure-delimiter`)).toHaveText([
    "$",
    "$",
  ]);

  await block.click();
  await expect(block).toHaveCount(1);
  await block.dblclick();
  await expect(block).toHaveCount(0);
  await expect(page.locator(`${editor} .math-block-revealed`)).toHaveCount(1);
  await expect(page.locator(".math-float-preview")).toBeVisible();

  const source = await sourceOf(page);
  expect(source).toContain("$E=mc^2$");
  expect(source).toContain("e^{ix}");
});

test("a callout stays styled on a click and shows its marker on a double click", async ({
  page,
}) => {
  await open(page, "Intro.\n\n> [!NOTE]\n> Useful information.\n\nEnd.");
  const callout = page.locator(`${editor} blockquote.md-alert`);
  const title = callout.locator(".md-alert-title");
  await expect(title).toBeVisible();
  await expect(callout).not.toContainText("[!NOTE]", { useInnerText: true });

  await title.click();
  await expect(title).toBeVisible();
  await expect(callout).not.toContainText("[!NOTE]", { useInnerText: true });
  // The caret landed in the body, ready to type without revealing the marker.
  await page.keyboard.type("Very ", { delay: 20 });
  await expect(callout).toContainText("Very Useful information.");
  await expect(callout).not.toContainText("[!NOTE]", { useInnerText: true });

  await title.dblclick();
  await expect(callout).toContainText("[!NOTE]", { useInnerText: true });
  await expect(page.locator(`${editor} .md-alert-title`)).toHaveCount(0);
});

test("an emoji stays drawn on a click and shows its shortcode on a double click", async ({
  page,
}) => {
  await open(page, "Ship it :rocket: today.");
  const emoji = page.locator(`${editor} .md-emoji`);
  await expect(emoji).toHaveText("🚀");
  await emoji.click();
  await expect(emoji).toHaveText("🚀");
  await expect(page.locator(`${editor} .md-emoji-source`)).toHaveCount(1);

  await emoji.dblclick();
  await expect(page.locator(`${editor} .md-emoji`)).toHaveCount(0);
  await expect(page.locator(`${editor} p`)).toContainText(":rocket:", {
    useInnerText: true,
  });
});

test("a diagram stays drawn on a click and shows its source on a double click", async ({
  page,
}) => {
  await open(page, "```mermaid\ngraph TD\n  A-->B\n```\n\nEnd.");
  const preview = page.locator(`${editor} .mermaid-preview`);
  await expect(preview.locator("svg")).toHaveCount(1, { timeout: 10_000 });
  await preview.click();
  await expect(preview.locator("svg")).toHaveCount(1);
  await expect(page.locator(`${editor} .mermaid-source-hidden`)).toHaveCount(1);

  await preview.dblclick();
  await expect(preview).toHaveCount(0);
  await expect(page.locator(`${editor} .mermaid-source-hidden`)).toHaveCount(0);
  expect(await sourceOf(page)).toContain("graph TD");
});
