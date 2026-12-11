import { useEffect } from "react";
import { editorViewCtx } from "@milkdown/kit/core";
import { closeHistory } from "@milkdown/kit/prose/history";
import type { Ctx } from "@milkdown/kit/ctx";
import { cachedDocument } from "../ai/doc-markdown";
import { parseMarkdownSource } from "../editor/markdown/parse-markdown-source";
import { markChangeSource } from "../editor/change-source";
import {
  setOpenDocument,
  type OpenDocumentAccess,
} from "../document/open-documents";
import type { EditorRunner } from "../editor/useEditorRunner";

/** A short name for the document's version: changes whenever its text
 *  does. */
function documentRevision(markdown: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < markdown.length; i++) {
    hash ^= markdown.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${markdown.length}-${(hash >>> 0).toString(36)}`;
}

/** The document made to read `markdown`, as one undo step: only the blocks
 *  that differ are rewritten, so the caret stays. */
function replaceDocument(ctx: Ctx, markdown: string): boolean {
  const view = ctx.get(editorViewCtx);
  const parsed = parseMarkdownSource(ctx, markdown);
  if (!parsed || typeof parsed === "string") return false;
  const before = view.state.doc.content;
  const after = parsed.content;
  let start = 0;
  while (
    start < before.childCount &&
    start < after.childCount &&
    before.child(start).eq(after.child(start))
  )
    start++;
  let endBefore = before.childCount;
  let endAfter = after.childCount;
  while (
    endBefore > start &&
    endAfter > start &&
    before.child(endBefore - 1).eq(after.child(endAfter - 1))
  ) {
    endBefore--;
    endAfter--;
  }
  if (start === endBefore && start === endAfter) return true;
  let from = 0;
  for (let i = 0; i < start; i++) from += before.child(i).nodeSize;
  let to = from;
  for (let i = start; i < endBefore; i++) to += before.child(i).nodeSize;
  const nodes = [];
  for (let i = start; i < endAfter; i++) nodes.push(after.child(i));
  const tr = view.state.tr.replaceWith(from, to, nodes);
  closeHistory(tr);
  view.dispatch(markChangeSource(tr, "user"));
  return true;
}

/** Keeps this tab's editor available to the app by path, for a file move's
 *  link rewrite while unsaved text is still in it. */
export function useOpenDocument(
  run: EditorRunner,
  filePath: string | null,
): void {
  useEffect(() => {
    if (!filePath) return;
    const text = () =>
      run(
        (ctx) => cachedDocument(ctx, ctx.get(editorViewCtx).state.doc).markdown,
      ) ?? "";
    const access: OpenDocumentAccess = {
      text,
      revision: () => documentRevision(text()),
      replaceText: (next, revision) =>
        documentRevision(text()) === revision &&
        (run((ctx) => replaceDocument(ctx, next)) ?? false),
    };
    setOpenDocument(filePath, access);
    return () => setOpenDocument(filePath, null, access);
  }, [run, filePath]);
}
