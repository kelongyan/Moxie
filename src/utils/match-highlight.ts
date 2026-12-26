import { searchFold } from "./search-fold";

/**
 * The ranges of `text` the query names, for drawing the letters it hit:
 * one [start, end) per run of matched characters, by a case- and
 * accent-insensitive scan (the fold `searchFold` does, mapped back to the
 * original's offsets). Pinyin-only matches highlight nothing - there is no
 * run of the name to point at.
 */
export function matchRanges(text: string, query: string): [number, number][] {
  const needle = searchFold(query.trim());
  if (!needle) return [];
  const folded: (string | null)[] = [];
  const offsets: number[] = [];
  for (let i = 0; i < text.length;) {
    const ch = text[i];
    if (ch.charCodeAt(0) > 0x7f) {
      // A non-ASCII letter's folds can change length (é NFD → e): fold the
      // whole grapheme-ish run of one code point, keeping where it started.
      const cp = text.codePointAt(i)!;
      const size = cp > 0xffff ? 2 : 1;
      const piece = searchFold(text.slice(i, i + size));
      for (let k = 0; k < piece.length; k++) {
        folded.push(piece[k]);
        offsets.push(i);
      }
      i += size;
    } else {
      folded.push(ch.toLowerCase());
      offsets.push(i);
      i += 1;
    }
  }
  const hay = folded.map((c) => c ?? "").join("");
  const ranges: [number, number][] = [];
  let from = 0;
  for (;;) {
    const at = hay.indexOf(needle, from);
    if (at < 0) break;
    const start = offsets[at];
    const last = offsets[at + needle.length - 1];
    // Overlapping runs merge by pushing a wider one over the last.
    const end = last + (text.codePointAt(last)! > 0xffff ? 2 : 1);
    if (ranges.length > 0 && ranges[ranges.length - 1][1] >= start)
      ranges[ranges.length - 1][1] = end;
    else ranges.push([start, end]);
    from = at + needle.length;
  }
  return ranges;
}

/** Splits `text` at `ranges` into the plain and highlighted pieces, for a
 *  renderer that wraps the hits in a `<mark>` (or any class). */
export function splitAtRanges(
  text: string,
  ranges: [number, number][],
): { text: string; hit: boolean }[] {
  const parts: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) parts.push({ text: text.slice(at, start), hit: false });
    parts.push({ text: text.slice(start, end), hit: true });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false });
  return parts;
}
