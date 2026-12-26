// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useExternalChangeReload } from "./useExternalChangeReload";
import type { DocTab } from "./doc-tabs";
import { fs } from "../platform/ipc";

vi.mock("../platform/ipc", () => ({
  fs: {
    fileMtimeMs: vi.fn(),
    readTextFile: vi.fn(),
  },
}));
vi.mock("../platform/this-window", () => ({
  thisWindow: () => ({ onFocusChanged: () => Promise.resolve(() => {}) }),
}));
const flushMock = vi.fn((id: string) => {
  void id;
  return null as string | null;
});
vi.mock("../editor/editor-flush", () => ({
  flushEditor: (id: string) => flushMock(id),
}));

const tab: DocTab = {
  id: "watched",
  path: "/notes/long.md",
  content: "# Long\n",
  savedContent: "# Long\n",
  diskMtime: 1,
  reloadKey: 0,
  sourceMode: false,
} as DocTab;

beforeEach(() => {
  vi.useFakeTimers();
  flushMock.mockReset();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

it("the 1.5s poll flushes no editor until a file's time changes", async () => {
  vi.mocked(fs.fileMtimeMs).mockResolvedValue(1);
  vi.mocked(fs.readTextFile).mockResolvedValue({
    text: "# Long\n",
    encoding: "Utf8",
  });
  const tabRef = { current: [tab] };
  const active = document.createElement("div");
  active.dataset.activeTab = "true";
  active.dataset.tabId = tab.id;
  document.body.appendChild(active);
  renderHook(() => useExternalChangeReload(tabRef, vi.fn()));
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
  }
  expect(fs.fileMtimeMs).toHaveBeenCalled();
  expect(flushMock).not.toHaveBeenCalled();

  vi.mocked(fs.fileMtimeMs).mockResolvedValue(2);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500);
  });
  expect(flushMock).toHaveBeenCalledTimes(1);
});
