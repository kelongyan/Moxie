// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeBlankTab } from "../document/doc-tabs";
import en from "../i18n/locales/en";
import type { Strings } from "../i18n/strings";
import { useFileOpening } from "./useFileOpening";
import { useTabState } from "./tabs/useTabState";

const read = vi.hoisted(() => {
  let finish!: (text: string) => void;
  const readTextFile = vi.fn(
    () =>
      new Promise<{ text: string; encoding: "Utf8" }>((resolve) => {
        finish = (text) => resolve({ text, encoding: "Utf8" });
      }),
  );
  return { readTextFile, finish: (text: string) => finish(text) };
});

vi.mock("../platform/ipc", () => ({
  fs: {
    readTextFile: read.readTextFile,
    fileMtimeMs: vi.fn(async () => 1),
    openFileDialog: vi.fn(),
    openWordDocument: vi.fn(),
  },
  ownNotes: {
    read: vi.fn(async () => null),
    write: vi.fn(async () => {}),
  },
  session: { addRecentFile: vi.fn(async () => {}) },
  windowIpc: {
    openPaths: vi.fn(),
    takePendingOpenPaths: vi.fn(async () => []),
    takeDetachedTab: vi.fn(async () => null),
  },
  exportDoc: { openLinkedFile: vi.fn() },
}));

vi.mock("../platform/events", () => ({
  listenToThisWindow: vi.fn(async () => () => {}),
  listenToThisWebview: vi.fn(async () => () => {}),
  unlistenAll: vi.fn(() => () => {}),
  emitToWindow: vi.fn(async () => {}),
}));

beforeEach(() => {
  read.readTextFile.mockClear();
});

afterEach(cleanup);

function setup() {
  const hook = renderHook(() => {
    const tabState = useTabState();
    const opening = useFileOpening({
      tabState,
      dialogFilters: {
        textFilter: "Text",
        wordFilter: "Word",
        allFilter: "All",
      },
      restoreCarets: true,
      t: en as Strings,
      onWordDocumentOpened: vi.fn(),
    });
    return { tabState, opening };
  });
  act(() => {
    hook.result.current.tabState.setTabs([{ ...makeBlankTab(), id: "blank" }]);
    hook.result.current.tabState.setActiveTabId("blank");
  });
  return hook;
}

describe("replacing an empty tab with a file", () => {
  it("keeps text typed while the file is still loading", async () => {
    const { result } = setup();
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.opening.replaceTabWithFile(
        "blank",
        "/notes/a.md",
      );
    });
    act(() => {
      result.current.tabState.setTabs((tabs) =>
        tabs.map((tab) =>
          tab.id === "blank" ? { ...tab, content: "typed while loading" } : tab,
        ),
      );
    });
    await act(async () => {
      read.finish("from disk");
      await pending;
    });

    const tabs = result.current.tabState.tabs;
    expect(tabs.find((tab) => tab.id === "blank")?.content).toBe(
      "typed while loading",
    );
    expect(tabs.find((tab) => tab.path === "/notes/a.md")?.content).toBe(
      "from disk",
    );
    expect(result.current.tabState.activeTabId).toBe(
      tabs.find((tab) => tab.path === "/notes/a.md")?.id,
    );
  });
});
