import { describe, expect, it } from "vitest";
import { settingsFileText, settingsFromFile } from "./settings-file";
import { DEFAULT_SETTINGS, type Settings } from "./settings-types";

const mine: Settings = {
  ...DEFAULT_SETTINGS,
  language: "en",
  agentWorkspaceRoot: "/Users/me/Notes",
};

describe("the settings file", () => {
  it("drops retired extension settings from old backups but keeps unknown fields", () => {
    const retired = {
      mcpServers: [{ id: "old-server", env: { SAMPLE: "private" } }],
      plugins: { example: { enabled: true } },
      commandShortcuts: { example: "mod+k" },
      creations: [{ kind: "skill", id: "old" }],
      menuBarShown: true,
    };
    const backup = JSON.stringify({
      format: "moxie-settings",
      settings: { ...retired, futureSetting: true, language: "de" },
    });
    const imported = settingsFromFile(backup, mine)!.settings;
    const oldProfile = { ...imported, ...retired };
    const exported = JSON.parse(settingsFileText(oldProfile, {})).settings;
    for (const key of Object.keys(retired)) {
      expect(imported).not.toHaveProperty(key);
      expect(exported).not.toHaveProperty(key);
    }
    expect(exported).toMatchObject({ futureSetting: true, language: "de" });
  });

  it("comes back as it went, this computer's folders kept", () => {
    const other: Settings = {
      ...mine,
      language: "de",
      agentWorkspaceRoot: "/home/other/Notes",
    };
    const imported = settingsFromFile(
      settingsFileText(other, {}),
      mine,
    )?.settings;
    expect(imported?.language).toBe("de");
    expect(imported?.agentWorkspaceRoot).toBe("/Users/me/Notes");
  });

  it("leaves this computer's own settings out of the file", () => {
    const text = settingsFileText(
      { ...mine, proxyHost: "10.0.0.2", zoom: 1.2 },
      {},
    );
    const written = JSON.parse(text).settings;
    expect(written).not.toHaveProperty("agentWorkspaceRoot");
    expect(written).not.toHaveProperty("proxyHost");
    expect(written).not.toHaveProperty("zoom");
    expect(written.language).toBe("en");
  });

  it("brings imported themes with their CSS, and keeps this computer's", () => {
    const paper = { id: "paper", name: "Paper", hasDark: false };
    const local = { id: "local", name: "Local", hasDark: false };
    const lost = { id: "lost", name: "Lost", hasDark: false };
    const other: Settings = {
      ...mine,
      userThemes: [paper, lost],
      themeId: "lost",
    };
    const text = settingsFileText(other, { paper: { light: "body{}" } });
    const imported = settingsFromFile(text, {
      ...mine,
      userThemes: [local],
      themeId: "local",
    });
    expect(imported?.themes).toEqual({ paper: { light: "body{}" } });
    expect(imported?.settings.userThemes).toEqual([local, paper]);
    // Its CSS didn't come along, so the theme in use stays.
    expect(imported?.settings.themeId).toBe("local");
  });

  it("carries AI records only when asked, and only well-formed ones", () => {
    const ai = {
      conversations: [{ id: "c1", updatedAt: 1, turns: [] }],
      memories: [{ path: "memory/likes.md", text: "tea" }],
    };
    expect(settingsFromFile(settingsFileText(mine, {}, ai), mine)?.ai).toEqual(
      ai,
    );
    expect(settingsFromFile(settingsFileText(mine, {}), mine)?.ai).toBeNull();
    const odd = JSON.parse(settingsFileText(mine, {}));
    odd.ai = { conversations: "all of them" };
    expect(settingsFromFile(JSON.stringify(odd), mine)?.ai).toBeNull();
  });

  it("is refused when it isn't Moxie settings", () => {
    expect(settingsFromFile("{}", mine)).toBeNull();
    expect(settingsFromFile("not json", mine)).toBeNull();
    expect(settingsFromFile('{"language":"de"}', mine)).toBeNull();
  });
});
