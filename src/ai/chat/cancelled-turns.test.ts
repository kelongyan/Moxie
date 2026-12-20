import { describe, expect, it } from "vitest";
import {
  keepCancelledTurns,
  proposalArguments,
  stoppedDraftTurns,
  STOPPED_TOOL_RESULT,
} from "./cancelled-turns";
import type { AgentTurn } from "../types";

const user: AgentTurn = { kind: "User", text: "continue the draft" };

describe("keepCancelledTurns", () => {
  it("drops an exchange stopped before anything streamed", () => {
    expect(keepCancelledTurns([user], "")).toEqual([]);
    expect(keepCancelledTurns([user], "   ")).toEqual([]);
  });

  it("keeps the partial reply as a final assistant turn", () => {
    expect(keepCancelledTurns([user], "The story then")).toEqual([
      user,
      { kind: "Assistant", text: "The story then" },
    ]);
  });

  it("keeps completed tool turns as they are", () => {
    const call: AgentTurn = {
      kind: "ToolCall",
      call_id: "c1",
      name: "propose_edit",
      arguments: "{}",
    };
    const result: AgentTurn = {
      kind: "ToolResult",
      call_id: "c1",
      output: "Edit proposed.",
    };
    expect(keepCancelledTurns([user, call, result], "")).toEqual([
      user,
      call,
      result,
    ]);
  });

  it("closes a tool call the stop left unanswered", () => {
    const call: AgentTurn = {
      kind: "ToolCall",
      call_id: "c1",
      name: "search_document",
      arguments: "{}",
    };
    expect(keepCancelledTurns([user, call], "half a sen")).toEqual([
      user,
      call,
      { kind: "ToolResult", call_id: "c1", output: STOPPED_TOOL_RESULT },
      { kind: "Assistant", text: "half a sen" },
    ]);
  });
});

describe("stoppedDraftTurns", () => {
  it("records a stopped draft as the call the model made and its result", () => {
    const turns = stoppedDraftTurns([
      {
        callId: "e1",
        proposal: {
          action: "replace",
          block: "k3f9",
          lastBlock: "m2p1",
          anchor: "Old text.",
          text: "New text.",
        },
      },
      { callId: "g1" },
    ]);
    expect(turns).toEqual([
      {
        kind: "ToolCall",
        call_id: "e1",
        name: "propose_edit",
        arguments: JSON.stringify({
          action: "replace",
          block: "k3f9",
          last_block: "m2p1",
          anchor: "Old text.",
          text: "New text.",
        }),
      },
      { kind: "ToolResult", call_id: "e1", output: STOPPED_TOOL_RESULT },
    ]);
    // A call without a kept proposal (one whose result never came) adds
    // nothing: its own call turn is already in the streamed history.
    expect(stoppedDraftTurns([{ callId: "g1" }])).toEqual([]);
  });

  it("writes a proposal's fields as the tool arguments", () => {
    expect(proposalArguments({ action: "append", text: "Hi." })).toBe(
      JSON.stringify({ action: "append", text: "Hi." }),
    );
  });
});
