import { expect, test, type Page } from "@playwright/test";
import { emit, END, HOME, openApp, selectionRead, sourceOf } from "./helpers";

// The keys around blocks that need a browser: the arrows, clicks and
// focus. What a typed key does to the document is tested in vitest
// (src/editor/keys/markdown-keys.test.ts).

const editor = '[data-active-tab="true"] .ProseMirror';

/** The app with `markdown` opened from a file (a paste could leave an
 *  empty line around it), or an empty document to type in. */
async function open(page: Page, markdown = "") {
  // No ghost text: a suggestion arriving mid-flow, under load, moves the
  // caret and the selection these flows read.
  await openApp(page, {
    settings: { language: "en", enableCompletion: false },
  });
  if (!markdown) {
    await page.locator(editor).click();
    return;
  }
  const path = "/notes/keys.md";
  await page.evaluate(
    (files) =>
      ((window as unknown as Record<string, unknown>).__devFiles = files),
    { [path]: markdown },
  );
  await emit(page, "tauri://drag-drop", {
    paths: [path],
    position: { x: 0, y: 0 },
  });
  await expect(page.locator(`${editor} > *`).first()).toBeVisible();
  await expect(page.locator(editor)).not.toHaveText("");
}

test("the arrows leave a table that starts or ends the document from any cell", async ({
  page,
}) => {
  await open(page, "| a | b |\n| - | - |\n| c | d |");
  await page.locator(`${editor} td p`).first().click();
  await page.keyboard.press(END);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("below", { delay: 20 });
  await page.locator(`${editor} th p`).last().click();
  await page.keyboard.press(END);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.type("above", { delay: 20 });
  expect(await sourceOf(page)).toBe(
    "above\n\n| a | b |\n| - | - |\n| c | d |\n\nbelow",
  );
});

test("~~~ opens a code block, --- on the first line front matter, 1) a list; === stays text", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.type("---", { delay: 20 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("title: x", { delay: 20 });
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("1) one", { delay: 20 });
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("~~~py", { delay: 20 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("x = 1", { delay: 20 });
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.keyboard.type("=== and ~~gone~~", { delay: 20 });
  await expect(page.locator(`${editor} mark`)).toHaveCount(0);
  expect(await sourceOf(page)).toBe(
    "---\ntitle: x\n---\n\n1. one\n\n```py\nx = 1\n```\n\n\\=== and ~~gone~~",
  );
});

test("Tab and Shift+Tab in a paragraph leave the focus in the text", async ({
  page,
}) => {
  await open(page, "Some text\n");
  await page.locator(`${editor} p`).first().click();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator(editor)).toBeFocused();
  await page.keyboard.type("!", { delay: 20 });
  expect(await sourceOf(page)).toMatch(/!/);
});

test("Left steps one character onto inline HTML, as Right does", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.type("ab <b>XY</b> cd", { delay: 20 });
  // Back over "cd" and the space, onto "</b>": its source shows, the
  // caret after its ">".
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("!", { delay: 20 });
  // And one more: into the tag, not past "XY" and "<b>".
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("?", { delay: 20 });
  expect(await sourceOf(page)).toBe("ab <b>XY</?b>! cd");
});

test("one Right from before bold-italic is inside it, all its marks showing", async ({
  page,
}) => {
  await open(page, "ab ***XY*** cd\n");
  await page.locator(`${editor} p`).first().click();
  await selectionRead(page);
  await page.keyboard.press(HOME);
  await selectionRead(page);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("ArrowRight");
    await selectionRead(page);
  }
  await expect(page.locator(`${editor} .enclosure-delimiter`)).toHaveText([
    "*",
    "**",
    "**",
    "*",
  ]);
  await page.keyboard.press("ArrowRight");
  await selectionRead(page);
  await page.keyboard.type("!", { delay: 20 });
  expect(await sourceOf(page)).toBe("ab ***!XY*** cd");
});

test("clicking or typing in a heading keeps its Markdown hashes hidden", async ({
  page,
}) => {
  await open(page, "### 二、 民生保障类\n\n正文\n");
  await page.locator(`${editor} p`).click();
  await expect(page.locator(`${editor} .heading-marker`)).toHaveCount(0);

  await page.locator(`${editor} h3`).click();
  await selectionRead(page);
  await expect(page.locator(`${editor} .heading-marker`)).toHaveCount(0);
  await page.keyboard.type("新", { delay: 20 });
  await expect(page.locator(`${editor} .heading-marker`)).toHaveCount(0);
  expect(await sourceOf(page)).toContain("### 二、 民生保障类");
});

test("clicking an image keeps the picture instead of showing its Markdown", async ({
  page,
}) => {
  const src =
    "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyMDAiIGhlaWdodD0iMTAwIj48cmVjdCB3aWR0aD0iMjAwIiBoZWlnaHQ9IjEwMCIgZmlsbD0iIzhhYyIvPjwvc3ZnPg==";
  await open(page, `Before\n\n![chart](${src})\n\nAfter\n`);
  const img = page.locator(`${editor} .image-view img`);
  await expect(img).toBeVisible();
  await img.click();
  await expect(img).toBeVisible();
  await expect(page.locator(editor)).not.toContainText("![chart]");
  expect(await sourceOf(page)).toContain(`![chart](${src})`);
});

test("clicking inline code keeps its backticks hidden; typing or double-clicking shows them", async ({
  page,
}) => {
  await open(page, "Run `requirements.txt` now.\n");
  const code = page.locator(`${editor} .md-code-span`);
  const delimiters = page.locator(`${editor} .enclosure-delimiter`);
  await expect(code).toHaveText("requirements.txt");
  await code.click();
  await selectionRead(page);
  await expect(delimiters).toHaveCount(0);
  await expect(code).toHaveText("requirements.txt");
  // Typing in the code is an edit: its backticks come out.
  await page.keyboard.type("x", { delay: 20 });
  await expect(delimiters).toHaveText(["`", "`"]);
  expect(await sourceOf(page)).toMatch(/`require[^`]*txt`/);
  // A click elsewhere hides them again; a double click shows them.
  await page.locator(`${editor} p`).first().click();
  await expect(delimiters).toHaveCount(0);
  await code.dblclick();
  await expect(delimiters).toHaveText(["`", "`"]);
});

test("clicking bold text keeps its asterisks hidden until typing", async ({
  page,
}) => {
  await open(page, "plain **bold** words\n");
  const bold = page.locator(`${editor} strong`).first();
  const delimiters = page.locator(`${editor} .enclosure-delimiter`);
  await bold.click();
  await selectionRead(page);
  await expect(delimiters).toHaveCount(0);
  await page.keyboard.type("!", { delay: 20 });
  await expect(delimiters).toHaveText(["**", "**"]);
  expect(await sourceOf(page)).toMatch(/\*\*[^*]*![^*]*\*\*/);
});

test("a double click on a bold or italic word selects that word", async ({
  page,
}) => {
  // The second press can land on a delimiter or the next word once the
  // source shows; the word under the first press is used.
  await open(page, "plain **bold** and *it* here, **粗体文字**");
  const selected = () => page.evaluate(() => getSelection()?.toString());
  await page.locator(`${editor} strong`).first().dblclick();
  await expect.poll(selected).toBe("bold");
  await page.locator(`${editor} em`).dblclick();
  await expect.poll(selected).toBe("it");
  // Bold-italic is italic around bold: a double click at the word's edge,
  // between the two spans, still finds it in the inner one.
  await open(page, "edge ***world*** here");
  await page.locator(`${editor} em`).dblclick({ position: { x: 1, y: 8 } });
  await expect.poll(selected).toBe("world");
  await open(page, "plain **bold** and *it* here, **粗体文字**");
  // Chinese is cut into words, as a double click on plain text cuts it:
  // the first word, never a delimiter.
  await page
    .locator(`${editor} strong`)
    .nth(1)
    .dblclick({ position: { x: 4, y: 8 } });
  const word = await selected();
  expect(word).toMatch(/^粗/);
  expect("粗体文字".startsWith(word!)).toBe(true);
});

test("Backspace right after a link takes one character of its source, not the link", async ({
  page,
}) => {
  await open(page, "see [Moxie](https://a.com) end");
  await expect(page.locator(`${editor} a`)).toHaveCount(1);
  // The caret where ProseMirror puts it just after the link.
  await page.evaluate((sel) => {
    const pm = document.querySelector(sel) as HTMLElement & {
      pmViewDesc: {
        node: { firstChild: { child: (i: number) => { nodeSize: number } } };
        domFromPos: (
          pos: number,
          side: number,
        ) => { node: Node; offset: number };
      };
    };
    const paragraph = pm.pmViewDesc.node.firstChild;
    const after = 1 + paragraph.child(0).nodeSize + paragraph.child(1).nodeSize;
    const { node, offset } = pm.pmViewDesc.domFromPos(after, 0);
    pm.focus();
    getSelection()!.collapse(node, offset);
  }, editor);
  await selectionRead(page);
  await page.keyboard.press("Backspace");
  await expect(page.locator(editor)).toContainText("[Moxie](https://a.com end");
});

test("``` typed on a line of its own reads as a fence, not as code", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.type("```", { delay: 20 });
  const span = page.locator(`${editor} .md-code-span`);
  await expect(span).toHaveClass(/is-fence/);
  const look = await span.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  expect(look).toBe("rgba(0, 0, 0, 0)");
  await open(page);
  await page.keyboard.type("a `x`", { delay: 20 });
  await expect(page.locator(`${editor} .md-code-span`)).toHaveCount(1);
  await expect(page.locator(`${editor} .md-code-span`)).not.toHaveClass(
    /is-fence/,
  );
});

test("the split view's preview draws what the editor draws", async ({
  page,
}) => {
  await open(page, "> [!tip] Hint\n> body\n\nA %%secret%% line ^abc123\n");
  await emit(page, "menu-toggle-split-view");
  const preview = page.locator('[data-active-tab="true"] .split-preview');
  await expect(
    preview.locator("blockquote.md-alert-tip .md-alert-title"),
  ).toHaveText("Hint");
  await expect(preview.getByText("secret")).toBeHidden();
  await expect(preview.locator(".md-block-id")).toHaveText("^abc123");
});
