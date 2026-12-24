/**
 * Splits a streaming Markdown reply into stable leading chunks and one live
 * trailing chunk, so a token arriving at the end only re-parses the last
 * paragraph instead of the whole reply. A cut is only made at a blank line
 * where neither side can reach across it: never inside a code fence, `$$`
 * math block, list, table, blockquote, HTML block or after a line that can
 * continue the next line (a setext underline, a link reference, a `<!--`
 * comment). Any link reference definition (`[id]: url`) anywhere in the
 * reply turns splitting off altogether, because an earlier block's
 * `[label][id]` depends on a definition that may arrive later.
 */

const LINK_DEF = /^ {0,3}\[(?!\^)[^\]\n]+\]:/m;
const CONTAINER = /^(?:[ \t]*(?:>|[-+*]|\d{1,9}[.)])(?=[ \t]|$)[ \t]?)*[ \t]*/;

function startsFence(line: string): string | null {
  const m = /^(`{3,}|~{3,})(.*)$/.exec(line.replace(CONTAINER, ""));
  if (!m) return null;
  if (m[1][0] === "`" && m[2].includes("`")) return null;
  return m[1];
}

/** Why a boundary right after `lines` (where `lines` ends at a blank line)
 *  is not safe to cut on, else null. */
function unsafeAfter(
  lines: string[],
  inFence: string | null,
  inMath: boolean,
  inHtml: boolean,
): boolean {
  if (inFence || inMath || inHtml) return true;
  let last = "";
  for (let i = lines.length - 1; i >= 0; i--)
    if (lines[i].trim()) {
      last = lines[i];
      break;
    }
  if (!last) return false;
  const trimmed = last.trimStart();
  // A list item, blockquote, table row or heading-looking continuation
  // after a blank line can belong to the previous construct (loose list,
  // multi-paragraph blockquote, setext underline, lazy continuation).
  if (/^(?:[-+*>|]|\d{1,9}[.)])/.test(trimmed)) return true;
  if (/^([-*_])(?:\s*\1){2,}\s*$/.test(last)) return true;
  if (/^(?:={3,}|-{3,})\s*$/.test(last)) return true;
  if (/^</.test(trimmed)) return true;
  if (/:$/.test(last)) return true; // often introduces a list or code block
  if (/ {2,}$/.test(last)) return true; // trailing spaces = hard break
  return false;
}

export function splitStreamBlocks(text: string): string[] {
  if (text.length < 256 || LINK_DEF.test(text)) return [text];
  const out: string[] = [];
  // Exact character ranges of lines: [startOffset, endOffsetWithoutNewline,
  // nextLineStartOffset].
  const spans: [number, number, number][] = [];
  let from = 0;
  for (;;) {
    const nl = text.indexOf("\n", from);
    if (nl < 0) {
      spans.push([from, text.length, text.length]);
      break;
    }
    spans.push([from, nl, nl + 1]);
    from = nl + 1;
  }
  let start = 0;
  let inFence: string | null = null;
  let inMath = false;
  let inHtml = false;
  let mathCount = 0;
  const htmlTags: string[] = [];

  const track = (line: string) => {
    const fence = startsFence(line);
    if (inFence) {
      if (
        fence &&
        fence[0] === inFence[0] &&
        fence.length >= inFence.length &&
        line.replace(CONTAINER, "").slice(fence.length).trim() === ""
      )
        inFence = null;
      return;
    }
    if (fence) {
      inFence = fence;
      return;
    }
    if (/^ {0,3}\$\$/.test(line.trim())) {
      const dollars = line.match(/\$\$/g)?.length ?? 0;
      mathCount += dollars;
      inMath = mathCount % 2 === 1;
      if (inMath) return;
    }
    if (!inMath) {
      const open = line.match(/<(div|details|section|table|pre|ul|ol)\b/i);
      if (open) {
        htmlTags.push(open[1].toLowerCase());
        inHtml = true;
      }
      const close = line.match(/<\/(div|details|section|table|pre|ul|ol)>/i);
      if (close && htmlTags.length) {
        htmlTags.pop();
        inHtml = htmlTags.length > 0;
      }
    }
  };

  for (let i = 0; i < spans.length; i++) {
    const line = text.slice(spans[i][0], spans[i][1]);
    track(line);
    if (line.trim() !== "" || i <= start || inFence || inMath || inHtml)
      continue;
    // Find the end of this blank-line run: the next non-blank line must
    // exist (never cut at the very end of a still-streaming reply) and
    // the left side must be a cleanly closed block.
    let j = i + 1;
    while (j < spans.length) {
      const nextLine = text.slice(spans[j][0], spans[j][1]);
      if (nextLine.trim() !== "") break;
      j++;
    }
    if (j >= spans.length) break;
    const leftLines: string[] = [];
    for (let k = start; k < i; k++)
      leftLines.push(text.slice(spans[k][0], spans[k][1]));
    if (unsafeAfter(leftLines, null, false, false)) continue;
    const cut = spans[j][0];
    out.push(text.slice(spans[start][0], cut));
    start = j;
    i = j - 1;
  }
  out.push(text.slice(spans[start][0]));
  return out;
}
