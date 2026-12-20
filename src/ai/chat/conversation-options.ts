import { storedAgentMode, type AgentMode } from "../../prefs/SettingsContext";
import type { ThinkingLevel } from "../types";
import { readLocalJson, writeLocal } from "../../storage/local";

/** How a conversation's messages were sent, kept so Continue after reopening
 *  it sends the same way (mode, web search, thinking). */
export interface StoredOptions {
  mode: AgentMode;
  webSearch: boolean;
  thinking?: ThinkingLevel;
}

const key = (id: string) => `moxie-agent-options:${id}`;

export function rememberConversationOptions(
  id: string,
  options: StoredOptions,
): void {
  writeLocal(key(id), JSON.stringify(options));
}

export function conversationOptions(id: string): StoredOptions | null {
  const raw = readLocalJson(key(id));
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const mode = storedAgentMode(value.mode);
  if (!mode) return null;
  const thinking =
    value.thinking === "fast" ||
    value.thinking === "auto" ||
    value.thinking === "deep"
      ? value.thinking
      : undefined;
  return {
    mode,
    webSearch: value.webSearch === true,
    ...(thinking ? { thinking } : {}),
  };
}
