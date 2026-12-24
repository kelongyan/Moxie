import type { Ctx } from "@milkdown/kit/ctx";
import { Mark, type Node as ProseNode } from "@milkdown/kit/prose/model";
import { normalizeMathDelimiters } from "../utils/markdown-math";
import { parseBlocks } from "./markdown/source-parts";
import { headingId, withHeadingIds } from "./markdown/heading-id-plugin";
import {
  definitionsFor,
  definitionsFrom,
  type Definitions,
} from "./markdown/source-definitions";

/**
 * The preview's text read into a document a piece at a time: a keystroke
 * in a long document changes one block, and reading the whole file again
 * for it took seconds. Only the top-level blocks the change touches are
 * read again, with one unchanged block either side for context, and with
 * the definitions they could refer to (a link or footnote anywhere is read
 * by its definition). Anything whose reading could reach further (a
 * definition added, changed or taken away; a definition-like line inside
 * another block; a block that comes out differently beside the change, as
 * an unclosed fence swallows what follows) is read whole.
 */

interface Unit {
  start: number;
  end: number;
  count: number;
}

export interface PreviewParse {
  text: string;
  doc: ProseNode;
  units: readonly Unit[];
  definitions: Definitions | null;
}

/** `parseBlocks` with Moxie's heading-id pass applied, matching
 *  `parserCtx` on text that needs no math delimiter rewriting. */
function buildWithIds(ctx: Ctx, text: string) {
  const parsed = parseBlocks(ctx, text);
  return { ...parsed, doc: withHeadingIds(parsed.doc, headingId) };
}

const DEFINITION = /^ {0,3}\[[^\]\n]+\]:/m;
const DEFINITIONS = new RegExp(DEFINITION.source, "gm");
const STARTS_DEFINITION = new RegExp(DEFINITION.source);
const definitionLines = (text: string) => text.match(DEFINITIONS)?.length ?? 0;

function definitionTexts(text: string, units: readonly Unit[]): string[] {
  return units
    .map((u) => text.slice(u.start, u.end))
    .filter((t) => STARTS_DEFINITION.test(t));
}

/** Offsets stay exact only when delimiter normalization changes nothing. */
const offsetsExact = (text: string): boolean =>
  normalizeMathDelimiters(text) === text;

export function parseWhole(ctx: Ctx, text: string): PreviewParse | null {
  const parsed = buildWithIds(ctx, normalizeMathDelimiters(text));
  if (!offsetsExact(text)) {
    return {
      text,
      doc: parsed.doc,
      units: [],
      definitions: null,
    };
  }
  const units: Unit[] = [];
  for (const child of parsed.children) {
    if (child.start === null || child.end === null) return null;
    units.push({
      start: child.start,
      end: child.end,
      count: child.blocks.length,
    });
  }
  const own = definitionTexts(text, units);
  const lines = own.reduce((n, t) => n + definitionLines(t), 0);
  return {
    text,
    doc: parsed.doc,
    units,
    definitions: definitionLines(text) === lines ? definitionsFrom(own) : null,
  };
}

export function parseChange(
  ctx: Ctx,
  was: PreviewParse,
  text: string,
): PreviewParse | null {
  const old = was.text;
  if (old === text) return was;
  const { units, definitions } = was;
  if (!definitions || units.length === 0) return null;
  if (!offsetsExact(text)) return null;
  const most = Math.min(old.length, text.length);
  let from = 0;
  while (from < most && old.charCodeAt(from) === text.charCodeAt(from)) from++;
  let same = 0;
  while (
    same < most - from &&
    old.charCodeAt(old.length - 1 - same) ===
      text.charCodeAt(text.length - 1 - same)
  )
    same++;
  const oldTo = old.length - same;
  const newTo = text.length - same;
  if (
    DEFINITION.test(lineAround(old, from, oldTo)) ||
    DEFINITION.test(lineAround(text, from, newTo))
  )
    return null;

  let first = units.findIndex((u) => u.end >= from);
  if (first < 0) first = units.length;
  let last = units.length - 1;
  while (last >= 0 && units[last]!.start > oldTo) last--;
  // Units the edit can change. Text typed in the blank gap between two
  // units (or at the end of the file) joins one or both neighbours, so
  // both adjacent units belong to the re-read, not to the seam checks:
  // checking an adjacent unit as unchanged sent the first keystroke in a
  // gap back to reading the whole document (200ms+).
  const innerLo = last < first ? Math.max(0, first - 1) : first;
  const innerHi =
    last < first
      ? Math.min(units.length - 1, first)
      : Math.min(units.length - 1, last);
  const lo = Math.max(0, innerLo - 1);
  const hi = Math.min(units.length - 1, innerHi + 1);
  const start = lo === 0 ? 0 : units[lo]!.start;
  const oldEnd = hi === units.length - 1 ? old.length : units[hi + 1]!.start;
  const delta = text.length - old.length;
  const pieceText = text.slice(start, oldEnd + delta);
  const suffix = definitions.parts.length
    ? definitionsFor(pieceText, definitions)
    : "";
  const piece = buildWithIds(
    ctx,
    suffix ? `${pieceText}\n\n${suffix}` : pieceText,
  );
  const read: Unit[] = [];
  const blocks: ProseNode[] = [];
  for (const child of piece.children) {
    if (child.start === null || child.end === null) return null;
    if (child.start >= pieceText.length) break;
    if (child.end > pieceText.length) return null;
    read.push({
      start: start + child.start,
      end: start + child.end,
      count: child.blocks.length,
    });
    blocks.push(...child.blocks);
  }

  const then = definitionTexts(old, units.slice(lo, hi + 1));
  const now = definitionTexts(text, read);
  if (then.length !== now.length || then.some((t, i) => t !== now[i]))
    return null;

  const before = blocksBefore(units, lo);
  const after = blocksBefore(units, hi + 1);
  if (
    innerLo > lo &&
    (read.length === 0 ||
      !sameEdge(was.doc, units[lo]!, before, read[0], blocks, 0, 0))
  )
    return null;
  if (innerHi < hi) {
    // The outer right seam sits at the unit whose offset moved by `delta`.
    // Find it by position rather than assuming it is `read`'s last entry.
    const wantStart = units[hi]!.start + delta;
    let ri = -1;
    for (let i = read.length - 1; i >= 0; i--)
      if (read[i]!.start === wantStart) {
        ri = i;
        break;
      }
    if (ri < 0) return null;
    const tail = blocksBefore(read, ri);
    if (
      !sameEdge(
        was.doc,
        units[hi]!,
        blocksBefore(units, hi),
        read[ri],
        blocks,
        tail,
        delta,
      )
    )
      return null;
    // Only keep re-read blocks up to the right seam; anything past it
    // (never expected) is replaced by the kept tail below.
    blocks.length = tail + read[ri]!.count;
  }

  const kept = (lo2: number, hi2: number) => {
    const out: ProseNode[] = [];
    for (let i = lo2; i < hi2; i++) out.push(was.doc.child(i));
    return out;
  };
  const nodes = [
    ...kept(0, before),
    ...blocks,
    ...kept(after, was.doc.childCount),
  ];
  if (nodes.length === 0) return null;
  return {
    text,
    doc: withHeadingIds(was.doc.type.create(was.doc.attrs, nodes), headingId),
    units: [
      ...units.slice(0, lo),
      ...read,
      ...units.slice(hi + 1).map((u) => ({
        ...u,
        start: u.start + delta,
        end: u.end + delta,
      })),
    ],
    definitions,
  };
}

function lineAround(text: string, from: number, to: number): string {
  const start = text.lastIndexOf("\n", from - 1) + 1;
  const end = text.indexOf("\n", to);
  return text.slice(start, end < 0 ? text.length : end);
}

function blocksBefore(units: readonly Unit[], index: number): number {
  let n = 0;
  for (let i = 0; i < index; i++) n += units[i]!.count;
  return n;
}

function sameEdge(
  doc: ProseNode,
  unit: Unit,
  at: number,
  again: Unit | undefined,
  blocks: ProseNode[],
  from: number,
  delta: number,
): boolean {
  if (
    !again ||
    again.start !== unit.start + delta ||
    again.end !== unit.end + delta ||
    again.count !== unit.count
  )
    return false;
  for (let i = 0; i < unit.count; i++)
    if (!sameRead(blocks[from + i]!, doc.child(at + i))) return false;
  for (let i = 0; i < unit.count; i++) blocks[from + i] = doc.child(at + i);
  return true;
}

function sameRead(a: ProseNode, b: ProseNode): boolean {
  if (a.eq(b)) return true;
  if (
    a.type !== b.type ||
    a.isText ||
    a.childCount !== b.childCount ||
    !Mark.sameSet(a.marks, b.marks)
  )
    return false;
  const heading = a.type.name === "heading";
  for (const key of Object.keys(a.attrs))
    if (
      !(heading && key === "id") &&
      JSON.stringify(a.attrs[key]) !== JSON.stringify(b.attrs[key])
    )
      return false;
  for (let i = 0; i < a.childCount; i++)
    if (!sameRead(a.child(i), b.child(i))) return false;
  return true;
}
