import { expect, test } from "@playwright/test";
import { emit, openApp, pasteMarkdown } from "./helpers";
import { computed } from "./theme-import";

async function openZhSettings(page: Parameters<typeof emit>[0]) {
  await emit(page, "menu-open-settings");
  const dialog = page.getByRole("dialog", { name: "设置" });
  await expect(dialog).toBeVisible();
  await dialog.locator(".settings-nav-item", { hasText: "编辑与外观" }).click();
  return dialog;
}

const DOC = [
  "# 标题一",
  "",
  "## 标题二",
  "",
  "### 标题三",
  "",
  "#### 标题四",
  "",
  "> 一段引用",
  "",
  "| 名称 | 值 |",
  "| --- | --- |",
  "| 第一行 | 1 |",
  "| 第二行 | 2 |",
  "",
  "- [x] 已完成",
  "- [ ] 待办",
  "",
  "这是 `inline code` 和 [链接](https://example.com)。",
].join("\n");

test("Primer applies GitHub typography in light and dark and switches back to Default", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await openApp(page, {
    settings: { language: "zh", theme: "light", themeId: "default" },
  });
  await pasteMarkdown(page, DOC);

  const dialog = await openZhSettings(page);
  await dialog.getByRole("combobox", { name: "编辑器主题" }).click();
  await page.getByRole("option", { name: "简净", exact: true }).click();
  await page.keyboard.press("Escape");

  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-content-theme", "primer");
  await expect(html).not.toHaveAttribute("data-user-theme", "");
  await expect(html).not.toHaveAttribute("data-light-page", "");

  await expect
    .poll(() => computed(page, ".milkdown h1", "border-bottom-width"))
    .toBe("1px");
  expect(await computed(page, ".milkdown h2", "border-bottom-width")).toBe(
    "1px",
  );
  expect(await computed(page, ".milkdown h3", "border-left-width")).toBe("0px");
  expect(await computed(page, ".milkdown blockquote", "background-color")).toBe(
    "rgba(0, 0, 0, 0)",
  );
  const lightLink = await computed(page, ".milkdown a", "color");
  expect(lightLink).toBe("rgb(9, 105, 218)");
  expect(await computed(page, ".milkdown th", "background-color")).toBe(
    "rgb(246, 248, 250)",
  );
  expect(await computed(page, ".milkdown code", "background-color")).toBe(
    "rgb(246, 248, 250)",
  );
  expect(await computed(page, ".milkdown p", "line-height")).toBe("28.05px");
  await pasteMarkdown(page, "```js\nconst msg = 'ok';\n```");
  await expect
    .poll(() =>
      page
        .locator('[data-active-tab="true"] .token.keyword')
        .first()
        .evaluate((el) => getComputedStyle(el).color),
    )
    .toBe("rgb(207, 34, 46)");
  const checkedBox = await page
    .locator('[data-active-tab="true"] li[data-checked="true"]')
    .first()
    .evaluate((el) => {
      const s = getComputedStyle(el, "::before");
      return { bg: s.backgroundColor, color: s.borderColor };
    });
  expect(checkedBox.bg).toBe("rgb(9, 105, 218)");
  expect(checkedBox.color).toBe("rgb(9, 105, 218)");

  // Appearance switch to dark: Primer brings its own dark page and palette.
  await page.evaluate(() => {
    const key = "catvinci-settings";
    const next = JSON.stringify({
      ...JSON.parse(localStorage.getItem(key) ?? "{}"),
      language: "zh",
      theme: "dark",
      themeId: "primer",
    });
    localStorage.setItem(key, next);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: next }));
  });
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(html).toHaveAttribute("data-content-theme", "primer");
  await expect(html).not.toHaveAttribute("data-light-page", "");
  await expect
    .poll(() => computed(page, ".milkdown a", "color"))
    .toBe("rgb(88, 166, 255)");
  const darkChecked = await page
    .locator('[data-active-tab="true"] li[data-checked="true"]')
    .first()
    .evaluate((el) => getComputedStyle(el, "::before").backgroundColor);
  expect(darkChecked).toBe("rgb(31, 111, 235)");

  // Back to Default removes the theme attribute.
  const panel = await openZhSettings(page);
  await panel.getByRole("combobox", { name: "编辑器主题" }).click();
  await page.getByRole("option", { name: "默认", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(html).not.toHaveAttribute("data-content-theme", /.*/);
  await expect
    .poll(() => computed(page, ".milkdown a", "color"))
    .not.toBe("rgb(88, 166, 255)");
});
