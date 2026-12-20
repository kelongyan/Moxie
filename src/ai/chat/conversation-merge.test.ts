import { describe, expect, it } from "vitest";
import type { AgentTurn } from "../types";
import { mergeConversationTurns } from "./conversation-merge";

const user = (text: string): AgentTurn => ({ kind: "User", text });
const assistant = (text: string): AgentTurn => ({ kind: "Assistant", text });

describe("merging a detached conversation back", () => {
  it("keeps turns added in the detached window", () => {
    const existing = [user("one")];
    const incoming = [user("one"), assistant("two")];
    expect(mergeConversationTurns(existing, incoming)).toEqual(incoming);
  });

  it("does not drop turns the editor kept while the window was away", () => {
    const existing = [user("one"), assistant("two")];
    const incoming = [user("one"), assistant("two"), user("three")];
    expect(mergeConversationTurns(existing, incoming)).toEqual(incoming);
  });

  it("merges overlapping trails without duplicating the shared turns", () => {
    const existing = [user("one"), assistant("two")];
    const incoming = [assistant("two"), user("three")];
    expect(mergeConversationTurns(existing, incoming)).toEqual([
      user("one"),
      assistant("two"),
      user("three"),
    ]);
  });

  it("keeps a stopped tool call once", () => {
    const call: AgentTurn = {
      kind: "ToolCall",
      call_id: "call-1",
      name: "propose_edit",
      arguments: "{}",
    };
    expect(
      mergeConversationTurns(
        [user("one"), call],
        [user("one"), call, assistant("after")],
      ),
    ).toEqual([user("one"), call, assistant("after")]);
  });
});
