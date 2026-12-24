import { expect, type Page } from "@playwright/test";
import { emit } from "../helpers";

/** Long tasks and their worst duration between two points in the page. */
interface LongTaskSlice {
  count: number;
  totalMs: number;
  maxMs: number;
  durations: number[];
}

async function markLongTasks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __bench: { longTasks: { start: number; duration: number }[] };
      __mark: number;
    };
    w.__mark = performance.now();
  });
}

async function readLongTasks(page: Page): Promise<LongTaskSlice> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __bench: { longTasks: { start: number; duration: number }[] };
      __mark: number;
    };
    const durations = w.__bench.longTasks
      .filter((t) => t.start >= w.__mark)
      .map((t) => Math.round(t.duration));
    return {
      count: durations.length,
      totalMs: durations.reduce((a, b) => a + b, 0),
      maxMs: Math.max(0, ...durations),
      durations,
    };
  });
}

async function quiet(page: Page, ms = 800): Promise<void> {
  await page.evaluate(
    (wait) =>
      new Promise<void>((resolve) => {
        const w = window as unknown as {
          __bench: { longTasks: { start: number; duration: number }[] };
        };
        const poll = () => {
          const last = w.__bench.longTasks.at(-1);
          const end = last ? last.start + last.duration : 0;
          if (performance.now() - end >= wait) resolve();
          else setTimeout(poll, 100);
        };
        setTimeout(poll, wait);
      }),
    ms,
  );
}

/** Typing with the find bar open, then Replace All, on a document holding
 *  many `needle` matches. */
export async function measureFindScenarios(
  page: Page,
  needle = "foo",
  keys = 15,
) {
  await emit(page, "menu-replace");
  await expect(page.locator(".find-replace-input").first()).toBeVisible();
  await page.locator(".find-replace-input").first().fill(needle);
  await page.waitForTimeout(1200);
  const before = await page.locator(".find-replace-count").first().innerText();

  await page.evaluate(() => {
    const pm = document.querySelector<HTMLElement>(
      '[data-active-tab="true"] .ProseMirror',
    )!;
    const range = document.createRange();
    range.selectNodeContents(pm.children[21] || pm.firstChild);
    range.collapse(false);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    pm.focus();
  });
  await page.waitForTimeout(200);
  await markLongTasks(page);
  for (let i = 0; i < keys; i++) {
    await page.keyboard.type("x");
    await page.waitForTimeout(60);
  }
  await quiet(page);
  const typingWithFind = await readLongTasks(page);

  await markLongTasks(page);
  const start = await page.evaluate(() => performance.now());
  await page.locator(".find-replace-text").nth(1).click();
  await expect
    .poll(async () => page.locator(".find-replace-count").first().innerText(), {
      timeout: 120_000,
    })
    .not.toBe(before);
  await quiet(page, 1500);
  const replaceWallMs = Math.round(
    (await page.evaluate(() => performance.now())) - start,
  );
  const replaceAll = await readLongTasks(page);

  await page.locator(".find-replace-close").click();
  await expect(page.locator(".find-replace-input")).toHaveCount(0);
  return {
    matchCountBefore: before,
    typingWithFind,
    replaceAll,
    replaceWallMs,
  };
}

/** Typing in the left pane of Source + Preview. */
export async function measureSplitSourceTyping(page: Page, keys = 10) {
  await emit(page, "menu-toggle-split-view");
  const source = page.locator(
    '[data-active-tab="true"] .split-source .cm-content',
  );
  await expect(source).toBeVisible({ timeout: 30_000 });
  await expect(
    page.locator(".split-preview .ProseMirror").first(),
  ).toBeAttached({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await source.click({ position: { x: 40, y: 40 } });
  await markLongTasks(page);
  const text = Array.from(
    { length: keys },
    (_, i) => "源码模式分屏测试"[i % 7],
  ).join("");
  await page.keyboard.type(text, { delay: 65 });
  await quiet(page, 1500);
  const result = await readLongTasks(page);
  await emit(page, "menu-view-mode-default");
  await expect(source).toHaveCount(0, { timeout: 15_000 });
  return result;
}
