import { expect, test } from "@playwright/test";
import { emit, invokeCalls, mockInvoke, openApp } from "./helpers";

// The composer's mode and model in one control: its list holds the modes,
// then the models, which switch provider and model without a trip to Settings.

test("one control names the mode and the model, and its list switches either", async ({
  page,
}) => {
  await openApp(page, {
    settings: { language: "en", aiProvider: "openai" },
    storage: { "moxie-agent-panel-open": "1" },
  });
  const picker = page
    .locator(".agent-panel-view")
    .getByRole("combobox", { name: "Mode and model" });
  // A document with no text opens in Write.
  await expect(picker.locator(".mode-picker-value")).toHaveText("Write");
  await expect(picker.locator(".mode-picker-model")).toHaveText("gpt-6.1-sol");

  await picker.click();
  const list = page.getByRole("listbox", { name: "Mode and model" });
  await expect(list).toBeVisible();
  // The modes first, each saying what it does; then the models.
  await expect(list.locator(".mode-picker-mode-name")).toHaveText([
    "Write",
    "Review",
    "Research",
  ]);
  await expect(list.getByRole("option", { name: "Write" })).toContainText(
    "Everyday writing and edits, right away",
  );
  await expect(
    list.getByRole("option", { name: "gpt-6.1-sol" }),
  ).toHaveAttribute("aria-selected", "true");
  await list.getByRole("option", { name: "gpt-6-luna" }).click();
  await expect(list).toHaveCount(0);
  await expect(picker.locator(".mode-picker-model")).toHaveText("gpt-6-luna");
  await expect(picker.locator(".mode-picker-value")).toHaveText("Write");

  // The mode from the same list, the model kept.
  await picker.click();
  await list.getByRole("option", { name: "Write", exact: true }).click();
  await expect(picker.locator(".mode-picker-value")).toHaveText("Write");
  await expect(picker.locator(".mode-picker-model")).toHaveText("gpt-6-luna");

  // By keys: down to the next mode, Enter picks it; Escape closes.
  await picker.focus();
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(picker.locator(".mode-picker-value")).toHaveText("Review");
  await picker.click();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(picker.locator(".mode-picker-value")).toHaveText("Review");
});

test("custom models are enabled together and requests still use their IDs", async ({
  page,
}) => {
  await openApp(page, {
    settings: { language: "en", aiProvider: "custom" },
    storage: { "moxie-agent-panel-open": "1" },
  });
  const quick = "vendor/quick";
  const deep = "vendor/deep";
  const unused = "vendor/archive";
  await mockInvoke(page, {
    fetch_custom_models: [quick, deep, unused],
    ai_agent_message: [{ kind: "Assistant", text: "Ready." }],
  });
  await emit(page, "menu-open-settings");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Moxie AI", exact: true }).click();
  const credentials = settings.getByRole("button", {
    name: /Login & credentials/,
  });
  await credentials.click();
  const models = settings.getByRole("group", { name: "Models", exact: true });
  await settings
    .getByRole("textbox", { name: "Base URL" })
    .fill("https://example.test/v1");
  const save = settings
    .locator(".custom-actions-row")
    .getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await models.getByRole("button", { name: "Fetch Models" }).click();
  await models.getByRole("checkbox", { name: quick }).check();
  await models.getByRole("checkbox", { name: deep }).check();
  await models
    .getByRole("textbox", { name: `Alias for ${quick}` })
    .fill("Quick Draft");
  await models
    .getByRole("textbox", { name: `Alias for ${deep}` })
    .fill("Deep Review");
  await save.click();
  await expect(settings.getByText("Models saved.")).toBeVisible();
  await expect(
    settings.getByRole("combobox", { name: "Assist model" }),
  ).toHaveText("Quick Draft");
  const chatModel = settings.getByRole("combobox", { name: "Chat model" });
  await chatModel.click();
  const chatModels = page.getByRole("listbox", { name: "Chat model" });
  await expect(chatModels.getByRole("option")).toHaveText([
    "Quick Draft",
    "Deep Review",
  ]);
  await page.keyboard.press("Escape");

  await credentials.click();
  await credentials.click();
  await expect(models.getByRole("checkbox", { name: quick })).toBeChecked();
  await expect(models.getByRole("checkbox", { name: deep })).toBeChecked();
  await expect(models.getByRole("checkbox", { name: unused })).toHaveCount(0);
  await expect(
    models.getByRole("textbox", { name: `Alias for ${deep}` }),
  ).toHaveValue("Deep Review");
  await settings.getByRole("button", { name: "Close", exact: true }).click();

  const panel = page.locator(".agent-panel-view");
  const picker = panel.getByRole("combobox", { name: "Mode and model" });
  await expect(picker.locator(".mode-picker-model")).toHaveText("Quick Draft");
  await picker.click();
  const list = page.getByRole("listbox", { name: "Mode and model" });
  await expect(
    list.getByRole("option", { name: /vendor\/archive/ }),
  ).toHaveCount(0);
  await list.getByRole("option", { name: /Deep Review/ }).click();
  await expect(picker.locator(".mode-picker-model")).toHaveText("Deep Review");

  await panel.locator(".inline-chat-input").fill("Review this.");
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(() => invokeCalls(page, "ai_agent_message"))
    .toEqual([expect.objectContaining({ provider: "custom", model: deep })]);
});
