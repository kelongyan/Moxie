// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { chromeScaleAt, scaledPx, useChromeScale } from "./chrome-scale";

afterEach(() => {
  document.documentElement.style.removeProperty("--ui-text-scale");
  delete document.documentElement.dataset.windowChrome;
});

describe("chromeScaleAt", () => {
  it("is 1 by default and follows Interface Scale, not window width", () => {
    expect(chromeScaleAt()).toBe(1);
    document.documentElement.style.setProperty("--ui-text-scale", "0.9");
    expect(chromeScaleAt()).toBe(0.9);
    expect(scaledPx(100)).toBe(90);
    document.documentElement.style.setProperty("--ui-text-scale", "1.25");
    expect(chromeScaleAt()).toBe(1.25);
    expect(scaledPx(100)).toBe(125);
  });

  it("stays 1 on mobile chrome", () => {
    document.documentElement.dataset.windowChrome = "mobile";
    document.documentElement.style.setProperty("--ui-text-scale", "1.25");
    expect(chromeScaleAt()).toBe(1);
  });

  it("useChromeScale re-renders when Interface Scale changes on the root", async () => {
    const { result } = renderHook(() => useChromeScale());
    expect(result.current).toBe(1);
    await act(async () => {
      document.documentElement.style.setProperty("--ui-text-scale", "0.9");
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(result.current).toBe(0.9);
  });
});
