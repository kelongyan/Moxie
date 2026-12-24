import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { escapeRegExp } from "../../utils/regexp";
import { changedRanges, mapRangesExceed } from "../changed-ranges";

export const findReplaceKey = new PluginKey<FindReplaceState>("find-replace");

export interface FindReplaceMatch {
  from: number;
  to: number;
  /** The exact matched text, so regex-mode replace can re-run capture groups. */
  text: string;
}

export interface FindReplaceState {
  query: string;
  caseSensitive: boolean;
  useRegex: boolean;
  /** Set when a regex-mode `query` fails to compile; matches is then empty. */
  error: boolean;
  matches: FindReplaceMatch[];
  activeIndex: number;
  decorations: DecorationSet;
  /** All matches drawn alike as `.find-match`: kept as its own set so an
   *  edit or a step to the next match never rebuilds 5,000 spans again. */
  plain: DecorationSet;
}

type FindReplaceMeta =
  | { type: "search"; query: string; caseSensitive: boolean; useRegex: boolean }
  | { type: "setActive"; index: number }
  | { type: "clear" };

/**
 * The one place a find query becomes a RegExp, so search and replacement
 * can't drift apart. Null when a regex-mode query doesn't compile.
 */
export function compileQuery(
  query: string,
  caseSensitive: boolean,
  useRegex: boolean,
  global = true,
): RegExp | null {
  try {
    return new RegExp(
      useRegex ? query : escapeRegExp(query),
      `${caseSensitive ? "" : "i"}${global ? "g" : ""}`,
    );
  } catch {
    return null;
  }
}

interface CharSegment {
  charStart: number;
  docPos: number;
  len: number;
}

/** Flattens a textblock's inline content into a string plus the spans that
 *  map a character index back to its document position. */
function textblockCharMap(
  node: ProseNode,
  contentStart: number,
): { text: string; segments: CharSegment[]; endPos: number } {
  let text = "";
  const segments: CharSegment[] = [];
  node.descendants((child, offset) => {
    if (!child.isText || !child.text) return;
    segments.push({
      charStart: text.length,
      docPos: contentStart + offset,
      len: child.text.length,
    });
    text += child.text;
  });
  return {
    text,
    segments,
    endPos: contentStart + node.content.size,
  };
}

function charToDoc(
  segments: readonly CharSegment[],
  endPos: number,
  k: number,
): number {
  if (segments.length === 0) return endPos;
  const last = segments[segments.length - 1];
  if (k >= last.charStart + last.len) return endPos;
  let lo = 0;
  let hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segments[mid].charStart <= k) lo = mid;
    else hi = mid - 1;
  }
  const seg = segments[lo];
  return seg.docPos + (k - seg.charStart);
}

function matchesInBlock(
  node: ProseNode,
  pos: number,
  regex: RegExp,
): FindReplaceMatch[] {
  // Join the block's text nodes first and test before building any position
  // segments: on a long document with no (or few) matches, 6,000+ blocks
  // allocated a segment object per text run just to throw it all away.
  let text = "";
  node.descendants((child) => {
    if (child.isText && child.text) text += child.text;
  });
  regex.lastIndex = 0;
  if (!regex.test(text)) return [];
  const { segments, endPos } = textblockCharMap(node, pos + 1);
  const out: FindReplaceMatch[] = [];
  regex.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    out.push({
      from: charToDoc(segments, endPos, start),
      to:
        end > start
          ? charToDoc(segments, endPos, end - 1) + 1
          : charToDoc(segments, endPos, start),
      text: m[0],
    });
    regex.lastIndex = end > start ? end : end + 1;
  }
  return out;
}

export function computeMatches(
  doc: ProseNode,
  query: string,
  caseSensitive: boolean,
  useRegex: boolean,
): { matches: FindReplaceMatch[]; error: boolean } {
  if (!query) return { matches: [], error: false };
  const regex = compileQuery(query, caseSensitive, useRegex);
  if (!regex) return { matches: [], error: true };
  const matches: FindReplaceMatch[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    matches.push(...matchesInBlock(node, pos, regex));
    return false;
  });
  return { matches, error: false };
}

/** Matches in the textblocks overlapping `[from, to]`, plus the range of
 *  whole textblocks that were searched. */
function computeMatchesNear(
  doc: ProseNode,
  from: number,
  to: number,
  regex: RegExp,
): { matches: FindReplaceMatch[]; from: number; to: number } {
  let searchFrom = Math.max(0, from);
  let searchTo = Math.min(doc.content.size, to);
  const blocks: { pos: number; node: ProseNode }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const end = pos + node.nodeSize;
    if (end >= from && pos <= to) {
      blocks.push({ pos, node });
      if (pos < searchFrom) searchFrom = pos;
      if (end > searchTo) searchTo = end;
    }
    return false;
  });
  const matches = blocks.flatMap(({ node, pos }) =>
    matchesInBlock(node, pos, regex),
  );
  return { matches, from: searchFrom, to: searchTo };
}

const plainDecorations = (matches: readonly FindReplaceMatch[]) =>
  matches.map((m) => Decoration.inline(m.from, m.to, { class: "find-match" }));

function plainSet(
  doc: ProseNode,
  matches: readonly FindReplaceMatch[],
): DecorationSet {
  return DecorationSet.create(doc, plainDecorations(matches));
}

/** `plain` with only the active match's span replaced by the active-class
 *  decoration: for `plain` already holding one plain decoration per match,
 *  this changes one decoration and leaves the other thousands untouched. */
function withActive(
  doc: ProseNode,
  plain: DecorationSet,
  match: FindReplaceMatch | undefined,
): DecorationSet {
  if (!match || match.from >= match.to) return plain;
  const exact = plain
    .find(match.from, match.to)
    .filter((d) => d.from === match.from && d.to === match.to);
  return plain.remove(exact).add(doc, [
    Decoration.inline(match.from, match.to, {
      class: "find-match find-match-active",
    }),
  ]);
}

const EMPTY_STATE: FindReplaceState = {
  query: "",
  caseSensitive: false,
  useRegex: false,
  error: false,
  matches: [],
  activeIndex: -1,
  decorations: DecorationSet.empty,
  plain: DecorationSet.empty,
};

/** Past this many changed ranges, a full re-search is linear and simple. */
const INCREMENTAL_MAX_RANGES = 128;
/** Re-searching more than this many characters falls back to whole-doc. */
const INCREMENTAL_MAX_SPAN = 120_000;

/** Keeps `prev` matches in step with `tr` by re-searching only the
 *  textblocks the edit touched and shifting the rest through `tr.mapping`. */
function followEdit(prev: FindReplaceState, tr: Transaction): FindReplaceState {
  const regex = compileQuery(prev.query, prev.caseSensitive, prev.useRegex);
  if (!regex) {
    return {
      ...prev,
      error: true,
      matches: [],
      activeIndex: -1,
      plain: DecorationSet.empty,
      decorations: DecorationSet.empty,
    };
  }
  const ranges = changedRanges(tr);
  let fullMatches: FindReplaceMatch[] | null = null;
  if (
    mapRangesExceed(tr, INCREMENTAL_MAX_RANGES) ||
    ranges.length === 0 ||
    ranges.length > INCREMENTAL_MAX_RANGES
  ) {
    fullMatches = computeMatches(
      tr.doc,
      prev.query,
      prev.caseSensitive,
      prev.useRegex,
    ).matches;
  }

  if (fullMatches) {
    const matches = fullMatches;
    const activeIndex = activeIndexFor(prev, matches);
    const plain = plainSet(tr.doc, matches);
    return {
      ...prev,
      error: false,
      matches,
      activeIndex,
      plain,
      decorations: withActive(tr.doc, plain, matches[activeIndex]),
    };
  }

  let lo = Infinity;
  let hi = -Infinity;
  for (const [a, b] of ranges) {
    if (a < lo) lo = a;
    if (b > hi) hi = b;
  }
  const near = computeMatchesNear(
    tr.doc,
    Math.max(0, lo - 1),
    Math.min(tr.doc.content.size, hi + 1),
    regex,
  );
  if (near.to - near.from > INCREMENTAL_MAX_SPAN) {
    const matches = computeMatches(
      tr.doc,
      prev.query,
      prev.caseSensitive,
      prev.useRegex,
    ).matches;
    const activeIndex = activeIndexFor(prev, matches);
    const plain = plainSet(tr.doc, matches);
    return {
      ...prev,
      error: false,
      matches,
      activeIndex,
      plain,
      decorations: withActive(tr.doc, plain, matches[activeIndex]),
    };
  }

  // Everything outside `near` lies wholly before or after the textblocks we
  // re-searched (their text didn't change), so only their positions shift.
  const kept: FindReplaceMatch[] = [];
  for (const m of prev.matches) {
    if (m.to <= near.from) kept.push(m);
    else if (m.from >= near.to) {
      const from = tr.mapping.map(m.from, 1);
      const to = tr.mapping.map(m.to, -1);
      if (from <= to) kept.push({ from, to, text: m.text });
    }
  }
  const matches = mergeSorted(kept, near.matches);
  const activeIndex = activeIndexFor(prev, matches);
  const mapped = prev.plain.map(tr.mapping, tr.doc);
  const stale = mapped
    .find(near.from, near.to)
    .filter((d) => d.from >= near.from && d.to <= near.to);
  const fresh = plainDecorations(near.matches);
  const plain = mapped.remove(stale).add(tr.doc, fresh);
  return {
    ...prev,
    error: false,
    matches,
    activeIndex,
    plain,
    decorations: withActive(tr.doc, plain, matches[activeIndex]),
  };
}

function activeIndexFor(
  prev: FindReplaceState,
  matches: FindReplaceMatch[],
): number {
  return matches.length
    ? prev.activeIndex < 0
      ? 0
      : Math.min(prev.activeIndex, matches.length - 1)
    : -1;
}

function mergeSorted(
  a: FindReplaceMatch[],
  b: FindReplaceMatch[],
): FindReplaceMatch[] {
  return [...a, ...b].sort((x, y) => x.from - y.from || x.to - y.to);
}

/**
 * Search/highlight engine for the find & replace bar, driven by meta
 * commands; inert until a query is set.
 */
export const findReplacePlugin = $prose(
  () =>
    new Plugin<FindReplaceState>({
      key: findReplaceKey,
      state: {
        init: () => EMPTY_STATE,
        apply(tr, prev) {
          const meta = tr.getMeta(findReplaceKey) as
            FindReplaceMeta | undefined;

          if (meta?.type === "clear") return EMPTY_STATE;

          if (meta?.type === "search") {
            const { matches, error } = computeMatches(
              tr.doc,
              meta.query,
              meta.caseSensitive,
              meta.useRegex,
            );
            // The first match from the caret on (wrapping), not the document's first.
            const caret = tr.selection.from;
            const fromCaret = matches.findIndex((m) => m.from >= caret);
            const activeIndex = matches.length ? Math.max(fromCaret, 0) : -1;
            const plain = plainSet(tr.doc, matches);
            return {
              query: meta.query,
              caseSensitive: meta.caseSensitive,
              useRegex: meta.useRegex,
              error,
              matches,
              activeIndex,
              plain,
              decorations: withActive(tr.doc, plain, matches[activeIndex]),
            };
          }

          if (meta?.type === "setActive") {
            return {
              ...prev,
              activeIndex: meta.index,
              decorations: withActive(
                tr.doc,
                prev.plain,
                prev.matches[meta.index],
              ),
            };
          }

          if (!tr.docChanged || !prev.query) return prev;
          return followEdit(prev, tr);
        },
      },
      props: {
        decorations(state) {
          return findReplaceKey.getState(state)?.decorations;
        },
      },
    }),
);
