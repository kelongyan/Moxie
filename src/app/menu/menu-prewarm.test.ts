import { beforeEach, describe, expect, it, vi } from "vitest";
import { prewarmForMenuEntry } from "./menu-prewarm";

const warmed: string[] = [];
vi.mock("../../lazy/lazy-module", () => ({
  warmLazyModule: async (name: string) => {
    warmed.push(name);
    return {};
  },
}));

describe("prewarmForMenuEntry", () => {
  beforeEach(() => {
    warmed.length = 0;
  });

  it("loads source editor only for source or split view rows", () => {
    prewarmForMenuEntry({
      label: "Source",
      action: { native: "toggle-source-mode" },
    });
    expect(warmed).toEqual(["doc-source-editor"]);
  });

  it("loads Settings only for the Settings row", () => {
    prewarmForMenuEntry({
      label: "Settings",
      action: { native: "settings" },
    });
    expect(warmed).toEqual(["settings"]);
  });

  it("does nothing for unrelated rows or separators", () => {
    prewarmForMenuEntry({ label: "Other", action: { native: "open-file" } });
    prewarmForMenuEntry({
      label: "Mode",
      submenu: [],
    });
    expect(warmed).toEqual([]);
  });
});
