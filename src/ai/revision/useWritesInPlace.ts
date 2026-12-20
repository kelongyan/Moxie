import { useCallback, useEffect, useRef } from "react";
import type { EditProposal } from "../types";
import type { PendingPreview } from "./pending-edit-plugin";
import type { PendingStatus } from "./usePendingEdits";
import { writesInPlace } from "./writes-in-place";

/**
 * Applies the AI's first writing into an empty document as it is written:
 * the writer asked for text there, so it lands instead of waiting for Accept.
 *
 * Only a completed proposal is marked (a Stop or failure leaves its draft
 * undecided), only text that is added (nothing is rewritten), and only while
 * the document is still exactly as it was when the text arrived: anything the
 * writer does in the meantime leaves it a proposal. Later requests find text
 * in the document and keep their Accept step.
 *
 * `arrive` is what `addPreviews` calls with the proposals it placed; `unmark`
 * takes back calls the exchange stopped before they could land.
 */
export function useWritesInPlace({
  documentIsEmpty,
  documentToken,
  previews,
  status,
  accept,
  autoApplied,
}: {
  /** Whether the document on screen holds no text. */
  documentIsEmpty: () => boolean;
  /** Changes whenever the document changes: the editor's doc object. */
  documentToken: () => unknown;
  previews: PendingPreview[];
  status: (callId: string) => PendingStatus;
  accept: (callId: string) => boolean;
  /** Call ids landing straight into the document: kept out of the review
   *  bar while they settle. */
  autoApplied: { current: Set<string> };
}) {
  // Proposals waiting for the typewriter to finish, with the document they
  // were placed against.
  const marked = useRef(new Map<string, unknown>());
  // Calls the exchange stopped: never land on their own, even if the send's
  // returned turns deliver them again.
  const blocked = useRef(new Set<string>());

  // Once the typewriter settles a marked proposal it is decidable: it goes in
  // as it reads, one transaction, so a single Undo brings it back as a
  // proposal. `expired` is also a proposal not shown yet (its blocks moved
  // before it was placed), so only a decision ends the wait.
  useEffect(() => {
    const ready: string[] = [];
    for (const [callId, token] of [...marked.current]) {
      const state = status(callId);
      if (state === "pending") {
        // The writer typed, or something else changed the document, while
        // the text was being written in: it stays a proposal.
        if (documentIsEmpty() && documentToken() === token) ready.push(callId);
        autoApplied.current.delete(callId);
        marked.current.delete(callId);
      } else if (state !== "streaming" && state !== "expired") {
        autoApplied.current.delete(callId);
        marked.current.delete(callId);
      }
    }
    // All were checked against the same document; accepting the first
    // changes it, which is why the rest are already in `ready`.
    for (const callId of ready) accept(callId);
  }, [previews, status, accept, documentIsEmpty, documentToken, autoApplied]);

  const arrive = useCallback(
    (
      placed: readonly {
        callId: string;
        proposal: EditProposal;
        streaming?: boolean;
        stopped?: boolean;
      }[],
    ) => {
      const completed = placed.filter(
        (p) => !p.streaming && !p.stopped && !blocked.current.has(p.callId),
      );
      if (completed.length === 0) return;
      const empty = documentIsEmpty();
      if (!empty) return;
      const token = documentToken();
      for (const p of completed)
        if (writesInPlace(empty, p.proposal)) {
          marked.current.set(p.callId, token);
          autoApplied.current.add(p.callId);
        }
    },
    [documentIsEmpty, documentToken, autoApplied],
  );

  /** A call the exchange stopped (or failed) must not land on its own. */
  const unmark = useCallback(
    (callIds: readonly string[]) => {
      for (const callId of callIds) {
        marked.current.delete(callId);
        autoApplied.current.delete(callId);
        blocked.current.add(callId);
      }
    },
    [autoApplied],
  );

  return { arrive, unmark };
}
