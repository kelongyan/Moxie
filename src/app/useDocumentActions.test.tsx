// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocTab } from "../document/doc-tabs";
import type { TabState } from "./tabs/useTabState";
import { useDocumentActions } from "./useDocumentActions";

const mocks = vi.hoisted(() => ({
  move: vi.fn(async () => {}),
  moveConversations: vi.fn(),
}));
vi.mock("../platform/ipc", () => ({ undoFiles: { move: mocks.move } }));
vi.mock("../ai/chat/chat-history", () => ({
  moveConversations: mocks.moveConversations,
}));
vi.mock("../platform/ios-files", () => ({ iosFiles: { share: vi.fn() } }));
vi.mock("../document/ios-recents", () => ({ forgetIOSDocument: vi.fn() }));

const tab = (id: string, path: string): DocTab => ({
  id,
  path,
  content: "",
  savedContent: "",
  diskMtime: 1,
  sourceMode: false,
  reloadKey: 0,
});

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

function setup(tabs: DocTab[]) {
  const state = {
    tabs,
    tabsRef: { current: tabs },
    setTabs: (update: (prev: DocTab[]) => DocTab[]) => {
      state.tabs = update(state.tabs);
      state.tabsRef.current = state.tabs;
    },
    activeTabId: tabs[0].id,
    liveTabs: () => state.tabs,
  } as unknown as TabState;
  return {
    state,
    hook: renderHook(() =>
      useDocumentActions({
        tabState: state,
        openFile: vi.fn(async () => {}),
        saveTab: vi.fn(async () => true),
      }),
    ),
  };
}

describe("document actions", () => {
  it("moves persisted undo history with a file or folder", () => {
    const { hook, state } = setup([tab("a", "/notes/a.md")]);
    act(() => hook.result.current.entryMoved("/notes", "/archive"));
    expect(mocks.move).toHaveBeenCalledWith("/notes", "/archive");
    expect(state.tabs[0].path).toBe("/archive/a.md");
  });

  it("moves persisted undo history when a document is renamed", () => {
    const { hook } = setup([tab("a", "/notes/a.md")]);
    act(() =>
      hook.result.current.documentRenamed("/notes/a.md", "/notes/b.md"),
    );
    expect(mocks.move).toHaveBeenCalledWith("/notes/a.md", "/notes/b.md");
  });
});
