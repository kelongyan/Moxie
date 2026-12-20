import { withoutCitationMarkers } from "../citation-markers";
import { resolveBlockEdit, type SentBlock } from "../doc-blocks";
import { EDIT_ACTIONS, type EditAction, type EditProposal } from "../types";

/** A string field scanned out of an incomplete JSON fragment: what has
 *  arrived of its value, and whether the closing quote has been seen. */
export interface PartialString {
  value: string;
  complete: boolean;
}

/**
 * Best-effort scanner for a propose_edit `arguments` string still streaming
 * in: returns every flat string field whose value has started, however the
 * fragment ends. Display only; parseProposal on the complete arguments wins.
 */
const SIMPLE_ESCAPES: Record<string, string> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

type ScanState =
  | "start"
  | "key"
  | "keyString"
  | "keyEscape"
  | "keyUnicode"
  | "colon"
  | "value"
  | "valueString"
  | "valueEscape"
  | "valueUnicode"
  | "skipValue"
  | "afterValue"
  | "done";

/**
 * Incremental form of the partial-arguments scanner. Tool arguments arrive in
 * many small deltas; rescanning the whole accumulated string made a long edit
 * quadratic. Each character is visited once here, and `snapshot()` is the
 * same shape `parsePartialToolArgs` returns.
 */
export class PartialToolArgsStream {
  private fields: Record<string, PartialString> = {};
  private state: ScanState = "start";
  private key = "";
  private valueKey = "";
  private unicode = "";

  feed(fragment: string): void {
    for (let i = 0; i < fragment.length && this.state !== "done"; i++)
      this.step(fragment[i]);
  }

  snapshot(): Record<string, PartialString> {
    return { ...this.fields };
  }

  private step(ch: string): void {
    const whitespace = /\s/.test(ch);
    switch (this.state) {
      case "start":
        if (ch === "{") this.state = "key";
        else if (!whitespace) this.state = "done";
        return;
      case "key":
        if (whitespace || ch === ",") return;
        if (ch === "}") this.state = "done";
        else if (ch === '"') {
          this.key = "";
          this.state = "keyString";
        } else this.state = "done";
        return;
      case "keyString":
        if (ch === "\\") this.state = "keyEscape";
        else if (ch === '"') this.state = "colon";
        else this.key += ch;
        return;
      case "keyEscape":
        if (ch === "u") {
          this.unicode = "";
          this.state = "keyUnicode";
        } else {
          this.key += SIMPLE_ESCAPES[ch] ?? ch;
          this.state = "keyString";
        }
        return;
      case "keyUnicode":
        this.unicode += ch;
        if (this.unicode.length === 4) {
          const code = parseInt(this.unicode, 16);
          if (!Number.isNaN(code)) this.key += String.fromCharCode(code);
          this.state = "keyString";
        }
        return;
      case "colon":
        if (whitespace) return;
        if (ch === ":") this.state = "value";
        else if (ch === "}") this.state = "done";
        else this.state = "done";
        return;
      case "value":
        if (whitespace) return;
        if (ch === '"') {
          this.valueKey = this.key;
          this.fields[this.valueKey] = { value: "", complete: false };
          this.state = "valueString";
        } else if (ch === "}") this.state = "done";
        else this.state = "skipValue";
        return;
      case "valueString":
        if (ch === "\\") this.state = "valueEscape";
        else if (ch === '"') {
          this.fields[this.valueKey].complete = true;
          this.state = "afterValue";
        } else this.fields[this.valueKey].value += ch;
        return;
      case "valueEscape":
        if (ch === "u") {
          this.unicode = "";
          this.state = "valueUnicode";
        } else {
          this.fields[this.valueKey].value += SIMPLE_ESCAPES[ch] ?? ch;
          this.state = "valueString";
        }
        return;
      case "valueUnicode":
        this.unicode += ch;
        if (this.unicode.length === 4) {
          const code = parseInt(this.unicode, 16);
          if (!Number.isNaN(code))
            this.fields[this.valueKey].value += String.fromCharCode(code);
          this.state = "valueString";
        }
        return;
      case "skipValue":
        if (ch === ",") this.state = "key";
        else if (ch === "}") this.state = "done";
        return;
      case "afterValue":
        if (whitespace) return;
        if (ch === ",") this.state = "key";
        else if (ch === "}") this.state = "done";
        else this.state = "done";
        return;
      case "done":
        return;
    }
  }
}

export function parsePartialToolArgs(
  fragment: string,
): Record<string, PartialString> {
  const stream = new PartialToolArgsStream();
  stream.feed(fragment);
  return stream.snapshot();
}

/** A streaming proposal that already knows where it lands: `proposal.text`
 *  holds what has arrived of the text so far (possibly empty). */
export interface DraftProposal {
  proposal: EditProposal;
  /** True once the `text` value's closing quote arrived. */
  textComplete: boolean;
}

/**
 * The earliest point a streaming propose_edit can be placed: the action is
 * known and any anchor is quoted in full. Null until then.
 */
export function draftProposal(
  fragment: string,
  /** The document's blocks as they are now, for an edit that names its
   *  block. */
  blocks?: SentBlock[],
): DraftProposal | null {
  return draftProposalFromFields(parsePartialToolArgs(fragment), blocks);
}

/** The same decision when the fields were already parsed incrementally. */
export function draftProposalFromFields(
  fields: Record<string, PartialString>,
  blocks?: SentBlock[],
): DraftProposal | null {
  const action = fields.action;
  if (!action?.complete) return null;
  if (!EDIT_ACTIONS.includes(action.value as EditAction)) return null;
  const needsAnchor =
    action.value !== "append" && action.value !== "replace_selection";
  const anchor = fields.anchor;
  // Named by its block: placed once the run's end is known too - its own
  // `last_block`, or a field written after it (schema order: block,
  // context, last_block, reason, text).
  if (fields.block?.value && blocks !== undefined) {
    if (!fields.block.complete) return null;
    const runKnown =
      fields.last_block?.complete || !!fields.reason || !!fields.text;
    if (!runKnown) return null;
    const text = withoutCitationMarkers(
      fields.text?.value ?? "",
      !fields.text?.complete,
    );
    const resolved = resolveBlockEdit(blocks, {
      action: action.value,
      block: fields.block.value,
      lastBlock: fields.last_block?.value || undefined,
      anchor: anchor?.complete && anchor.value ? anchor.value : undefined,
      text,
    });
    if (!resolved) return null;
    return {
      proposal: { ...resolved, action: resolved.action as EditAction },
      textComplete: fields.text?.complete ?? false,
    };
  }
  if (needsAnchor && !anchor?.complete) return null;
  // Quoted without a block - text proposed and not decided yet - only
  // once the text begins: a `block` the model writes after its quote
  // comes before that, and the draft would otherwise be placed by the
  // quote alone, nowhere.
  if (needsAnchor && action.value !== "delete" && !fields.text) return null;

  return {
    proposal: {
      action: action.value as EditAction,
      anchor: needsAnchor ? anchor?.value : undefined,
      // Without the citation markers an OpenAI model may put in: the anchor
      // quotes the document.
      text: withoutCitationMarkers(
        fields.text?.value ?? "",
        !fields.text?.complete,
      ),
    },
    textComplete: fields.text?.complete ?? false,
  };
}
