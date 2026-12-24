import { expect, test, type Page } from "@playwright/test";
import { emit, END, openApp, pasteMarkdown } from "./helpers";

// The heavy parts load on first use: a window opens with its own language's
// strings only, Settings and the diagram and formula engines come when
// needed, and the parts likely opened soon load once the window is idle.

function loaded(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (
      window as unknown as { __loadedModules: () => string[] }
    ).__loadedModules(),
  );
}

test("a window opens in its language with only that language's strings", async ({
  page,
}) => {
  await openApp(page, { settings: { language: "zh" } });
  // The first frame is already in Chinese: its strings loaded before it.
  await expect(page.locator(".ProseMirror").first()).toBeVisible();
  const now = await loaded(page);
  expect(now).toContain("locale:zh");
  expect(
    now.filter((name) => name.startsWith("locale:") && name !== "locale:zh"),
  ).toEqual([]);
  expect(now).not.toContain("mermaid");
  expect(now).not.toContain("chart");
  expect(now).not.toContain("katex");
});

test("Settings and source mode are not fetched at launch; hovering their menu rows preloads them", async ({
  page,
}) => {
  await openApp(page, { settings: { language: "en" } });
  await page.waitForTimeout(3500);
  expect(await loaded(page)).not.toContain("settings");
  expect(await loaded(page)).not.toContain("doc-source-editor");
  await page.locator(".window-bar-more").click();
  const rootList = page.locator(".app-menu > .app-menu-list");
  await expect(rootList).toBeVisible();
  await rootList.getByRole("menuitem", { name: /^View/ }).hover();
  const viewFlyout = page.locator(".app-menu-flyout").nth(0);
  await expect(viewFlyout).toBeVisible();
  await viewFlyout.getByText("Mode", { exact: true }).hover();
  await page.getByRole("menuitemcheckbox", { name: /^Source Mode/ }).hover();
  await expect.poll(() => loaded(page)).toContain("doc-source-editor");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await emit(page, "menu-open-settings");
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
});

test("a language picked loads its strings and shows them", async ({ page }) => {
  await openApp(page, {
    settings: { language: "en", languageChosen: false },
  });
  const hint = page.locator('[data-active-tab="true"] .empty-doc-placeholder');
  await expect(hint).toHaveAttribute(
    "data-placeholder",
    "Start writing in Markdown…",
  );
  expect(await loaded(page)).not.toContain("locale:ja");
  await page.getByRole("combobox", { name: "Language", exact: true }).click();
  await page.getByRole("option", { name: "日本語" }).click();
  await page.locator(".language-welcome-continue").click();
  await expect(hint).not.toHaveAttribute(
    "data-placeholder",
    "Start writing in Markdown…",
  );
  expect(await loaded(page)).toContain("locale:ja");
});

test("a chart loads its renderer, not Mermaid, and a diagram then loads Mermaid", async ({
  page,
}) => {
  await openApp(page, { settings: { language: "en" } });
  expect(await loaded(page)).not.toContain("chart");
  await pasteMarkdown(
    page,
    '```chart\n{"type": "bar", "labels": ["a", "b"], "data": [1, 2]}\n```\n\nEnd.',
  );
  await expect(
    page.locator(
      '[data-active-tab="true"] .ProseMirror .mermaid-preview > svg.moxie-chart',
    ),
  ).toHaveCount(1, { timeout: 10_000 });
  const now = await loaded(page);
  expect(now).toContain("chart");
  expect(now).not.toContain("mermaid");
  // A diagram then loads its engine.
  await page
    .locator('[data-active-tab="true"] .ProseMirror p', { hasText: "End." })
    .click();
  await page.keyboard.press(END);
  await page.keyboard.press("Enter");
  await pasteMarkdown(
    page,
    "```mermaid\nflowchart LR\n  A[Start] --> B[Finish]\n```\n\nDone.",
  );
  await expect(
    page.locator(
      '[data-active-tab="true"] .ProseMirror .mermaid-preview > svg:not(.moxie-chart)',
    ),
  ).toHaveCount(1, { timeout: 10_000 });
  expect(await loaded(page)).toContain("mermaid");
});

test("the paper agent's UI isn't loaded by picking Research, only by a paper", async ({
  page,
}) => {
  await openApp(page, {
    settings: { language: "en", agentDefaultMode: "write" },
    storage: { "moxie-agent-panel-open": "1" },
  });
  const panel = page.locator(".agent-panel-view");
  await expect(panel.getByRole("combobox", { name: /^Mode/ })).toBeVisible();
  expect(await loaded(page)).not.toContain("paper");
  // Research's kind of piece is picked with /: nothing of the paper's to
  // draw until one is started.
  await panel.getByRole("combobox", { name: /^Mode/ }).click();
  await page.getByRole("option", { name: "Research" }).click();
  await expect(
    panel.getByPlaceholder("Topic and readers… (@ file, / kind of piece)"),
  ).toBeVisible();
  expect(await loaded(page)).not.toContain("paper");
});
