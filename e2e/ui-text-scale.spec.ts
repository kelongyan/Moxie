import { expect, test, type Page } from "@playwright/test";
import { emit, openApp, pasteMarkdown, SAMPLE_DOC } from "./helpers";

// Interface Scale scales the app's bars, buttons, icons, spacing and text
// together, and leaves the document's typography alone. Window width
// alone never enlarges the interface.

async function fontSize(page: Page, selector: string): Promise<number> {
  return page
    .locator(selector)
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
}

async function box(page: Page, selector: string) {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`${selector} isn't shown`);
  return b;
}

async function sizes(page: Page) {
  return {
    bar: (await box(page, ".window-bar")).height,
    barButton: (await box(page, ".window-bar-sidebar-toggle")).width,
    tabIcon: (await box(page, ".sidebar-tab svg")).width,
    actionIcon: (await box(page, ".window-bar-action svg")).width,
    tabTitle: await fontSize(page, ".tab-pill"),
    wordCount: await fontSize(page, ".word-count"),
    outline: await fontSize(page, ".sidebar .outline-row .tree-label"),
    composer: await fontSize(page, ".agent-panel-view textarea"),
    tab: await fontSize(page, ".tab-pill-title"),
    document: await fontSize(page, '[data-active-tab="true"] .milkdown p'),
  };
}

test("Interface Scale scales the bar, icons, panels and UI text together, not the document", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openApp(page, {
    settings: { language: "en" },
    storage: { "moxie-sidebar-open": "1", "moxie-agent-panel-open": "1" },
  });
  await pasteMarkdown(page, SAMPLE_DOC);
  // A second tab, for the tab bar.
  await emit(page, "menu-new-file");
  await page.locator(".tab-pill").first().click();
  await page.getByRole("button", { name: "Outline" }).click();
  await expect(page.locator(".sidebar .outline-row").first()).toBeVisible();
  const before = await sizes(page);

  await emit(page, "menu-open-settings");
  const panel = page.getByRole("dialog", { name: "Settings" });
  await panel.getByRole("button", { name: "Editor & Appearance" }).click();
  await panel.getByRole("combobox", { name: "Interface scale" }).click();
  await page.getByRole("option", { name: "125%" }).click();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  const after = await sizes(page);
  expect(after.outline).toBeCloseTo(before.outline * 1.25, 1);
  expect(after.composer).toBeCloseTo(before.composer * 1.25, 1);
  expect(after.tab).toBeCloseTo(before.tab * 1.25, 1);
  expect(after.bar).toBeCloseTo(before.bar * 1.25, 0);
  expect(after.barButton).toBeCloseTo(before.barButton * 1.25, 0);
  expect(after.tabIcon).toBeCloseTo(before.tabIcon * 1.25, 0);
  expect(after.actionIcon).toBeCloseTo(before.actionIcon * 1.25, 0);
  expect(after.tabTitle).toBeCloseTo(before.tabTitle * 1.25, 1);
  expect(after.document).toBe(before.document);
});

test("a wider window never enlarges the bar, tabs, icons or fonts on its own", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1040 });
  await openApp(page, {
    settings: { language: "en", uiTextScale: 1, zoom: 1 },
    storage: { "moxie-sidebar-open": "1" },
  });
  await pasteMarkdown(page, SAMPLE_DOC);
  await emit(page, "menu-new-file");
  const chrome = async () => ({
    bar: (await box(page, ".window-bar")).height,
    button: (await box(page, ".window-bar-sidebar-toggle")).width,
    tabIcon: (await box(page, ".sidebar-tab svg")).width,
    actionIcon: (await box(page, ".window-bar-action svg")).width,
    tabFont: await fontSize(page, ".window-bar-tabs .tab-pill"),
    wordFont: await fontSize(page, ".word-count"),
    sidebar: (await box(page, ".sidebar")).width,
  });
  const at1920 = await chrome();
  expect(at1920.bar).toBeCloseTo(40, 0);
  expect(at1920.button).toBeCloseTo(26, 0);
  // Every bar icon scales by the one chrome scale (14-16px base glyphs).
  expect(at1920.actionIcon).toBeGreaterThanOrEqual(13);
  expect(at1920.actionIcon).toBeLessThanOrEqual(16);
  expect(at1920.tabFont).toBeCloseTo(12, 1);
  expect(at1920.wordFont).toBeCloseTo(12, 1);
  expect(at1920.sidebar).toBeCloseTo(240, 0);

  await page.setViewportSize({ width: 2560, height: 1200 });
  const at2560 = await chrome();
  expect(at2560).toEqual(at1920);
});

test("Interface Scale offers 90% for a more compact interface", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openApp(page, { settings: { language: "zh" } });
  await emit(page, "menu-open-settings");
  const panel = page.getByRole("dialog", { name: "设置" });
  await panel.getByRole("button", { name: "编辑与外观" }).click();
  await panel.getByRole("combobox", { name: "界面缩放" }).click();
  await page.getByRole("option", { name: "90%" }).click();
  await expect(page.locator(".window-bar")).toHaveCSS("height", "36px");
});

test("the detached chat window follows Interface Scale too", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "catvinci-settings",
      JSON.stringify({
        language: "en",
        languageChosen: true,
        uiTextScale: 1.25,
      }),
    );
    (window as unknown as { __devInvokeResults: unknown }).__devInvokeResults =
      {
        take_chat_handoff: {
          editorLabel: "main",
          state: {
            context: {
              document: "",
              selectedText: "",
              selectionMarkdown: "",
              docPath: null,
              docTitle: "Untitled",
              editorLabel: "main",
            },
            conversationId: "c1",
            turns: [],
            statuses: {},
          },
        },
      };
  });
  await page.goto("/?view=chat");
  const textarea = page.locator(".chat-window-body textarea");
  await expect(textarea).toBeVisible();
  // --text-body, 13px, at 125%.
  expect(
    await textarea.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
  ).toBeCloseTo(16.25, 1);
});
