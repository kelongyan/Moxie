import { useEffect } from "react";
import { setEditorHeld } from "../document/editor-held";
import { undecidedIn } from "../document/undecided";
import type { PendingStatus } from "../ai/revision/usePendingEdits";

/** Keeps a hidden tab's editor loaded while Moxie AI is still writing, a
 *  proposal or review is open in it, or changes wait to be decided.
 *  Finished chats live in chat history and don't pin an editor forever. */
export function useHeldWhileBusy({
  tabId,
  filePath,
  chats,
  quickAskOpen,
  statuses,
}: {
  tabId: string;
  filePath: string | null;
  chats: readonly { busy: boolean; history: readonly unknown[] }[];
  quickAskOpen: boolean;
  statuses: Record<string, PendingStatus>;
}): void {
  const held =
    quickAskOpen ||
    chats.some((c) => c.busy) ||
    Object.values(statuses).some((s) => s === "pending" || s === "streaming") ||
    (filePath !== null && undecidedIn(filePath) > 0);
  useEffect(() => {
    setEditorHeld(tabId, held);
  }, [tabId, held]);
  useEffect(() => () => setEditorHeld(tabId, false), [tabId]);
}
