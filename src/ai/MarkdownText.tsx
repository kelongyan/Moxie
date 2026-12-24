import { useLayoutEffect, useMemo, useRef } from "react";
import { Cascade } from "../ui/cascade";
import {
  renderMarkdownHtml,
  renderMarkdownInlineHtml,
} from "../editor/markdown/render-html";
import { useKatexHtml } from "../editor/math/useKatexHtml";
import { useKatexReady } from "../editor/math/katex-loader";
import { splitStreamBlocks } from "./chat/markdown-stream-blocks";

/** Renders `html` into detached nodes once, then keeps those exact nodes in
 *  place until `html` changes (or `revision` changes, for KaTeX loading). */
function nodesFor(
  template: HTMLTemplateElement,
  cache: Map<string, ChildNode[]>,
  html: string,
): ChildNode[] {
  const known = cache.get(html);
  if (known) return known;
  template.innerHTML = html;
  const nodes = Array.from(template.content.childNodes).map((n) =>
    n.cloneNode(true),
  ) as ChildNode[];
  if (cache.size > 64) cache.clear();
  cache.set(html, nodes);
  return nodes;
}

/**
 * Renders an assistant reply as markdown. The model's output is untrusted
 * (prompt injection), so it is sanitized before `dangerouslySetInnerHTML`.
 * `live`: the reply is still streaming, its words cascading in.
 *
 * While `live`, earlier closed paragraphs are cached as rendered DOM nodes
 * and never re-parsed or re-mounted; only the trailing open paragraph is
 * re-rendered on each token. The root's direct children stay the Markdown
 * elements themselves (no wrapper), so the last-child caret and margins
 * behave exactly as before.
 */
export function MarkdownText({
  text,
  live = false,
}: {
  text: string;
  live?: boolean;
}) {
  const katexReady = useKatexReady();
  // Non-streaming replies keep the original single-pass HTML path.
  const html = useKatexHtml(text, renderMarkdownHtml);

  const root = useRef<HTMLDivElement>(null);
  const cascade = useRef<Cascade | null>(null);
  const cacheRef = useRef<{
    template: HTMLTemplateElement | null;
    byHtml: Map<string, ChildNode[]>;
  }>({ template: null, byHtml: new Map() });

  // Stable blocks' HTML is memoized per part text so unchanged earlier
  // parts never run `renderMarkdownHtml` (marked + DOMPurify) again.
  const partHtmls = usePartHtmls(text, live, katexReady);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    if (!partHtmls) return;
    const c = cacheRef.current;
    c.template ??= document.createElement("template");
    // Minimal DOM update: walk children in order, inserting only nodes
    // whose HTML block changed. Stable blocks keep their exact DOM nodes.
    const expected: ChildNode[] = [];
    for (const partHtml of partHtmls)
      expected.push(...nodesFor(c.template, c.byHtml, partHtml));
    let cursor: ChildNode | null = el.firstChild;
    let i = 0;
    while (i < expected.length) {
      const want = expected[i];
      if (cursor === want) {
        cursor = cursor.nextSibling;
        i++;
        continue;
      }
      if (cursor) el.insertBefore(want, cursor);
      else el.appendChild(want);
      i++;
    }
    while (cursor) {
      const next = cursor.nextSibling;
      el.removeChild(cursor);
      cursor = next;
    }
    if (live) (cascade.current ??= new Cascade()).play(el);
  }, [partHtmls, live]);

  // Safe at this boundary because the generated HTML is sanitized above.
  return live ? (
    <div ref={root} className="agent-markdown" />
  ) : (
    <div
      ref={root}
      className="agent-markdown"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** Memoizes `renderMarkdownHtml(part)` per part text, re-rendering all when
 *  KaTeX finishes loading (`katexReady` flips) just like `useKatexHtml`. */
function usePartHtmls(
  text: string,
  live: boolean,
  katexReady: boolean,
): string[] | null {
  const memo = useRef<{ text: string; html: string }[]>([]);
  const memoKatexFlag = useRef(katexReady);
  return useMemo(() => {
    const parts = live ? splitStreamBlocks(text) : null;
    if (!parts) return null;
    const prev = katexReady === memoKatexFlag.current ? memo.current : [];
    memoKatexFlag.current = katexReady;
    const next = parts.map((part, i) => {
      const known = prev[i];
      if (known && known.text === part) return known;
      return { text: part, html: renderMarkdownHtml(part) };
    });
    memo.current = next;
    return next.map((n) => n.html);
  }, [text, live, katexReady]);
}

/**
 * A review note's words with their inline Markdown, sanitized like a reply;
 * the card keeps line breaks.
 */
export function InlineMarkdownText({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdownInlineHtml(text), [text]);
  // Safe: renderMarkdownInlineHtml sanitizes.
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}
