import type { EditAction, EditProposal } from "../types";

/** The edits that only add text: what can land in an empty document without
 *  an Accept step. */
const ADDITIONS: readonly EditAction[] = [
  "append",
  "insert_at_cursor",
  "insert_before",
  "insert_after",
];

/** Picture placeholders in proposed text: a picture line the model wrote
 *  (`moxie-picture:`) or the src a begun picture carries
 *  (`moxie-generated:`). Keep in step with `generated-images.ts`. */
const PICTURE_PLACEHOLDERS = ["moxie-picture:", "moxie-generated:"];

/**
 * Whether a proposal from the request just sent lands in the document as it
 * is written, rather than waiting for Accept: the document was empty when the
 * writer asked, so there is nothing there to compare it against, and the edit
 * only adds text. Anything else keeps Accept - the writer's own text is never
 * replaced without it.
 */
export function writesInPlace(
  documentWasEmpty: boolean,
  proposal: Pick<EditProposal, "action" | "image" | "text">,
): boolean {
  const text = proposal.text ?? "";
  return (
    documentWasEmpty &&
    !proposal.image &&
    !PICTURE_PLACEHOLDERS.some((prefix) => text.includes(prefix)) &&
    ADDITIONS.includes(proposal.action)
  );
}
