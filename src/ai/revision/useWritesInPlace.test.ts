// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { EditProposal } from "../types";
import type { PendingPreview } from "./pending-edit-plugin";
import type { PendingStatus } from "./usePendingEdits";
import { useWritesInPlace } from "./useWritesInPlace";

/** A settled preview of an edit, as the plugin shows it. */
function preview(callId: string, streaming = false): PendingPreview {
  return {
    callId,
    proposal: { action: "append", text: "The keeper woke." },
    from: 0,
    to: 0,
    expectedText: "",
    replacement: "The keeper woke.",
    streaming: streaming || undefined,
  };
}

function setup({
  empty = true,
  accept = vi.fn(() => true),
}: { empty?: boolean; accept?: (callId: string) => boolean } = {}) {
  const props = {
    documentIsEmpty: () => empty,
    previews: [] as PendingPreview[],
    status: () => "expired" as PendingStatus,
    accept,
  };
  const hook = renderHook((p: typeof props) => useWritesInPlace(p), {
    initialProps: props,
  });
  const arrive = (callId: string, proposal: EditProposal, streaming = false) =>
    act(() =>
      hook.result.current([
        { callId, proposal, streaming: streaming || undefined },
      ]),
    );
  return { ...hook, arrive, accept };
}

it("applies the first writing into an empty document once it can be decided", () => {
  const { arrive, rerender, accept } = setup();
  arrive("c1", { action: "append", text: "The keeper woke." });
  expect(accept).not.toHaveBeenCalled();

  rerender({
    documentIsEmpty: () => true,
    previews: [preview("c1")],
    status: () => "pending",
    accept,
  });
  expect(accept).toHaveBeenCalledWith("c1");

  // Applied once: a later render doesn't apply it again.
  rerender({
    documentIsEmpty: () => true,
    previews: [preview("c1")],
    status: () => "pending",
    accept,
  });
  expect(accept).toHaveBeenCalledTimes(1);
});

it("waits while the text is still being written in", () => {
  const { arrive, rerender, accept } = setup();
  arrive("c1", { action: "append", text: "The keeper woke." });
  rerender({
    documentIsEmpty: () => true,
    previews: [preview("c1", true)],
    status: () => "streaming",
    accept,
  });
  expect(accept).not.toHaveBeenCalled();
});

it("leaves a proposal the writer stopped to decide", () => {
  const { arrive, rerender, accept } = setup();
  // A stop freezes what streamed as a decidable draft; it was never a
  // completed call, so it keeps its Accept.
  arrive("c1", { action: "append", text: "The keeper" }, true);
  rerender({
    documentIsEmpty: () => true,
    previews: [preview("c1")],
    status: () => "pending",
    accept,
  });
  expect(accept).not.toHaveBeenCalled();
});

it("keeps Accept once the document has text of its own", () => {
  const { arrive, rerender, accept } = setup({ empty: false });
  arrive("c1", { action: "append", text: "The keeper woke." });
  rerender({
    documentIsEmpty: () => false,
    previews: [preview("c1")],
    status: () => "pending",
    accept,
  });
  expect(accept).not.toHaveBeenCalled();
});

it("never writes over the writer's text without Accept", () => {
  const { arrive, rerender, accept } = setup();
  arrive("c1", { action: "replace", block: "k3f9", text: "New." });
  rerender({
    documentIsEmpty: () => true,
    previews: [preview("c1")],
    status: () => "pending",
    accept,
  });
  expect(accept).not.toHaveBeenCalled();
});
