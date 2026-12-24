import type { Node as ProseNode } from "@milkdown/kit/prose/model";

/**
 * The commonest joins a long edit makes (a Replace All changes thousands of
 * paragraphs between headings) are between a plain paragraph and another
 * plain paragraph or a plain ATX heading. Reading each of those back with
 * remark parsed hundreds of distinct paragraphs for one structural fact:
 * two lines with no Markdown punctuation between a blank line read back as
 * two blocks, with those exact words and nothing else. Only lines made
 * wholly of letters, digits, spaces and non-ASCII punctuation take this
 * path; anything else is left to the caller's full read-back.
 */

// No ASCII punctuation at all: excludes backslash, backtick, emphasis,
// brackets, links, tags, entities, hashes, list/fence markers, setext
// underlines, table pipes and HTML comment openers.
const ASCII_PUNCT = /[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/;

/** True when `line` is one non-empty line of plain text that cannot open
 *  or close a block construct, start an inline construct, or merge into a
 *  neighbouring block across a blank line. */
export function isPlainLine(line: string): boolean {
  if (!line || line.trim() !== line || line.length > 4096) return false;
  if (ASCII_PUNCT.test(line)) return false;
  for (const ch of line) if (ch.charCodeAt(0) < 0x20) return false;
  return true;
}

/**
 * The exact string `blockMarkdown` writes for a plain single-block node,
 * computed without running the serializer: a plain paragraph writes its
 * text, a plain ATX heading writes its hashes and text. Null for anything
 * else, and only trusted where callers keep the block's own text equal to
 * it. Verified against the real serializer in plain-seam.test.ts.
 */
export function plainWrittenText(node: ProseNode): string | null {
  if (node.childCount !== 1 || !node.firstChild?.isText || node.marks.length)
    return null;
  const text = node.textContent;
  if (node.type.name === "paragraph" && isPlainLine(text)) return text;
  if (node.type.name === "heading") {
    const level = node.attrs.level;
    if (
      typeof level === "number" &&
      level >= 1 &&
      level <= 6 &&
      isPlainLine(text)
    )
      return `${"#".repeat(level)} ${text}`;
  }
  return null;
}

/** `text` and heading level when `line` is a plain ATX heading line
 *  ("## Title", 1–6 '#', a space, then plain text with no trailing '#'),
 *  else null. */
export function plainHeading(
  line: string,
): { text: string; level: number } | null {
  const match = /^ {0,3}(#{1,6}) (.+)$/.exec(line);
  if (!match || line.includes("\n")) return null;
  const content = match[2].trimEnd();
  if (!isPlainLine(content)) return null;
  if (content.endsWith("#")) return null;
  return { text: content, level: match[1].length };
}

export interface PlainSeamShape {
  kind: "paragraph" | "heading";
  level?: number;
  /** Expected text content of the block. */
  text: string;
}

/** The shape a plain seam side reads back as on its own, or null when the
 *  caller must read it back in full. `node` must be the exact block
 *  `text` belongs to (never a neighbouring block of a multi-block run). */
export function plainSideShape(
  text: string,
  node: ProseNode,
): PlainSeamShape | null {
  if (node.childCount !== 1 || !node.firstChild?.isText || node.marks.length)
    return null;
  if (node.type.name === "paragraph" && isPlainLine(text)) {
    return { kind: "paragraph", text };
  }
  if (node.type.name === "heading") {
    const heading = plainHeading(text);
    if (
      heading !== null &&
      node.textContent === heading.text &&
      node.attrs.level === heading.level
    )
      return { kind: "heading", level: heading.level, text: heading.text };
  }
  return null;
}
