export interface HeadingInfo {
  level: number;
  text: string;
}

/** Blockquote and list markers a fence may sit behind, as in `2. ```` or
 *  `> ~~~`; they are stripped before looking for the fence itself. */
const CONTAINER_PREFIX =
  /^(?:[ \t]*(?:>|[-+*]|\d{1,9}[.)])(?=[ \t]|$)[ \t]?)*[ \t]*/;
const FENCE = /^(`{3,}|~{3,})(.*)$/;

/**
 * Parses ATX headings (# ... ######) out of raw markdown, skipping
 * fenced code blocks so a shell comment like `# foo` isn't mistaken
 * for a heading. As in CommonMark, a fence closes only on a run of the
 * same character at least as long as the one that opened it, with
 * nothing after it.
 */
export function parseHeadings(markdown: string): HeadingInfo[] {
  const headings: HeadingInfo[] = [];
  let fence: string | null = null;

  // Walk lines by cursor instead of allocating a `split("\n")` array on
  // every edit (a 5,000-heading document's lines are only read, not stored).
  let from = 0;
  for (;;) {
    const nl = markdown.indexOf("\n", from);
    const line = nl < 0 ? markdown.slice(from) : markdown.slice(from, nl);
    from = nl < 0 ? markdown.length + 1 : nl + 1;
    const fenceMatch = FENCE.exec(line.replace(CONTAINER_PREFIX, ""));
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1][0] === fence[0] &&
        fenceMatch[1].length >= fence.length &&
        fenceMatch[2].trim() === ""
      ) {
        fence = null;
      }
    } else if (
      fenceMatch &&
      !(fenceMatch[1][0] === "`" && fenceMatch[2].includes("`"))
    ) {
      fence = fenceMatch[1];
    } else {
      const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
      if (match) headings.push({ level: match[1].length, text: match[2] });
    }
    if (nl < 0) break;
  }

  return headings;
}
