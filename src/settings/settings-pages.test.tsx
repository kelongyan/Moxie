import { describe, expect, it } from "vitest";
import { resolveStrings } from "../i18n/strings";
import { settingsPages } from "./settings-pages";

describe("the Settings pages", () => {
  it("are the built-in ones in navigation order", () => {
    const t = resolveStrings("en");
    expect(settingsPages().map((p) => p.label(t))).toEqual([
      "General",
      "Editor & Appearance",
      "Moxie AI",
      "Shortcuts",
      "Privacy",
      "About",
    ]);
  });
});
