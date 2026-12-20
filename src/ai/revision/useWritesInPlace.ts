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
 * undecided), and only text that is added (nothing is rewritten). Later
 * requests find text in the document and keep their Accept step.
 *
 * Returns the function `addPreviews` calls with the proposals it placed.
 */
export function useWritesInPlace({
  documentIsEmpty,
  previews,
  status,
  accept,
}: {
  /** Whether the document on screen holds no text. */
  documentIsEmpty: () => boolean;
  previews: PendingPreview[];
  status: (callId: string) => PendingStatus;
  accept: (callId: string) => boolean;
}) {
  // Proposals waiting for the typewriter to finish, so they can be applied.
  const marked = useRef(new Set<string>());

  // Once the typewriter settles a marked proposal it is decidable: it goes in
  // as it reads, one transaction, so a single Undo brings it back as a
  // proposal. `expired` is also a proposal not shown yet (its blocks moved
  // before it was placed), so only a decision ends the wait.
  useEffect(() => {
    for (const callId of [...marked.current]) {
      const state = status(callId);
      if (state === "pending") {
        marked.current.delete(callId);
        accept(callId);
      } else if (state !== "streaming" && state !== "expired") {
        marked.current.delete(callId);
      }
    }
  }, [previews, status, accept]);

  return useCallback(
    (
      placed: {
        callId: string;
        proposal: EditProposal;
        streaming?: boolean;
      }[],
    ) => {
      const empty = documentIsEmpty();
      if (!empty) return;
      for (const p of placed)
        if (!p.streaming && writesInPlace(empty, p.proposal))
          marked.current.add(p.callId);
    },
    [documentIsEmpty],
  );
}
