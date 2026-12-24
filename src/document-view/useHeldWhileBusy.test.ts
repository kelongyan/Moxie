// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useHeldWhileBusy } from "./useHeldWhileBusy";
import { editorHeld } from "../document/editor-held";
import { setEditorHeld } from "../document/editor-held";

afterEach(() => {
  cleanup();
  setEditorHeld("t1", false);
  setEditorHeld("t2", false);
});

it("does not hold a finished AI chat's editor in memory forever", () => {
  renderHook(() =>
    useHeldWhileBusy({
      tabId: "t1",
      filePath: "/w/a.md",
      chats: [{ busy: false, history: [{ role: "user", text: "hi" }] }],
      quickAskOpen: false,
      statuses: {},
    }),
  );
  expect(editorHeld("t1")).toBe(false);
});

it("still holds an editor while AI is busy or proposals are undecided", () => {
  renderHook(() =>
    useHeldWhileBusy({
      tabId: "t2",
      filePath: "/w/b.md",
      chats: [{ busy: true, history: [] }],
      quickAskOpen: false,
      statuses: {},
    }),
  );
  expect(editorHeld("t2")).toBe(true);
});
