import { beforeEach, describe, expect, it, vi } from "vitest";
import { prewarmForMenuEntry } from "./menu-prewarm";

vi.mock("../../lazy/lazy-module", () => {
  const loads = new Map<string, ReturnType<typeof vi.fn>>();
  return {
    lazyModule: (name: string) => {
      const load = vi.fn(async () => ({}));
      loads.set(name, load);
      return { load };
    },
    __loads: loads,
  };
});

describe("prewarmForMenuEntry", () => {
  let loads: Map<string, ReturnType<typeof vi.fn>>;
  beforeEach(async () => {
    const mod = (await import("../../lazy/lazy-module")) as unknown as {
      __loads: Map<string, ReturnType<typeof vi.fn>>;
    };
    loads = mod.__loads;
    for (const load of loads.values()) load.mockClear();
  });

  it("loads source editor only for source or split view rows", () => {
    prewarmForMenuEntry({
      label: "Source",
      action: { native: "toggle-source-mode" },
    });
    expect(loads.get("doc-source-editor")).toHaveBeenCalledTimes(1);
    expect(loads.get("settings")).not.toHaveBeenCalled();
  });

  it("loads Settings only for the Settings row", () => {
    prewarmForMenuEntry({
      label: "Settings",
      action: { native: "settings" },
    });
    expect(loads.get("settings")).toHaveBeenCalledTimes(1);
    expect(loads.get("doc-source-editor")).not.toHaveBeenCalled();
  });

  it("does nothing for unrelated rows or separators", () => {
    prewarmForMenuEntry({ label: "Other", action: { native: "open-file" } });
    prewarmForMenuEntry({
      label: "Mode",
      submenu: [],
    });
    expect(loads.get("settings")).not.toHaveBeenCalled();
    expect(loads.get("doc-source-editor")).not.toHaveBeenCalled();
  });
});
