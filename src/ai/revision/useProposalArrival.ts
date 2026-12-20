import { useCallback, useRef } from "react";
import { editorViewCtx } from "@milkdown/kit/core";
import type { EditorRunner } from "../../editor/useEditorRunner";
import type { EditProposal } from "../types";
import type { SelectionTarget } from "./pending-place";
import type { StreamArrival } from "./editor-stream-host";
import type { usePendingEdits } from "./usePendingEdits";
import { pendingEditKey, stoppedRewrite } from "./pending-edit-plugin";
import { generatedIdsIn } from "./generated-images";

/**
 * How streamed proposals enter the editor: stopped rewrites keep only what
 * completed, edits of undecided text join that proposal, and a newer request
 * supersedes the previews it stands on. Kept apart from the conversation and
 * history wiring in useEditorProposals.
 */
export function useProposalArrival({
  run,
  pendingEdits,
  noteArrival,
}: {
  run: EditorRunner;
  pendingEdits: ReturnType<typeof usePendingEdits>;
  noteArrival: (placed: readonly StreamArrival[]) => void;
}) {
  // A new exchange supersedes the undecided previews it overlaps. Quick Ask
  // has its own flag so the two surfaces can write at once.
  const supersedePending = useRef(false);
  const supersedeQuick = useRef(false);
  const earlierPreviews = useRef<Set<string>>(new Set());
  const {
    showPreviews,
    discard,
    replace,
    joinPicture,
    joinEdit,
    withdrawPictures,
  } = pendingEdits;

  const supersededBy = useCallback(
    (added: Set<string>, earlier: Set<string>): string[] =>
      run((ctx) => {
        const previews =
          pendingEditKey.getState(ctx.get(editorViewCtx).state)?.previews ?? [];
        const now = previews.filter((p) => added.has(p.callId));
        return previews
          .filter((old) => earlier.has(old.callId) && !added.has(old.callId))
          .filter((old) => now.some((p) => sameSpot(old, p)))
          .map((old) => old.callId);
      }) ?? [],
    [run],
  );

  const addPreviews = useCallback(
    (
      proposals: StreamArrival[],
      target: SelectionTarget | null,
      supersede: { current: boolean } = supersedePending,
    ) => {
      if (supersede.current) {
        supersede.current = false;
        earlierPreviews.current = new Set(
          run((ctx) =>
            (
              pendingEditKey.getState(ctx.get(editorViewCtx).state)?.previews ??
              []
            ).map((p) => p.callId),
          ) ?? [],
        );
      }
      // A rewrite stopped mid-stream offers what it reads as on screen; one
      // that completed no sentence offers nothing.
      const shown = proposals.flatMap((p) => {
        const kept = p.streaming ? undefined : stoppedRewrite(p.callId);
        if (kept === undefined) return [p];
        if (kept === null) {
          discard(p.callId);
          return [];
        }
        return [{ ...p, proposal: { ...p.proposal, text: kept } }];
      });
      noteArrival(shown);
      // An edit of undecided text goes into that proposal, once it is
      // whole; a streaming one has its own preview until then.
      const text = shown.filter(
        (p) =>
          !p.proposal.image && (p.streaming || !joinEdit(p.callId, p.proposal)),
      );
      if (text.length > 0) showPreviews(text, target);
      const pictures = shown.filter(
        (p) =>
          p.proposal.image &&
          (p.streaming || !joinPicture(p.callId, p.proposal)),
      );
      if (pictures.length > 0) showPreviews(pictures, target);
      // A picture text now carries gives way as a proposal of its own.
      const carried = new Set(
        text.flatMap((p) => generatedIdsIn(p.proposal.text ?? "")),
      );
      if (carried.size > 0)
        withdrawPictures(carried, new Set(text.map((p) => p.callId)));
      const added = new Set(shown.map((p) => p.callId));
      for (const id of supersededBy(added, earlierPreviews.current)) {
        earlierPreviews.current.delete(id);
        replace(id);
      }
    },
    [
      showPreviews,
      discard,
      replace,
      joinPicture,
      joinEdit,
      withdrawPictures,
      supersededBy,
      run,
      noteArrival,
    ],
  );

  return { addPreviews, supersedePending, supersedeQuick };
}

/** Whether two proposals stand on the same spot, of the same kind: their
 *  ranges overlap, or two insertions share a point. */
function sameSpot(
  a: { from: number; to: number; proposal: EditProposal },
  b: { from: number; to: number; proposal: EditProposal },
): boolean {
  if (!!a.proposal.image !== !!b.proposal.image) return false;
  const point = (p: { from: number; to: number }) => p.from === p.to;
  if (point(a) && point(b)) return a.from === b.from;
  if (point(a)) return b.from < a.from && a.from < b.to;
  if (point(b)) return a.from < b.from && b.from < a.to;
  return a.from < b.to && b.from < a.to;
}
