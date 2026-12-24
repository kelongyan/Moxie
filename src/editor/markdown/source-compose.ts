import { serializerCtx } from "@milkdown/kit/core";
import { type Ctx } from "@milkdown/kit/ctx";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { withEscapesAsWritten } from "./escapes-as-written";
import {
  sameBlock,
  readBlocks,
  type Piece,
  type SaveMemo,
  type SourceBlocks,
} from "./source-parts";
import {
  definitionsFrom,
  definitionsOf,
  isDefinition,
  readWith,
  type Definitions,
} from "./source-definitions";
import {
  isPlainLine,
  plainHeading,
  plainSideShape,
  plainWrittenText,
} from "./plain-seam";

/** Saving with the file's own text: kept pieces and changed runs put back
 *  together, and each join checked to read back as the document has it. */

/** A run of changed blocks as the serializer writes it, without the final
 *  newline, with `original`'s escapes where they still read the same. A
 *  thematic break first in a run (not the document) is "---". */
export function writeRun(
  ctx: Ctx,
  memo: SaveMemo,
  doc: ProseNode,
  offsets: number[],
  from: number,
  to: number,
  original: string | null,
  definitions: Definitions,
): string {
  const { runs } = memo;
  const nodes: ProseNode[] = [];
  for (let j = from; j < to; j++) nodes.push(doc.child(j));
  const known = runs.get(nodes[0]);
  let text: string;
  if (known && sameObjects(known.nodes, nodes)) text = known.text;
  else {
    // Plain paragraphs and ATX headings without ASCII punctuation serialize
    // to their own text: joining them by hand gives byte-for-byte what the
    // serializer writes, without 240 `doc.cut` + serializer runs after a
    // Replace All. Checked for every block; any complex block uses the
    // serializer for the whole run as before.
    let plainRun = true;
    const lines: string[] = [];
    for (let j = from; j < to; j++) {
      const w = plainWrittenText(doc.child(j));
      if (w === null) {
        plainRun = false;
        break;
      }
      lines.push(w);
    }
    if (
      plainRun &&
      original !== null &&
      (original.includes("\\") || original.includes("&"))
    )
      plainRun = false;
    if (plainRun) text = lines.join("\n\n");
    else
      text = ctx
        .get(serializerCtx)(
          doc.cut(offsets[from], offsets[to] ?? doc.content.size),
        )
        .replace(/\n+$/, "");
    if (!plainRun && original !== null && original.length < MAX_ESCAPE_CHECK) {
      const kept = withEscapesAsWritten(original, text);
      if (kept !== text) {
        const { read, count } = readWith(ctx, memo, kept, definitions);
        if (sameNodes(ctx, nodes, read.slice(0, read.length - count)))
          text = kept;
      }
    }
    runs.set(nodes[0], { nodes, text });
  }
  return from > 0 && nodes[0].type.name === "hr"
    ? text.replace(/^\*\*\*/, "---")
    : text;
}

/** Longer stretches are a rewrite: their escapes aren't worth a diff. */
export const MAX_ESCAPE_CHECK = 20_000;

export function sameObjects(a: readonly ProseNode[], b: readonly ProseNode[]) {
  return a.length === b.length && a.every((node, k) => node === b[k]);
}

/** Link and footnote definitions, which a join is read back with. */
export function sameNodes(
  ctx: Ctx,
  a: readonly ProseNode[],
  b: readonly ProseNode[],
): boolean {
  return (
    a.length === b.length && a.every((node, k) => sameBlock(ctx, node, b[k]))
  );
}

export interface Composed {
  text: string;
  /** Each piece's text, and for a changed run its serialization. */
  pieceTexts: string[];
  /** The definitions' text, read back after each join. */
  definitions: Definitions;
}

/** The file's text a changed run stands in for: between the kept pieces
 *  around it, when they are in the file's order. */
export function originalBetween(
  { text, units }: SourceBlocks,
  before: Piece | undefined,
  after: Piece | undefined,
): string | null {
  const from = before ? units[before.to].end! : 0;
  const to = after ? units[after.from].start! : text.length;
  return from <= to ? text.slice(from, to).trim() : null;
}

export function unitText(source: SourceBlocks, u: number): string {
  const unit = source.units[u];
  return source.text.slice(unit.start!, unit.end!);
}

export function compose(
  ctx: Ctx,
  source: SourceBlocks,
  doc: ProseNode,
  pieces: Piece[],
): Composed {
  const { text, units } = source;
  const offsets: number[] = [];
  doc.forEach((_node, offset) => offsets.push(offset));
  const definitions: string[] = [];
  const docDefinitions = definitionsOf(ctx, source.memo, doc, offsets);
  const pieceTexts = pieces.map((piece, p) => {
    if (piece.kind === "changed") {
      const written = writeRun(
        ctx,
        source.memo,
        doc,
        offsets,
        piece.from,
        piece.to,
        originalBetween(source, pieces[p - 1], pieces[p + 1]),
        docDefinitions,
      );
      for (let j = piece.from; j < piece.to; j++)
        if (isDefinition(doc.child(j))) {
          definitions.push(written);
          break;
        }
      return written;
    }
    for (let u = piece.from; u <= piece.to; u++)
      if (units[u].nodes.some(isDefinition))
        // Without its indent: after a list, an indented `  [ref]: url` would be part
        // of the list's last item.
        definitions.push(unitText(source, u).trimStart());
    return text.slice(units[piece.from].start!, units[piece.to].end!);
  });
  const first = pieces[0];
  const last = pieces.at(-1)!;
  // Before the first block and after the last: the file's own, while the block
  // there is the file's first or last as it was.
  const head =
    first.kind === "kept" && first.from === 0
      ? text.slice(0, units[0].start!)
      : "";
  const tail =
    last.kind === "kept" && last.to === units.length - 1
      ? text.slice(units[last.to].end!)
      : text === "" || text.endsWith("\n")
        ? "\n"
        : "";
  return {
    // An empty paragraph writes nothing, and no blank line around it.
    text: head + pieceTexts.filter(Boolean).join("\n\n") + tail,
    pieceTexts,
    definitions: definitionsFrom(definitions),
  };
}

/** The units on either side of each new join whose blocks don't read back
 *  as the editor holds them. */
export function checkJoins(
  ctx: Ctx,
  source: SourceBlocks,
  doc: ProseNode,
  pieces: Piece[],
  { text, pieceTexts, definitions }: Composed,
): number[] {
  const { units, memo } = source;
  // Fast path for joins between single plain paragraphs and plain ATX
  // headings (the bulk of a Replace All between headings): two plain lines
  // separated by a blank line read back as themselves (plain-seam.test.ts),
  // and every piece's own blocks read back as its serialized text by the
  // `runs` cache or `plainSideShape`. When every join is provably plain, the
  // whole text is known to read back as `doc` without parsing 200 KB of it.
  const fastPlainSeams = (): number[] | null => {
    if (definitions.parts.length) return null;
    // For each piece, the plain blocks it writes: a changed run's text split
    // on "\n\n" must give exactly one plain line per block, each reading back
    // as that block on its own; a kept run only needs its touching unit's
    // last/first line checked at the join (its inner neighbours came from the
    // file that way already).
    const blockLines = (p: number, end: "first" | "last") => {
      const piece = pieces[p];
      if (piece.kind === "changed") {
        const count = piece.to - piece.from;
        const chunks = pieceTexts[p].split("\n\n");
        if (chunks.length !== count) return null;
        const checked: string[] = [];
        for (let k = 0; k < count; k++) {
          const node = doc.child(piece.from + k);
          const shape = plainSideShape(chunks[k], node);
          if (!shape) return null;
          // Paragraph text must equal what is in the node (serializer may
          // wrap or escape; `isPlainLine` rules out escapes and wraps).
          if (node.textContent !== shape.text) return null;
          checked.push(chunks[k]);
        }
        return checked[end === "first" ? 0 : checked.length - 1];
      }
      const u = end === "first" ? piece.from : piece.to;
      if (units[u].nodes.length !== 1) return null;
      const unit = units[u];
      // The touching unit's text as written in the file; its neighbours
      // inside the piece are separated by the file's own text.
      const lines = unitText(source, u).split("\n").filter(Boolean);
      if (lines.length !== 1) return null;
      const line = lines[0];
      const shape = plainSideShape(line, unit.nodes[0]);
      return shape ? line : null;
    };
    const shown: number[] = [];
    for (let p = 0; p < pieces.length; p++) if (pieceTexts[p]) shown.push(p);
    if (shown.length !== pieces.length) return null;
    // First-block front-matter rule, same as the general path (the first
    // non-empty piece is the first thing in `text`).
    const first = pieces[shown[0]];
    if (
      first.kind === "kept" &&
      first.from !== 0 &&
      /^(?:---|\+\+\+)/.test(unitText(source, first.from))
    )
      return null;
    for (let k = 1; k < shown.length; k++) {
      const l = blockLines(shown[k - 1], "last");
      const r = blockLines(shown[k], "first");
      if (l === null || r === null) return null;
      if (!isPlainLine(l) && plainHeading(l) === null) return null;
      if (!isPlainLine(r) && plainHeading(r) === null) return null;
    }
    return [];
  };
  const plainSeams = fastPlainSeams();
  if (plainSeams) return plainSeams;
  // Fast whole-text pass: a Replace All makes thousands of joins, each
  // normally checked by parsing the joined text again (~1,200 parser runs).
  // Reading the composed output ONCE checks every join together; only when
  // it does not line up block for block do we run the per-join checks below.
  if (
    pieces.length > 64 &&
    wholeTextReadsAs(ctx, text, doc, pieces, pieceTexts, definitions)
  )
    return [];
  /** What changed run `p` should read back as: what its serialized text reads
   *  as on its own. */
  const runs = new Map<number, readonly ProseNode[]>();
  const runNodes = (p: number, from: number, to: number) => {
    const known = runs.get(p);
    if (known) return known;
    const own: ProseNode[] = [];
    for (let j = from; j < to; j++) own.push(doc.child(j));
    const { read, count } = readWith(ctx, memo, pieceTexts[p], definitions);
    const alone = read.slice(0, read.length - count);
    const nodes = sameNodes(ctx, own, alone) ? own : alone;
    runs.set(p, nodes);
    return nodes;
  };
  /** The end of piece `p` that meets a join; `edge` is its block there. */
  const side = (p: number, end: "first" | "last") => {
    const piece = pieces[p];
    if (piece.kind === "changed") {
      const edge = doc.child(end === "first" ? piece.from : piece.to - 1);
      const nodes = () => runNodes(p, piece.from, piece.to);
      return { text: pieceTexts[p], nodes, unit: null, edge };
    }
    const u = end === "first" ? piece.from : piece.to;
    const { nodes } = units[u];
    const edge = end === "first" ? nodes[0] : nodes[nodes.length - 1];
    return { text: unitText(source, u), nodes: () => nodes, unit: u, edge };
  };
  /** Whether a join reads back, from an earlier save when the same text met. */
  const { joins } = memo;
  const joinReads = (
    left: ReturnType<typeof side>,
    right: ReturnType<typeof side>,
  ) => {
    const known = joins.get(left.edge)?.get(right.edge);
    if (
      known &&
      known.left === left.text &&
      known.right === right.text &&
      known.definitions === definitions.text
    )
      return known.ok;
    const ok = readsAs(`${left.text}\n\n${right.text}`, [
      ...left.nodes(),
      ...right.nodes(),
    ]);
    let byRight = joins.get(left.edge);
    if (!byRight) joins.set(left.edge, (byRight = new WeakMap()));
    byRight.set(right.edge, {
      left: left.text,
      right: right.text,
      definitions: definitions.text,
      ok,
    });
    return ok;
  };
  const readsAs = (text: string, nodes: readonly ProseNode[]) => {
    const { read, count } = readWith(ctx, memo, text, definitions);
    return (
      read.length === nodes.length + count &&
      nodes.every((node, k) => sameBlock(ctx, node, read[k]))
    );
  };
  const failed: number[] = [];
  // A run of empty paragraphs writes nothing; the blocks around it meet.
  const shown = pieces.flatMap((_, p) => (pieceTexts[p] ? [p] : []));
  if (shown.length === 0) return failed;
  // A first block that isn't the file's first: a "---" there opens front
  // matter, running further than a join's neighbours show, so serialize it.
  const first = pieces[shown[0]];
  if (
    first.kind === "kept" &&
    first.from !== 0 &&
    /^(?:---|\+\+\+)/.test(unitText(source, first.from))
  )
    failed.push(first.from);
  for (let k = 1; k < shown.length; k++) {
    const pLeft = shown[k - 1];
    const pRight = shown[k];
    const left = side(pLeft, "last");
    const right = side(pRight, "first");
    if (joinReads(left, right)) continue;
    if (left.unit !== null) failed.push(left.unit);
    if (right.unit !== null) failed.push(right.unit);
  }
  return failed;
}

/**
 * Whether the whole composed text reads back as exactly `doc`'s blocks: if
 * so, every block join in it already reads the way the editor holds it, so
 * none of them need serializing further. Only checked for a document with
 * no link or footnote definitions (where definitions change how blocks far
 * away read); otherwise, or on any mismatch, the per-join path runs.
 */
function wholeTextReadsAs(
  ctx: Ctx,
  text: string,
  doc: ProseNode,
  pieces: Piece[],
  pieceTexts: string[],
  definitions: Definitions,
): boolean {
  if (definitions.parts.length > 0) return false;
  if (!text.trim()) return doc.childCount === 0;
  const read = readBlocks(ctx, text);
  if (read.length !== doc.childCount) return false;
  for (let i = 0; i < read.length; i++) {
    const node = doc.child(i);
    if (node.type.name === "paragraph" && node.childCount === 0) return false;
    if (!sameBlock(ctx, node, read[i])) return false;
  }
  // A non-initial piece that reopens front matter ("---" / "+++") is handled
  // by the per-join path's explicit check.
  for (let p = 1; p < pieces.length; p++) {
    const piece = pieces[p];
    if (piece.kind === "kept" && /^\s*(?:---|\+\+\+)/.test(pieceTexts[p]))
      return false;
  }
  return true;
}
