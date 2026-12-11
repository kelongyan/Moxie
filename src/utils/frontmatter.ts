const FENCE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** The front matter block and what follows it. */
export function splitFrontmatter(text: string): {
  yaml: string | null;
  body: string;
} {
  const m = FENCE.exec(text);
  if (!m) return { yaml: null, body: text };
  return { yaml: m[1], body: text.slice(m[0].length) };
}
