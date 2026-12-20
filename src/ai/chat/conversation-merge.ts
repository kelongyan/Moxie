import type { AgentTurn } from "../types";

function sameTurn(a: AgentTurn, b: AgentTurn): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "ToolCall" && b.kind === "ToolCall")
    return (
      a.call_id === b.call_id &&
      a.name === b.name &&
      a.arguments === b.arguments
    );
  if (a.kind === "ToolResult" && b.kind === "ToolResult")
    return a.call_id === b.call_id && a.output === b.output;
  if (a.kind === "User" && b.kind === "User")
    return (
      a.text === b.text &&
      JSON.stringify(a.images ?? []) === JSON.stringify(b.images ?? [])
    );
  if (a.kind === "Assistant" && b.kind === "Assistant")
    return (
      a.text === b.text &&
      JSON.stringify(a.sources ?? []) === JSON.stringify(b.sources ?? [])
    );
  return false;
}

function startsWith(turns: AgentTurn[], prefix: AgentTurn[]): boolean {
  return prefix.every((turn, index) => sameTurn(turns[index], turn));
}

/**
 * Re-embeds the conversation from the detached window without losing turns
 * added in either place. Both copies normally share a prefix: the window has
 * the later copy, so the longer one wins. If both advanced, the common
 * prefix stays and unseen trailing turns are kept in their existing order.
 */
export function mergeConversationTurns(
  existing: AgentTurn[],
  incoming: AgentTurn[],
): AgentTurn[] {
  if (incoming.length === 0) return existing;
  if (existing.length === 0) return incoming;
  if (startsWith(incoming, existing)) return incoming;
  if (startsWith(existing, incoming)) return existing;

  for (
    let overlap = Math.min(existing.length, incoming.length);
    overlap > 0;
    overlap--
  ) {
    if (startsWith(incoming, existing.slice(-overlap))) {
      const merged = [...existing];
      for (const turn of incoming.slice(overlap)) {
        if (!merged.some((kept) => sameTurn(kept, turn))) merged.push(turn);
      }
      return merged;
    }
  }

  const merged = [...existing];
  for (const turn of incoming) {
    if (!merged.some((kept) => sameTurn(kept, turn))) merged.push(turn);
  }
  return merged;
}
