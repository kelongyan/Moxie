// @vitest-environment jsdom
import { beforeAll, beforeEach, expect, it } from "vitest";
import { installTestLocalStorage } from "../../dev/test-local-storage";
import {
  conversationOptions,
  rememberConversationOptions,
} from "./conversation-options";

beforeAll(installTestLocalStorage);
beforeEach(() => localStorage.clear());

it("keeps how a conversation was sent, for Continue after reopening", () => {
  expect(conversationOptions("c1")).toBeNull();
  rememberConversationOptions("c1", {
    mode: "write",
    webSearch: true,
    thinking: "deep",
  });
  expect(conversationOptions("c1")).toEqual({
    mode: "write",
    webSearch: true,
    thinking: "deep",
  });
  // Another conversation has its own options.
  expect(conversationOptions("c2")).toBeNull();
});

it("reads legacy Revise as Write and drops a bad thinking level", () => {
  localStorage.setItem(
    "moxie-agent-options:c3",
    JSON.stringify({ mode: "revise", webSearch: false, thinking: "turbo" }),
  );
  expect(conversationOptions("c3")).toEqual({
    mode: "write",
    webSearch: false,
  });
});
