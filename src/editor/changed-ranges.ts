import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { Transaction } from "@milkdown/kit/prose/state";
import { AttrStep, type StepMap } from "@milkdown/kit/prose/transform";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import {
  nodesBetween,
  topLevelIndex,
  topLevelStarts,
} from "./top-level-blocks";

interface MapShape {
  start: number;
  one: { end: number; oldSize: number; delta: number } | null;
}

function shapeOf(map: StepMap): MapShape | null {
  const ranges: [number, number, number][] = [];
  map.forEach((oldStart, oldEnd, newStart, newEnd) =>
    ranges.push([oldStart, oldEnd, newEnd - newStart]),
  );
  if (ranges.length === 0) return null;
  const [start, end, newSize] = ranges[0];
  const oldSize = end - start;
  return {
    start,
    one: ranges.length > 1 ? null : { end, oldSize, delta: newSize - oldSize },
  };
}

/** Maps positions written by step `i` through the steps after it in one
 *  pass for the common orders, instead of re-walking every later StepMap. */
function laterMapper(tr: Transaction) {
  const { maps } = tr.mapping;
  const shapes = maps.map((map) => shapeOf(map as StepMap));
  const n = maps.length;
  const first = new Array<number>(n + 1).fill(-1);
  const leastStart = new Array<number>(n + 1).fill(Infinity);
  const descending = new Array<boolean>(n + 1).fill(true);
  const added = new Array<number>(n + 1).fill(0);
  for (let j = n - 1; j >= 0; j--) {
    const shape = shapes[j];
    if (!shape) {
      first[j] = first[j + 1];
      leastStart[j] = leastStart[j + 1];
      descending[j] = descending[j + 1];
      added[j] = added[j + 1];
      continue;
    }
    const next = first[j + 1] < 0 ? null : shapes[first[j + 1]]!;
    first[j] = j;
    leastStart[j] = Math.min(shape.start, leastStart[j + 1]);
    added[j] = (shape.one?.delta ?? 0) + added[j + 1];
    descending[j] =
      !!shape.one &&
      (!next ||
        (descending[j + 1] && !!next.one && before(next.one, shape.start)));
  }
  return (i: number, pos: number, assoc: number): number => {
    const k = first[i + 1];
    if (k < 0 || pos < leastStart[i + 1]) return pos;
    const shape = shapes[k]!;
    if (descending[k] && before(shape.one!, pos)) return pos + added[k];
    return tr.mapping.slice(i + 1).map(pos, assoc);
  };
}

const before = (one: { end: number; oldSize: number }, pos: number) =>
  one.end < pos || (one.end === pos && one.oldSize > 0);

/** The ranges of the transaction's new document that its steps wrote,
 *  each mapped through the steps after it. An attribute step (a code
 *  block's language) maps nothing, so its node counts. */
export function changedRanges(tr: Transaction): [number, number][] {
  const ranges: [number, number][] = [];
  const later = laterMapper(tr);
  tr.mapping.maps.forEach((map, i) => {
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) =>
      ranges.push([later(i, newStart, -1), later(i, newEnd, 1)]),
    );
    const step = tr.steps[i];
    if (step instanceof AttrStep)
      ranges.push([later(i, step.pos, 1), later(i, step.pos + 1, -1)]);
  });
  return ranges;
}

/** Past this many ranges, one span from first to last change is cheaper
 *  to redraw than hundreds of scattered blocks. */
const MANY_BLOCKS = 128;

/** The top-level blocks of `doc` that the ranges touch (or end beside),
 *  as [from, to], in document order and each once. */
export function touchedBlocks(
  doc: ProseNode,
  ranges: readonly (readonly [number, number])[],
): [number, number][] {
  if (ranges.length > MANY_BLOCKS) {
    let from = Infinity;
    let to = -Infinity;
    for (const [a, b] of ranges) {
      if (a < from) from = a;
      if (b > to) to = b;
    }
    if (!Number.isFinite(from)) return [];
    return topLevelSpan(doc, from, to);
  }
  const size = doc.content.size;
  const blocks = new Map<number, number>();
  for (const [from, to] of ranges) {
    if (doc.childCount === 0) break;
    const a = Math.max(0, Math.min(from, to) - 1);
    const first = topLevelIndex(doc, a);
    blocksFrom(
      doc,
      topLevelStarts(doc)[first]!,
      a,
      Math.min(size, Math.max(from, to) + 1),
      blocks,
      first,
    );
  }
  return [...blocks].sort((a, b) => a[0] - b[0]);
}

function blocksFrom(
  node: ProseNode,
  start: number,
  from: number,
  to: number,
  out: Map<number, number>,
  first = 0,
): void {
  for (let i = first, pos = start; i < node.childCount && pos < to; i++) {
    const child = node.child(i);
    const end = pos + child.nodeSize;
    if (end > from) out.set(pos, end);
    pos = end;
  }
}

function topLevelSpan(
  doc: ProseNode,
  from: number,
  to: number,
): [number, number][] {
  if (doc.childCount === 0) return [];
  const starts = topLevelStarts(doc);
  const i = topLevelIndex(doc, Math.max(0, from - 1));
  const j = topLevelIndex(doc, Math.max(0, to - 1));
  const out: [number, number][] = [];
  for (let k = i; k <= j && k < starts.length; k++) {
    const pos = starts[k];
    out.push([pos, pos + doc.child(k).nodeSize]);
  }
  return out;
}

/** Whether `deco` is one of those drawn for the node at [from, to], or
 *  reaches past it after a mapping. */
export function drawnFor(deco: Decoration, from: number, to: number): boolean {
  return deco.to > from && (deco.from < to || deco.to === to);
}

const REMOVE_AT_MOST = 256;

/** `set` with `blocks`' decorations replaced by `fresh`: rebuilding once
 *  instead of `set.remove` per stale decoration when many are stale. */
export function replaceDrawn(
  set: DecorationSet,
  doc: ProseNode,
  blocks: readonly [number, number][],
  fresh: Decoration[],
): DecorationSet {
  const stale: Decoration[] = [];
  for (const [from, to] of blocks)
    for (const deco of set.find(from, to))
      if (drawnFor(deco, from, to)) stale.push(deco);
  if (stale.length <= REMOVE_AT_MOST) return set.remove(stale).add(doc, fresh);
  const sorted = [...blocks].sort((a, b) => a[0] - b[0]);
  const kept = set.find().filter((deco) => !inBlocks(deco, sorted));
  return DecorationSet.create(doc, [...kept, ...fresh]);
}

function inBlocks(deco: Decoration, blocks: readonly [number, number][]) {
  let low = 0;
  let high = blocks.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (blocks[mid][1] < deco.from) low = mid + 1;
    else high = mid;
  }
  return [blocks[low], blocks[low + 1]].some(
    (block) => !!block && drawnFor(deco, block[0], block[1]),
  );
}

/** `set` with what it holds in each of `blocks` drawn again. */
export function redrawBlocks(
  set: DecorationSet,
  doc: ProseNode,
  blocks: readonly [number, number][],
  match: (node: ProseNode) => boolean,
  decorate: (node: ProseNode, pos: number) => Decoration[],
): DecorationSet {
  if (blocks.length === 0) return set;
  const fresh: Decoration[] = [];
  for (const [from, to] of blocks)
    nodesBetween(doc, from, to, (node, pos) => {
      if (!match(node)) return true;
      fresh.push(...decorate(node, pos));
      return false;
    });
  return replaceDrawn(set, doc, blocks, fresh);
}

/**
 * Keeps per-node decorations in step with an edit for the cost of what it
 * touched. Whole top-level blocks are redrawn, so a code block turned into a
 * paragraph drops its token decorations.
 */
export function redecorateChanged(
  set: DecorationSet,
  tr: Transaction,
  match: (node: ProseNode) => boolean,
  decorate: (node: ProseNode, pos: number) => Decoration[],
): DecorationSet {
  if (!tr.docChanged) return set;
  // A Replace All maps thousands of decorations only to throw them away and
  // draw them again across most of the document: drawing once is linear.
  if (mapRangesExceed(tr, 256)) return decorateAll(tr.doc, match, decorate);
  return redrawBlocks(
    set.map(tr.mapping, tr.doc),
    tr.doc,
    touchedBlocks(tr.doc, changedRanges(tr)),
    match,
    decorate,
  );
}

/** True once `tr`'s maps hold more than `limit` ranges (counted cheaply by
 *  StepMap's range count when available, else `forEach`). */
export function mapRangesExceed(tr: Transaction, limit: number): boolean {
  let count = 0;
  for (const map of tr.mapping.maps) {
    const ranges = (map as unknown as { ranges: readonly number[] }).ranges;
    count += ranges ? Math.floor(ranges.length / 3) : 1;
    if (count > limit) return true;
  }
  return false;
}

/** Every node `match`es in `doc`, drawn with `decorate`. */
export function decorateAll(
  doc: ProseNode,
  match: (node: ProseNode) => boolean,
  decorate: (node: ProseNode, pos: number) => Decoration[],
): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!match(node)) return true;
    decorations.push(...decorate(node, pos));
    return false;
  });
  return DecorationSet.create(doc, decorations);
}
