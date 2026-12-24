import { serializerCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { readBlocks, type SaveMemo } from "./source-parts";

/**
 * The document's link and footnote definitions, which saving and the
 * preview read a changed piece back with: a `[ref]` is a link only where
 * `[ref]: url` is somewhere in the file. Read with only the definitions a text could
 * refer to (its label appears in it) and the first one, which stands in for
 * them all where the text would swallow what follows it (an open fence):
 * the blocks it reads as are the same, and a long document's hundreds of
 * footnotes aren't parsed again at every save.
 */
export interface Definitions {
  /** All of them, as one text: what memos compare. */
  text: string;
  /** Each definition (or changed run holding some) with the labels its
   *  lines define; none known: always read with. */
  parts: { text: string; labels: string[] }[];
}

const LABEL = /^[ \t]*\[\^?((?:\\.|[^\\\]])+)\]:/gm;

/** Whitespace runs as one space, case folded: micromark's label matching. */
const folded = (text: string) =>
  text
    .replace(/[\t\n\r ]+/g, " ")
    .toLowerCase()
    .toUpperCase();

const labelsOf = new Map<string, string[]>();
const MOST_LABELS = 20_000;

function labels(text: string): string[] {
  let found = labelsOf.get(text);
  if (!found) {
    found = [...text.matchAll(LABEL)].map((m) => folded(m[1]).trim());
    if (labelsOf.size >= MOST_LABELS) labelsOf.clear();
    labelsOf.set(text, found);
  }
  return found;
}

export function definitionsFrom(texts: string[]): Definitions {
  return {
    text: texts.join("\n\n"),
    parts: texts.map((text) => ({ text, labels: labels(text) })),
  };
}

export function isDefinition(node: ProseNode): boolean {
  if (node.type.name === "footnote_definition") return true;
  return (
    node.type.name === "paragraph" &&
    node.childCount === 1 &&
    node.firstChild!.type.name === "link_definition"
  );
}

export function definitionsOf(
  ctx: Ctx,
  memo: SaveMemo,
  doc: ProseNode,
  offsets: number[],
): Definitions {
  const texts: string[] = [];
  doc.forEach((node, _offset, j) => {
    if (!isDefinition(node)) return;
    let text = memo.definitions.get(node);
    if (text === undefined) {
      const end = j + 1 < doc.childCount ? offsets[j + 1] : doc.content.size;
      text = ctx.get(serializerCtx)(doc.cut(offsets[j], end)).trim();
      memo.definitions.set(node, text);
    }
    texts.push(text);
  });
  return definitionsFrom(texts);
}

interface LabelIndex {
  byLabel: Map<string, number[]>;
  lengths: number[];
  always: number[];
}

const indexes = new WeakMap<Definitions, LabelIndex>();

function indexOf(definitions: Definitions): LabelIndex {
  let index = indexes.get(definitions);
  if (index) return index;
  const byLabel = new Map<string, number[]>();
  const always: number[] = [];
  definitions.parts.forEach((part, k) => {
    if (k === 0 || !part.labels.length) always.push(k);
    for (const label of part.labels) {
      const parts = byLabel.get(label);
      if (parts) parts.push(k);
      else byLabel.set(label, [k]);
    }
  });
  const lengths = [...new Set([...byLabel.keys()].map((l) => l.length))];
  index = { byLabel, lengths, always };
  indexes.set(definitions, index);
  return index;
}

/** The definitions `text` refers to by a whole bracketed label, plus the
 *  first (and any without a known label), all in their order. */
export function definitionsFor(text: string, definitions: Definitions): string {
  const { byLabel, lengths, always } = indexOf(definitions);
  const own = folded(text);
  const picked = new Set(always);
  for (let at = own.indexOf("["); at >= 0; at = own.indexOf("[", at + 1)) {
    let from = at + 1;
    if (own[from] === "^") from++;
    if (own[from] === " ") from++;
    for (const length of lengths) {
      const end = from + length;
      if ((own[end] === " " ? own[end + 1] : own[end]) !== "]") continue;
      for (const k of byLabel.get(own.slice(from, end)) ?? []) picked.add(k);
    }
  }
  return [...picked]
    .sort((a, b) => a - b)
    .map((k) => definitions.parts[k].text)
    .join("\n\n");
}

/** `text` read with the definitions it needs: all its blocks, and how many
 *  of them at the end are the definitions'. */
export function readWith(
  ctx: Ctx,
  memo: SaveMemo,
  text: string,
  definitions: Definitions,
): { read: ProseNode[]; count: number } {
  const suffix = definitionsFor(text, definitions);
  const full = suffix ? `${text}\n\n${suffix}` : text;
  const memoizable = full.length <= MAX_MEMO_READ;
  if (memoizable) {
    const hit = memo.reads.get(full);
    if (hit) return hit;
  }
  if (!definitions.parts.length) {
    const read = readBlocks(ctx, text);
    const value = { read, count: 0 };
    if (memoizable) rememberRead(memo, full, value);
    return value;
  }
  let count = memo.counts.get(suffix);
  if (count === undefined) {
    count = readBlocks(ctx, suffix).length;
    if (memo.counts.size > 64) memo.counts.clear();
    memo.counts.set(suffix, count);
  }
  const read = readBlocks(ctx, full);
  const value = { read, count };
  if (memoizable) rememberRead(memo, full, value);
  return value;
}

const MAX_MEMO_READ = 8_192;
const MOST_MEMO_READS = 1_024;

function rememberRead(
  memo: SaveMemo,
  key: string,
  value: { read: ProseNode[]; count: number },
): void {
  if (memo.reads.size >= MOST_MEMO_READS) memo.reads.clear();
  memo.reads.set(key, value);
}
