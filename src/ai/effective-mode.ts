import type { AgentMode } from "../prefs/SettingsContext";
import type { DocumentSnapshot } from "./doc-markdown";

/** Whether a document holds nothing at all: no text, picture, table or rule. */
export function documentIsEmpty(
  document: Pick<DocumentSnapshot, "markdown">,
): boolean {
  // The handoff from an older window or a test may carry no snapshot yet.
  return (document?.markdown ?? "").trim() === "";
}

/**
 * The mode a new conversation starts in: a document with nothing in it opens
 * in Write - there is nothing to review yet, and the writer opened the chat
 * to have text put there. A document with content keeps the Settings default.
 */
export function effectiveAgentMode(
  document: Pick<DocumentSnapshot, "markdown">,
  defaultMode: AgentMode,
): AgentMode {
  return documentIsEmpty(document) ? "write" : defaultMode;
}
