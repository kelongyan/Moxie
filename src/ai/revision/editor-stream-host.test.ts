import { expect, it, vi } from "vitest";
import { makeStreamHost, type StreamArrival } from "./editor-stream-host";
import type { SelectionTarget } from "./usePendingEdits";

function host(target: SelectionTarget | null) {
  const targetRef = { current: target };
  const supersede = { current: false };
  const arrivals: {
    proposals: StreamArrival[];
    target: SelectionTarget | null;
    supersede?: { current: boolean };
  }[] = [];
  const addPreviews = vi.fn(
    (
      proposals: StreamArrival[],
      resolved: SelectionTarget | null,
      flag?: { current: boolean },
    ) => {
      arrivals.push({ proposals, target: resolved, supersede: flag });
    },
  );
  const { stream, handle } = makeStreamHost({
    target: targetRef,
    supersede,
    addPreviews,
    discard: vi.fn(),
    animated: () => false,
    blocksNow: () => [],
  });
  return { stream, handle, addPreviews, arrivals, targetRef, supersede };
}

const selection = (markdown: string): SelectionTarget => ({
  range: { from: 0, to: markdown.length },
  selectionMarkdown: markdown,
  cursor: null,
});

it("keeps the panel's and Quick Ask's targets, drafts and supersede flags apart", () => {
  const panel = host(selection("Alpha"));
  const quick = host(selection("Beta"));
  panel.handle({ type: "toolStart", callId: "p1", name: "propose_edit" });
  panel.handle({
    type: "toolArgsDelta",
    callId: "p1",
    delta: '{"action":"replace","anchor":"Alpha","text":"A new sentence."}',
  });
  quick.handle({ type: "toolStart", callId: "q1", name: "propose_edit" });
  quick.handle({
    type: "toolArgsDelta",
    callId: "q1",
    delta: '{"action":"replace","anchor":"Beta","text":"B"}',
  });
  expect(panel.arrivals.at(-1)?.target?.selectionMarkdown).toBe("Alpha");
  expect(quick.arrivals.at(-1)?.target?.selectionMarkdown).toBe("Beta");
  expect(panel.arrivals.at(-1)?.supersede).toBe(panel.supersede);
  expect(quick.arrivals.at(-1)?.supersede).toBe(quick.supersede);

  // Quick Ask's exchange ends while the panel is still writing: the panel's
  // draft is not finalized or discarded by it.
  quick.stream.finish("stopped");
  panel.handle({
    type: "turn",
    turn: {
      kind: "ToolCall",
      call_id: "p1",
      name: "propose_edit",
      arguments:
        '{"action":"replace","anchor":"Alpha","text":"A new sentence."}',
    },
  });
  expect(panel.arrivals.at(-1)?.proposals[0].proposal.text).toBe(
    "A new sentence.",
  );
  // The panel's own call is still the one waiting for its result.
  expect(panel.stream.finish("stopped")).toEqual([{ callId: "p1" }]);
});
