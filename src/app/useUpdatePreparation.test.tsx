// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushDraftSnapshots } from "../document/draft-autosave";
import { acknowledgeUpdatePrepare } from "../platform/updater";
import { flushPendingWrites } from "../storage/pending-writes";
import { useUpdatePreparation } from "./useUpdatePreparation";

const state = vi.hoisted(() => ({
  handler: null as ((event: { payload: number }) => Promise<void>) | null,
}));

vi.mock("../platform/events", () => ({
  listenToThisWindow: vi.fn(
    async (
      _event: string,
      handler: (event: { payload: number }) => Promise<void>,
    ) => {
      state.handler = handler;
      return () => {};
    },
  ),
  unlistenAll: vi.fn(() => () => {}),
}));
vi.mock("../platform/updater", () => ({
  acknowledgeUpdatePrepare: vi.fn(async () => {}),
}));
vi.mock("../document/draft-autosave", () => ({
  flushDraftSnapshots: vi.fn(async () => true),
}));
vi.mock("../storage/pending-writes", () => ({
  flushPendingWrites: vi.fn(async () => {}),
}));

beforeEach(() => {
  vi.clearAllMocks();
  state.handler = null;
  vi.mocked(flushDraftSnapshots).mockResolvedValue(true);
});

describe("useUpdatePreparation", () => {
  it("saves drafts and acknowledges the updater request", async () => {
    renderHook(() => useUpdatePreparation());
    await waitFor(() => expect(state.handler).not.toBeNull());
    await act(async () => {
      await state.handler?.({ payload: 7 });
    });
    expect(flushDraftSnapshots).toHaveBeenCalled();
    expect(flushPendingWrites).toHaveBeenCalled();
    expect(acknowledgeUpdatePrepare).toHaveBeenCalledWith(7, true);
  });

  it("reports a blocked window when draft recovery cannot preserve dirty tabs", async () => {
    vi.mocked(flushDraftSnapshots).mockResolvedValueOnce(false);
    renderHook(() => useUpdatePreparation());
    await waitFor(() => expect(state.handler).not.toBeNull());
    await act(async () => {
      await state.handler?.({ payload: 8 });
    });
    expect(flushPendingWrites).not.toHaveBeenCalled();
    expect(acknowledgeUpdatePrepare).toHaveBeenLastCalledWith(8, false);
  });
});
