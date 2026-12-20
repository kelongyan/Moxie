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

function setup({ empty = true }: { empty?: boolean } = {}) {
  const accept = vi.fn((callId: string) => callId !== "");
  let token: unknown = { version: 1 };
  let isEmpty = empty;
  const documentIsEmpty = vi.fn(() => isEmpty);
  const autoApplied = { current: new Set<string>() };
  const props = {
    documentIsEmpty,
    documentToken: () => token,
    previews: [] as PendingPreview[],
    status: (() => "expired") as (callId: string) => PendingStatus,
    accept,
    autoApplied,
  };
  const hook = renderHook((p: typeof props) => useWritesInPlace(p), {
    initialProps: props,
  });
  const arrive = (
    callId: string,
    proposal: EditProposal = { action: "append", text: "The keeper woke." },
    source: { streaming?: boolean; stopped?: boolean } = {},
  ) =>
    act(() =>
      hook.result.current.arrive([
        {
          callId,
          proposal,
          streaming: source.streaming || undefined,
          stopped: source.stopped || undefined,
        },
      ]),
    );
  const settle = (ids: string[], status: PendingStatus = "pending") =>
    hook.rerender({
      ...props,
      previews: ids.map((id) => preview(id)),
      status: () => status,
      accept,
    });
  return {
    ...hook,
    accept,
    documentIsEmpty,
    arrive,
    settle,
    autoApplied: autoApplied.current,
    changeDocument: () => {
      token = { version: 2 };
    },
    setEmpty: (value: boolean) => {
      isEmpty = value;
    },
  };
}

it("applies the first writing into an empty document once it can be decided", () => {
  const { arrive, settle, accept, autoApplied } = setup();
  arrive("c1");
  expect(accept).not.toHaveBeenCalled();
  expect(autoApplied.has("c1")).toBe(true);

  settle(["c1"]);
  expect(accept).toHaveBeenCalledWith("c1");
  expect(autoApplied.has("c1")).toBe(false);

  // Applied once: a later render doesn't apply it again.
  settle(["c1"]);
  expect(accept).toHaveBeenCalledTimes(1);
});

it("waits while the text is still being written in", () => {
  const { arrive, settle, accept, documentIsEmpty } = setup();
  arrive("c1", { action: "append", text: "The keeper" }, { streaming: true });
  expect(documentIsEmpty).not.toHaveBeenCalled();
  settle(["c1"], "streaming");
  expect(accept).not.toHaveBeenCalled();
});

it("applies a call that completes after its streaming preview arrived", () => {
  const { arrive, settle, accept } = setup();
  arrive("c1", { action: "append", text: "The keeper" }, { streaming: true });
  arrive("c1", { action: "append", text: "The keeper woke." });
  settle(["c1"]);
  expect(accept).toHaveBeenCalledWith("c1");
});

it("leaves a proposal the writer stopped to decide", () => {
  const { arrive, settle, accept } = setup();
  // A stop freezes what streamed as a final draft; it must keep its Accept.
  arrive("c1", { action: "append", text: "The keeper" }, { stopped: true });
  settle(["c1"]);
  expect(accept).not.toHaveBeenCalled();
});

it("does not land a call the exchange stopped before its result", () => {
  const { arrive, settle, accept, result, changeDocument } = setup();
  arrive("c1");
  // The call had completed, so it was marked; a stop takes it back.
  act(() => result.current.unmark(["c1"]));
  changeDocument();
  settle(["c1"]);
  expect(accept).not.toHaveBeenCalled();
});

it("leaves the text a proposal once the writer changed the document", () => {
  const { arrive, settle, accept, changeDocument } = setup();
  arrive("c1");
  changeDocument();
  settle(["c1"]);
  expect(accept).not.toHaveBeenCalled();
});

it("leaves the text a proposal once the document is no longer empty", () => {
  const { arrive, settle, accept, setEmpty } = setup();
  arrive("c1");
  setEmpty(false);
  settle(["c1"]);
  expect(accept).not.toHaveBeenCalled();
});

it("lands several additions cleared against the same document", () => {
  const { arrive, settle, accept } = setup();
  arrive("c1", { action: "append", text: "First." });
  arrive("c2", { action: "append", text: "Second." });
  settle(["c1", "c2"]);
  expect(accept.mock.calls.map(([id]) => id)).toEqual(["c1", "c2"]);
});

it("keeps Accept once the document has text of its own", () => {
  const { arrive, settle, accept } = setup({ empty: false });
  arrive("c1");
  settle(["c1"]);
  expect(accept).not.toHaveBeenCalled();
});

it("never writes over the writer's text without Accept", () => {
  const { arrive, settle, accept } = setup();
  arrive("c1", { action: "replace", block: "k3f9", text: "New." });
  settle(["c1"]);
  expect(accept).not.toHaveBeenCalled();
});

it("leaves a proposal with a picture placeholder to its own Accept", () => {
  const { arrive, settle, accept } = setup();
  arrive("c1", {
    action: "append",
    text: "![alt](moxie-picture:16:9 a harbour)",
  });
  settle(["c1"]);
  expect(accept).not.toHaveBeenCalled();
});
