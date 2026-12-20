export type ReleaseInline =
  | { type: "text"; value: string }
  | { type: "strong"; value: string }
  | { type: "code"; value: string }
  | { type: "link"; value: string; href: string };

export type ReleaseBlock =
  | { kind: "heading"; level: 1 | 2 | 3; inlines: ReleaseInline[] }
  | { kind: "paragraph"; inlines: ReleaseInline[] }
  | { kind: "list"; items: ReleaseInline[][] }
  | { kind: "divider" };

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[[^\]\n]*\]\([^)\n]*\))/g;
const LINK = /^\[([^\]\n]*)\]\(([^)\n]*)\)$/;
const SAFE_LINK = /^https?:\/\/\S+$/i;
const HEADING = /^(#{1,6})\s+(.*)$/;
const DIVIDER = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const ORDERED = /^\s*\d+[.)]\s+(.*)$/;

function pushText(nodes: ReleaseInline[], value: string) {
  if (!value) return;
  const last = nodes[nodes.length - 1];
  if (last?.type === "text") last.value += value;
  else nodes.push({ type: "text", value });
}

function inline(text: string): ReleaseInline[] {
  const nodes: ReleaseInline[] = [];
  let cursor = 0;
  for (const match of text.matchAll(INLINE)) {
    const start = match.index ?? 0;
    if (start > cursor) pushText(nodes, text.slice(cursor, start));
    const [raw, code, strong, link] = match;
    if (code) nodes.push({ type: "code", value: code.slice(1, -1).trim() });
    else if (strong) nodes.push({ type: "strong", value: strong.slice(2, -2) });
    else if (link) {
      const detail = LINK.exec(link);
      const href = detail?.[2]?.trim() ?? "";
      if (detail && SAFE_LINK.test(href))
        nodes.push({
          type: "link",
          value: detail[1]?.trim() || href,
          href,
        });
      else pushText(nodes, raw);
    }
    cursor = start + raw.length;
  }
  if (cursor < text.length) pushText(nodes, text.slice(cursor));
  return nodes;
}

/** A deliberately small Markdown subset for remote release notes. Unsupported
 *  markup stays readable text; no HTML is ever produced. */
export function parseReleaseNotes(markdown: string): ReleaseBlock[] {
  const blocks: ReleaseBlock[] = [];
  let paragraph: string[] = [];
  let list: ReleaseInline[][] | null = null;
  const flushParagraph = () => {
    if (!paragraph.length) return;
    const text = paragraph.join("\n").trim();
    paragraph = [];
    if (text) blocks.push({ kind: "paragraph", inlines: inline(text) });
  };
  const flushList = () => {
    if (!list) return;
    blocks.push({ kind: "list", items: list });
    list = null;
  };

  for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) {
      flushParagraph();
      flushList();
      continue;
    }
    if (DIVIDER.test(line)) {
      flushParagraph();
      flushList();
      blocks.push({ kind: "divider" });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({
        kind: "heading",
        level: Math.min(heading[1]?.length ?? 1, 3) as 1 | 2 | 3,
        inlines: inline((heading[2] ?? "").trim()),
      });
      continue;
    }
    const item = BULLET.exec(line) ?? ORDERED.exec(line);
    if (item) {
      flushParagraph();
      list ??= [];
      list.push(inline((item[1] ?? "").trim()));
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  flushParagraph();
  flushList();
  return blocks;
}
