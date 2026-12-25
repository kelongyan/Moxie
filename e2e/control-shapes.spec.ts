import { expect, test, type Locator } from "@playwright/test";
import { emit, openApp } from "./helpers";

/** A compact corner stays well below half the control's short edge, even
 * when the interface is scaled. This catches pill and circular overrides. */
async function expectCompactCorners(control: Locator, pseudo?: string) {
  await expect(control).toBeVisible();
  const geometry = await control.evaluate((element, pseudo) => {
    const style = getComputedStyle(element, pseudo);
    const box = element.getBoundingClientRect();
    return {
      width: pseudo ? parseFloat(style.width) : box.width,
      height: pseudo ? parseFloat(style.height) : box.height,
      corners: [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomLeftRadius,
        style.borderBottomRightRadius,
      ].map((value) => parseFloat(value)),
    };
  }, pseudo);
  for (const radius of geometry.corners) {
    expect(radius).toBeGreaterThan(0);
    expect(radius).toBeLessThanOrEqual(
      Math.min(geometry.width, geometry.height) / 4,
    );
  }
}

for (const appearance of ["light", "dark"] as const) {
  test(`settings keep rectangular fields and keyboard access in ${appearance}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1114, height: 809 });
    await openApp(page, {
      settings: { language: "en", theme: appearance },
      colorScheme: appearance,
    });
    await emit(page, "menu-open-settings");
    const settings = page.getByRole("dialog", { name: "Settings" });
    await expectCompactCorners(settings.locator(".settings-search"));
    const language = settings.getByRole("combobox", { name: "Language" });
    await expectCompactCorners(language);
    await language.focus();
    await language.press("Space");
    const languageList = page.getByRole("listbox", { name: "Language" });
    await expect(languageList).toBeVisible();
    await expect(languageList).toHaveCSS(
      "border-top-left-radius",
      await language.evaluate(
        (element) => getComputedStyle(element).borderTopLeftRadius,
      ),
    );
    await expect(
      languageList.getByRole("option", { selected: true }),
    ).toHaveCSS(
      "background-color",
      await settings
        .locator(".settings-nav-item-active")
        .evaluate((element) => getComputedStyle(element).backgroundColor),
    );
    await page.keyboard.press("Escape");
    await expect(language).toBeFocused();

    const autosave = settings.getByRole("checkbox", {
      name: "Save automatically",
    });
    await expectCompactCorners(autosave);
    await expectCompactCorners(autosave, "::after");
    await autosave.check();
    await expect(autosave).toBeChecked();
    await autosave.uncheck();
    await page.screenshot({
      path: testInfo.outputPath(`settings-${appearance}.png`),
    });

    await settings
      .getByRole("button", { name: "Editor & Appearance", exact: true })
      .click();
    const segments = settings.locator(".appearance-options").first();
    await expectCompactCorners(segments);
    await expectCompactCorners(segments.locator(".appearance-option").first());
    await expect(segments.locator(".is-selected")).toHaveCSS(
      "box-shadow",
      "none",
    );

    const theme = settings.getByRole("combobox", { name: "Editor theme" });
    await theme.click();
    const themeList = page.getByRole("listbox", { name: "Editor theme" });
    await expect(themeList).toHaveCSS(
      "border-top-left-radius",
      await theme.evaluate(
        (element) => getComputedStyle(element).borderTopLeftRadius,
      ),
    );
    await expect(themeList.getByRole("option")).toHaveText([
      "Default",
      "Primer",
    ]);
    await page.screenshot({
      path: testInfo.outputPath(`dropdown-${appearance}.png`),
    });
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(theme).toContainText("Primer");
    await expect(theme).toBeFocused();
  });

  test(`shared controls have rectangular corners in ${appearance}`, async ({
    page,
  }) => {
    await openApp(page, {
      settings: { language: "en", theme: appearance },
      colorScheme: appearance,
    });
    await page.evaluate(() => {
      const fixture = document.createElement("div");
      fixture.id = "control-shape-fixture";
      fixture.innerHTML = `
          <button class="tx-button">Action</button>
          <input class="tx-input" aria-label="Name" value="Document">
          <button class="tx-select">Choice</button>
          <button style="border-radius: var(--shape-control)">Custom action</button>
          <div class="tx-segmented">
            <button class="tx-segment is-selected">First</button>
            <button class="tx-segment">Second</button>
          </div>
          <input type="checkbox" class="tx-switch" aria-label="Enabled">
      `;
      Object.assign(fixture.style, {
        position: "fixed",
        inset: "0",
        width: "480px",
        height: "360px",
        zIndex: "9999",
      });
      document.body.appendChild(fixture);
    });
    const controls = page.locator("#control-shape-fixture");
    for (const selector of [
      ".tx-button",
      ".tx-input",
      ".tx-select",
      ".tx-segmented",
      ".tx-segment.is-selected",
    ]) {
      await expectCompactCorners(controls.locator(selector));
    }
    await expectCompactCorners(
      controls.getByRole("button", { name: "Custom action" }),
    );
    await expectCompactCorners(
      controls.getByRole("checkbox", { name: "Enabled" }),
      "::after",
    );
  });
}

test("AI controls and document actions keep compact corners at a larger text size", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, {
    settings: { language: "en", moxieAi: true, uiTextScale: 1.25 },
  });
  await emit(page, "menu-toggle-agent-panel");
  for (const selector of [
    ".inline-chat-mode",
    ".inline-chat-send",
    ".inline-chat-attach",
  ]) {
    await expectCompactCorners(page.locator(selector).first());
  }
  await emit(page, "menu-new-file");
  await expectCompactCorners(page.locator(".tab-pill-active"));
  await emit(page, "menu-find-replace");
  await expectCompactCorners(page.locator(".find-replace-bar input").first());
});

test("settings controls fit a narrow window without losing their corners", async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 760 });
  await openApp(page, { settings: { language: "en" } });
  await emit(page, "menu-open-settings");
  const settings = page.getByRole("dialog", { name: "Settings" });
  const language = settings.getByRole("combobox", { name: "Language" });
  await expectCompactCorners(language);
  await expectCompactCorners(settings.locator(".settings-search"));
  const box = (await language.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(480);
  expect(
    await settings.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
});
