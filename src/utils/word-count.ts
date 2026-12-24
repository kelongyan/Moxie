import { onMemoryIdle } from "./memory-idle";

export interface WordCount {
  words: number;
}

const segmenter: Intl.Segmenter | undefined =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : undefined;

/** Han characters, kana and iteration marks each count, as writers there
 *  count length. Hangul is spaced and counts by word. */
const CJK_CHAR =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々〆〇]/gu;

/** The words of a stretch of prose with no blank line in it. */
function countText(text: string): number {
  if (!segmenter) {
    let words = 0;
    for (const chunk of text.trim().split(/\s+/).filter(Boolean)) {
      const cjk = chunk.match(CJK_CHAR)?.length ?? 0;
      words +=
        cjk + (chunk.replace(CJK_CHAR, "").match(/[\p{L}\p{N}]/u) ? 1 : 0);
    }
    return words;
  }
  let words = 0;
  for (const { segment, isWordLike } of segmenter.segment(text)) {
    if (!isWordLike) continue;
    words += segment.match(CJK_CHAR)?.length || 1;
  }
  return words;
}

// Each paragraph's count, cached by its text: segmenting a long document
// whole after every edit was slow, and no word crosses a line break. Kept to
// PARAGRAPHS_KEPT or twice the last count's paragraphs, whichever is more;
// past that only the last count's paragraphs stay. (Cleared at a fixed cap,
// a longer document was recounted whole on every edit; keeping only the last
// count, switching back from another tab recounted it whole.)
const PARAGRAPHS_KEPT = 50_000;
const paragraphCounts = new Map<string, number>();
onMemoryIdle(() => paragraphCounts.clear());

/** An image's turn or width kept in its title (`{moxie-rotate=90}`,
 *  images/image-rotation.ts): layout, not words. */
const IMAGE_TITLE_METADATA =
  /\{(?:\s*(?:moxie|textus|levis)-(?:width|rotate)=[^\s}]*)+\s*\}/g;

function countParagraph(text: string): number {
  let words = paragraphCounts.get(text);
  if (words === undefined) {
    words = countText(text.replace(IMAGE_TITLE_METADATA, ""));
    paragraphCounts.set(text, words);
  }
  return words;
}

/**
 * Counts words via Intl.Segmenter. Chinese and Japanese count each character
 * (红楼梦 is three); fenced code blocks are left out.
 */
export function countWords(markdown: string): WordCount {
  let words = 0;
  let paragraph = "";
  let inFence = false;
  const paragraphs: string[] = [];
  const flush = () => {
    if (paragraph) {
      words += countParagraph(paragraph);
      paragraphs.push(paragraph);
    }
    paragraph = "";
  };
  // Walk lines with indexOf instead of `split("\n")`: a 50,000-line file
  // would otherwise allocate a 50,000-element array on every count.
  let from = 0;
  for (;;) {
    const nl = markdown.indexOf("\n", from);
    const line = nl < 0 ? markdown.slice(from) : markdown.slice(from, nl);
    from = nl < 0 ? markdown.length + 1 : nl + 1;
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      flush();
    } else if (!inFence) {
      if (line.trim() === "") flush();
      else paragraph += line + "\n";
    }
    if (nl < 0) break;
  }
  flush();
  if (paragraphCounts.size > Math.max(PARAGRAPHS_KEPT, 2 * paragraphs.length)) {
    const kept = paragraphs.map(
      (text) => [text, paragraphCounts.get(text)!] as const,
    );
    paragraphCounts.clear();
    for (const [text, count] of kept) paragraphCounts.set(text, count);
  }
  return { words };
}
