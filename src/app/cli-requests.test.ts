import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../prefs/settings-types";
import {
  answerCliRequest,
  entryId,
  rows,
  type CliRequest,
  type CliWindow,
} from "./cli-requests";

const request = (
  command: string,
  args: string[],
  json = false,
): CliRequest => ({
  id: "cli-1",
  command,
  args,
  cwd: "/w",
  json,
});

function fakeWindow() {
  const setSettings = vi.fn();
  const window: CliWindow = {
    openPath: async () => {},
    activePath: null,
    settings: { ...DEFAULT_SETTINGS, themeId: "default" },
    setSettings,
  };
  return { window: () => window, setSettings };
}

describe("textus requests in a window", () => {
  it("prints rows as aligned columns, or JSON with --json", () => {
    const list = [
      { id: "a", name: "Alpha" },
      { id: "long-id", name: "B" },
    ];
    expect(rows({ json: false }, list).out).toBe("a        Alpha\nlong-id  B");
    expect(JSON.parse(rows({ json: true }, list).out)).toEqual(list);
  });

  it("names a palette entry by its command or menu item", () => {
    expect(entryId({ label: "x", run: { command: "jane.count" } })).toBe(
      "jane.count",
    );
    expect(
      entryId({ label: "x", run: { menu: { native: "save-file" } } }),
    ).toBe("save-file");
    expect(entryId({ label: "x", run: { menu: { local: "undo" } } })).toBe(
      "undo",
    );
  });

  it("lists the themes with the current one marked, and sets one by name", async () => {
    const current = fakeWindow();
    const listed = await answerCliRequest(
      request("theme", ["list"], true),
      current.window,
    );
    expect(JSON.parse(listed.out)).toEqual([
      { current: "*", id: "default", name: "Default" },
      { current: "", id: "primer", name: "Primer" },
    ]);

    const imported = fakeWindow();
    imported.window().settings.userThemes = [
      { id: "user-forest", name: "Forest", hasDark: false },
    ];
    imported.window().settings.themeId = "user-forest";
    const importedList = await answerCliRequest(
      request("theme", ["list"], true),
      imported.window,
    );
    expect(JSON.parse(importedList.out)).toContainEqual({
      current: "*",
      id: "user-forest",
      name: "Forest",
    });
    const set = await answerCliRequest(
      request("theme", ["set", "default"]),
      imported.window,
    );
    expect(set.exit).toBe(0);
    expect(imported.setSettings).toHaveBeenCalledWith({ themeId: "default" });
    const missing = await answerCliRequest(
      request("theme", ["set", "Paper"]),
      current.window,
    );
    expect(missing.exit).toBe(1);
  });

  it("answers an unknown command or usage with exit code 2", async () => {
    const { window } = fakeWindow();
    expect((await answerCliRequest(request("nope", []), window)).exit).toBe(2);
    expect(
      (await answerCliRequest(request("theme", ["paint"]), window)).exit,
    ).toBe(2);
  });
});
