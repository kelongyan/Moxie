import type { EditAction, EditProposal } from "../types";

/** The edits that only add text: what can land in an empty document without
 *  an Accept step. */
const ADDITIONS: readonly EditAction[] = [
  "append",
  "insert_at_cursor",
  "insert_before",
  "insert_after",
];

/**
 * Whether a proposal from the request just sent lands in the document as it
 * is written, rather than waiting for Accept: the document was empty when the
 * writer asked, so there is nothing there to compare it against, and the edit
 * only adds text. Anything else keeps Accept - the writer's own text is never
 * replaced without it.
 */
export function writesInPlace(
  documentWasEmpty: boolean,
  proposal: Pick<EditProposal, "action" | "image">,
): boolean {
  return (
    documentWasEmpty && !proposal.image && ADDITIONS.includes(proposal.action)
  );
}
