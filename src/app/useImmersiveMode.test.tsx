// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const isFullscreen = vi.fn(() => Promise.resolve(false));
const setFullscreen = vi.fn(() => Promise.resolve());
const unlisten = vi.fn();
let resizeHandler: ((event: unknown) => void) | null = null;
const onResized = vi.fn((handler: (event: unknown) => void) => {
  resizeHandler = handler;
  return Promise.resolve(unlisten);
});

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isFullscreen,
    setFullscreen,
    onResized,
    listen: vi.fn(() => Promise.resolve(unlisten)),
  }),
}));

import { IMMERSIVE_MODE_EVENT, TOGGLE_IMMERSIVE_EVENT } from "../utils/events";
import { useImmersiveMode } from "./useImmersiveMode";

const root = document.documentElement;
const on = () => root.classList.contains("immersive");
const settle = async (times = 1) => {
  for (let i = 0; i < times; i++) await act(() => wait());
};
const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

describe("immersive mode", () => {
  beforeEach(() => {
    root.classList.remove("immersive");
    isFullscreen.mockResolvedValue(false);
    setFullscreen.mockClear();
    onResized.mockClear();
    resizeHandler = null;
    unlisten.mockClear();
  });

  it("takes the screen on entry and gives it back on the way out", async () => {
    const { result } = renderHook(() => useImmersiveMode());
    await settle();
    expect(on()).toBe(false);
    act(() => result.current.toggleImmersive());
    await settle();
    expect(on()).toBe(true);
    expect(result.current.immersive).toBe(true);
    expect(setFullscreen).toHaveBeenCalledWith(true);
    act(() => result.current.toggleImmersive());
    await settle();
    expect(on()).toBe(false);
    expect(setFullscreen).toHaveBeenCalledWith(false);
  });

  it("a window already in full screen keeps it when the mode ends", async () => {
    isFullscreen.mockResolvedValue(true);
    const { result } = renderHook(() => useImmersiveMode());
    await settle();
    act(() => result.current.setImmersive(true));
    await settle();
    expect(on()).toBe(true);
    act(() => result.current.setImmersive(false));
    await settle();
    // It was the window's own full screen to begin with: given back untouched.
    expect(setFullscreen).not.toHaveBeenCalled();
  });

  it("the menu and the palette reach it through the window's own event", async () => {
    renderHook(() => useImmersiveMode());
    await settle();
    await act(() => wait(250));
    act(() => window.dispatchEvent(new CustomEvent(TOGGLE_IMMERSIVE_EVENT)));
    expect(on()).toBe(true);
    act(() => window.dispatchEvent(new CustomEvent(TOGGLE_IMMERSIVE_EVENT)));
    expect(on()).toBe(false);
  });

  it("Escape leaves, but not while a dialog is open", async () => {
    const { result } = renderHook(() => useImmersiveMode());
    act(() => result.current.setImmersive(true));
    await settle();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(on()).toBe(true);
    dialog.remove();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(on()).toBe(false);
  });

  it("follows the window out of full screen, however it left", async () => {
    const { result } = renderHook(() => useImmersiveMode());
    act(() => result.current.setImmersive(true));
    await settle();
    expect(onResized).toHaveBeenCalled();
    isFullscreen.mockResolvedValue(false);
    await act(() => wait(250));
    resizeHandler!({ payload: {} });
    // The window's size settles before the mode reads it back.
    await act(() => wait(300));
    expect(on()).toBe(false);
    expect(unlisten).toHaveBeenCalled();
  });

  it("says which way it went, for the parts that follow the layout", async () => {
    const seen: unknown[] = [];
    const off = () =>
      window.removeEventListener(IMMERSIVE_MODE_EVENT, note as EventListener);
    const note = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener(IMMERSIVE_MODE_EVENT, note as EventListener);
    const { result } = renderHook(() => useImmersiveMode());
    act(() => result.current.setImmersive(true));
    await settle();
    act(() => result.current.setImmersive(false));
    await settle();
    off();
    // The last two changes, in order: in, then out.
    expect(seen.slice(-2)).toEqual([true, false]);
  });

  it("does not enter full screen after the mode was left during the read", async () => {
    const { result } = renderHook(() => useImmersiveMode());
    await settle();
    let finish!: (full: boolean) => void;
    isFullscreen.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    act(() => result.current.toggleImmersive());
    await act(async () => {
      await Promise.resolve();
    });
    act(() => result.current.toggleImmersive());
    await act(async () => {
      finish(false);
      await Promise.resolve();
      await Promise.resolve();
    });
    await settle(2);
    expect(result.current.immersive).toBe(false);
    expect(setFullscreen).not.toHaveBeenCalled();
  });

  it("gives back full screen when leaving while entering is still in flight", async () => {
    const { result } = renderHook(() => useImmersiveMode());
    await settle();
    let finish!: () => void;
    setFullscreen.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    act(() => result.current.toggleImmersive());
    await settle();
    expect(setFullscreen).toHaveBeenCalledWith(true);
    act(() => result.current.toggleImmersive());
    await act(async () => {
      finish();
      await Promise.resolve();
      await Promise.resolve();
    });
    await settle(2);
    expect(setFullscreen).toHaveBeenLastCalledWith(false);
  });
});
