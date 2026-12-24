import { useEffect, useRef } from "react";
import { Editor, editorViewCtx } from "@milkdown/kit/core";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { listenerCtx } from "@milkdown/kit/plugin/listener";
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react";
import { configureEditorRoot, withEditorCore } from "../editor-extensions";
import { useEditorRunner } from "../useEditorRunner";
import { parseMarkdownSource } from "../markdown/parse-markdown-source";
import { parseChange, parseWhole, type PreviewParse } from "../preview-parse";
import { pastReadOnly, setReadOnly } from "../read-only-plugin";
import { useSettings } from "../../prefs/SettingsContext";
import { useLatest } from "../../utils/hooks/useLatest";

interface Props {
  markdown: string;
  filePath: string | null;
}

/** The editor itself, read-only, with every syntax drawn: the preview shows
 *  exactly what the editor reads, from the same parser and plugins. */
function PreviewEditor({ markdown, filePath }: Props) {
  const { settings, t } = useSettings();
  const settingsRef = useLatest(settings);
  const docPathRef = useLatest(filePath);
  const labelRef = useLatest(t.splitPreview);

  useEditor((root) => {
    const editor = withEditorCore(
      Editor.make().config((ctx) => {
        configureEditorRoot(ctx, root, markdown, () => labelRef.current);
        ctx
          .get(listenerCtx)
          .mounted((ctx) => setReadOnly(ctx.get(editorViewCtx), true));
      }),
      {
        settings: settingsRef,
        docPath: docPathRef,
        // Read-only: nothing is ever pasted here.
        onImagePasteError: () => "",
        requestImageName: async () => null,
        preview: true,
      },
    );
    return editor;
  }, []);

  // Only the blocks that changed are replaced, so the rest keep their drawing.
  const run = useEditorRunner();
  const parsedRef = useRef<PreviewParse | null>(null);
  useEffect(() => {
    run((ctx) => {
      const view = ctx.get(editorViewCtx);
      const old = view.state.doc;
      const was = parsedRef.current;
      let next: ProseNode | null = null;
      if (was && was.text === markdown) next = was.doc;
      else if (was) {
        const changed = parseChange(ctx, was, markdown);
        if (changed) {
          next = changed.doc;
          parsedRef.current = changed;
        }
      }
      if (!next) {
        parsedRef.current = parseWhole(ctx, markdown);
        next = parsedRef.current?.doc ?? null;
      }
      if (!next) {
        next = parseMarkdownSource(ctx, markdown);
        if (!next) return;
      }
      if (!next) return;
      const start = old.content.findDiffStart(next.content);
      if (start === null) return;
      let { a, b } = old.content.findDiffEnd(next.content)!;
      const overlap = start - Math.min(a, b);
      if (overlap > 0) {
        a += overlap;
        b += overlap;
      }
      view.dispatch(
        pastReadOnly(
          view.state.tr
            .replace(start, a, next.slice(start, b))
            .setMeta("addToHistory", false),
        ),
      );
    });
  }, [markdown, run]);

  return <Milkdown />;
}

export function SplitPreview(props: Props) {
  return (
    <MilkdownProvider>
      <PreviewEditor {...props} />
    </MilkdownProvider>
  );
}
