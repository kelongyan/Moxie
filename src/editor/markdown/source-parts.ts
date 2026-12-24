import { remarkCtx, schemaCtx } from "@milkdown/kit/core";
import { createSlice, type Ctx } from "@milkdown/kit/ctx";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { ParserState, type MarkdownNode } from "@milkdown/kit/transformer";
import { blockMarkdown } from "./block-markdown";

/** A file's blocks as it was opened, and reading Markdown back into blocks:
 *  what saving with its own text compares against. */

/** One stretch of the opened file and the top-level blocks it was read into.
 *  `start`/`end` are file offsets; null when it can't be written back. */
export interface SourceUnit {
  nodes: readonly ProseNode[];
  start: number | null;
  end: number | null;
}

/** The opened file, split into the stretches its blocks came from. */
export interface SourceBlocks {
  text: string;
  units: SourceUnit[];
  /** Each unit's first block, to its unit's index. */
  byNode: Map<ProseNode, number>;
  /** What earlier saves worked out, by the blocks they were about, so runs
   *  changed before (after a Replace All, hundreds) are checked only once. */
  memo: SaveMemo;
}

/** A parse that knows which top-level blocks each child of the mdast root
 *  became, and where in the text that child was. */
export interface BlockParse {
  text: string;
  doc: ProseNode;
  /** Per root child: its offsets (null without a position) and blocks. */
  children: { start: number | null; end: number | null; blocks: ProseNode[] }[];
}

/** `text` read the way the editor's parser reads it, noting which blocks
 *  each root child became. */
export function parseBlocks(ctx: Ctx, text: string): BlockParse {
  const remark = ctx.get(remarkCtx);
  const schema = ctx.get(schemaCtx);
  const tree = remark.runSync(remark.parse(text), text) as MarkdownNode;
  const state = new ParserState(schema);
  state.openNode(schema.topNodeType);
  const top = state.top()!;
  const children = ((tree.children ?? []) as MarkdownNode[]).map((child) => {
    const before = top.content.length;
    state.next(child);
    const { position } = child as Positioned;
    return {
      start: position?.start?.offset ?? null,
      end: position?.end?.offset ?? null,
      blocks: top.content.slice(before),
    };
  });
  return { text, doc: state.toDoc(), children };
}

/** The editor's own parse of the text it opened with. */
export const openedParseCtx = createSlice<BlockParse | null>(
  null,
  "openedParse",
);

/** The same block, or one that serializes to the same Markdown. */
export function sameBlock(ctx: Ctx, a: ProseNode, b: ProseNode): boolean {
  return a === b || a.eq(b) || blockMarkdown(ctx, a) === blockMarkdown(ctx, b);
}

/** The blocks a parse of `text` gives, in order. */
export function readBlocks(ctx: Ctx, text: string): ProseNode[] {
  return parseBlocks(ctx, text).children.flatMap((child) => child.blocks);
}

/** A separator between batched pieces. Plain prose paragraphs only are
 *  batched (see `isPlainProse`); fenced code, math blocks, lists, quotes,
 *  HTML and headings go alone, so no fence or container can ever swallow
 *  a separator. */
const BATCH_SEP = "<!--moxie-batch-sep-->";
const NON_PROSE_LINE =
  /^(?:\s*(?:`{3,}|~{3,}|<|\$\$|\||#{1,6}\s|>|[-+*]\s|\d+[.)]\s|!?\[[^\]]*\]:|[-=]{3,}\s*$)| {4}|\t)/;

function isPlainProse(text: string): boolean {
  if (!text.trim() || text.includes("moxie-batch-sep")) return false;
  if (text.length > 4096) return false;
  for (const line of text.split("\n"))
    if (NON_PROSE_LINE.test(line)) return false;
  return true;
}

/**
 * `texts.map((t) => readBlocks(ctx, t))`, but many short pieces are read in
 * one parser pass separated by HTML comments instead of hundreds of
 * separate parser runs (a Replace All checks hundreds of block joins at
 * once, and 600 separate 20 ms-less parser starts still cost a second).
 * Any piece whose slice doesn't stand on its own (a fence left open across
 * the separator, or a structure the separator couldn't isolate) is read
 * alone, so every returned array is identical to `readBlocks` of its text.
 */
export function readBatched(ctx: Ctx, texts: readonly string[]): ProseNode[][] {
  if (texts.length < 4) return texts.map((t) => readBlocks(ctx, t));
  const out: (ProseNode[] | undefined)[] = texts.map(() => undefined);
  const pending: { index: number; text: string }[] = [];
  texts.forEach((text, index) => {
    if (!isPlainProse(text)) out[index] = readBlocks(ctx, text);
    else pending.push({ index, text });
  });
  const runBatch = (batch: { index: number; text: string }[]) => {
    if (batch.length === 0) return;
    if (batch.length < 4) {
      for (const b of batch) out[b.index] = readBlocks(ctx, b.text);
      return;
    }
    const joined = batch.map((b) => b.text).join(`\n\n${BATCH_SEP}\n\n`);
    let parsed: ProseNode[];
    try {
      parsed = readBlocks(ctx, joined);
    } catch {
      for (const b of batch) out[b.index] = readBlocks(ctx, b.text);
      return;
    }
    // Find the separator positions as paragraphs/html blocks at top level.
    const isSep = (n: ProseNode) =>
      n.type.name === "paragraph" &&
      n.childCount === 1 &&
      n.firstChild!.type.name === "html" &&
      n.textContent.replace(/\s+/g, "") === "<!--moxie-batch-sep-->";
    const sepPositions: number[] = [];
    for (let i = 0; i < parsed.length; i++)
      if (isSep(parsed[i])) sepPositions.push(i);
    if (
      sepPositions.length !== batch.length - 1 ||
      // Every slice must have exactly the blocks its text has as paragraphs:
      // a plain prose text with N non-empty lines has 1 paragraph (lines of
      // one paragraph joined by single newlines) or its standalone read.
      slicesCountMismatch(parsed, sepPositions, batch)
    ) {
      for (const b of batch) out[b.index] = readBlocks(ctx, b.text);
      return;
    }
    let start = 0;
    let ok = true;
    const slices: ProseNode[][] = [];
    for (const pos of sepPositions) {
      const slice = parsed.slice(start, pos);
      if (slice.length === 0) {
        ok = false;
        break;
      }
      slices.push(slice);
      start = pos + 1;
    }
    if (
      ok &&
      batch[batch.length - 1].text.trim().length > 0 &&
      start >= parsed.length
    )
      ok = false;
    if (ok) slices.push(parsed.slice(start));
    if (!ok) {
      for (const b of batch) out[b.index] = readBlocks(ctx, b.text);
      return;
    }
    slices.forEach((slice, k) => {
      out[batch[k].index] = slice;
    });
  };
  for (let i = 0; i < pending.length; i += 64)
    runBatch(pending.slice(i, i + 64));
  return out.map((nodes, i) =>
    nodes && nodes.length > 0 ? nodes : readBlocks(ctx, texts[i]),
  );
}

/** Guard: a plain-prose piece must never have turned into a list, table or
 *  other non-paragraph block just from sitting next to its neighbours. */
function slicesCountMismatch(
  parsed: ProseNode[],
  sepPositions: number[],
  batch: { index: number; text: string }[],
): boolean {
  let start = 0;
  for (let k = 0; k <= sepPositions.length; k++) {
    const end = k < sepPositions.length ? sepPositions[k] : parsed.length;
    const slice = parsed.slice(start, end);
    // A plain prose piece of N blocks has N blocks; compare paragraph count
    // roughly by checking no non-paragraph appeared and non-empty block count
    // matches the number of blank-line-separated runs in the source text.
    const runs = batch[k].text
      .split(/\n\s*\n/)
      .filter((s) => s.trim().length > 0).length;
    if (slice.length !== runs || slice.some((n) => n.type.name !== "paragraph"))
      return true;
    start = end + 1;
  }
  return false;
}

/** One piece of the output: a stretch of the file's text (units `from`..`to`,
 *  inclusive), or a run of changed blocks (children `from`..`to`, exclusive). */
export type Piece =
  | { kind: "kept"; from: number; to: number }
  | { kind: "changed"; from: number; to: number };

export interface SaveMemo {
  /** A changed run's text, by its first block. */
  runs: WeakMap<ProseNode, { nodes: ProseNode[]; text: string }>;
  /** Whether a join read back, by the blocks on either side of it. */
  joins: WeakMap<ProseNode, WeakMap<ProseNode, JoinCheck>>;
  /** A definition block as the serializer writes it. */
  definitions: WeakMap<ProseNode, string>;
  /** How many blocks a text of definitions reads as. */
  counts: Map<string, number>;
  /** Small pieces read back for a save, by their text: a Replace All of
   *  thousands of matches joins only a few dozen distinct left/right texts,
   *  which were otherwise parsed again at every join. */
  reads: Map<string, { read: ProseNode[]; count: number }>;
}

export interface Positioned {
  position?: { start?: { offset?: number }; end?: { offset?: number } };
}

export interface JoinCheck {
  left: string;
  right: string;
  definitions: string;
  ok: boolean;
}
