// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Schema } from "@milkdown/kit/prose/model";
import { EditorState, Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { EditorView } from "@milkdown/kit/prose/view";
import { alignedBlocks, htmlAlignPlugin } from "./html-align";
import { unfoldFor } from "./details-fold";
import { rawHtmlPreviewKey } from "./details-fold";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    heading: { group: "block", content: "inline*" },
    html: { group: "inline", inline: true, content: "text*" },
    text: { group: "inline" },
  },
});
const tag = (source: string) =>
  schema.node("paragraph", null, [
    schema.node("html", null, [schema.text(source)]),
  ]);
const para = (words: string) =>
  schema.node("paragraph", null, [schema.text(words)]);

describe("aligned blocks", () => {
  it("are the blocks between an aligning tag and its close, nested ones innermost", () => {
    const doc = schema.node("doc", null, [
      para("before"),
      tag('<div align="center">'),
      schema.node("heading", null, [schema.text("Title")]),
      tag("<p align=right>"),
      para("signed"),
      tag("</p>"),
      para("centred"),
      tag("</div>"),
      para("after"),
    ]);
    const kinds = alignedBlocks(doc).map(({ from, align }) => [
      doc.resolve(from).nodeAfter!.textContent,
      align,
    ]);
    expect(kinds).toEqual([
      ["Title", "center"],
      ["signed", "right"],
      ["centred", "center"],
    ]);
  });

  it("leave a tag that never closes, or a div without align, alone", () => {
    const doc = schema.node("doc", null, [
      tag("<div>"),
      para("plain"),
      tag("</div>"),
    ]);
    expect(alignedBlocks(doc)).toEqual([]);
  });
});

describe("short-circuits when nothing is folded or aligned", () => {
  let view: EditorView | null = null;
  afterEach(() => view?.destroy());

  it("html-align returns the exact same DecorationSet reference on plain prose edits", async () => {
    const {
      Editor: MilkdownEditor,
      defaultValueCtx,
      rootCtx,
    } = await import("@milkdown/kit/core");
    const { commonmark } = await import("@milkdown/kit/preset/commonmark");
    const ed = await MilkdownEditor.make()
      .config((ctx) => {
        ctx.set(rootCtx, document.createElement("div"));
        ctx.set(defaultValueCtx, "one\n\ntwo");
      })
      .use(commonmark)
      .use(htmlAlignPlugin)
      .create();
    const v = ed.ctx.get((await import("@milkdown/kit/core")).editorViewCtx);
    view = v;
    // The plugin's key starts with "html-align":
    const pluginInstance = v.state.plugins.find((p) =>
      String((p as unknown as { key: string }).key).startsWith("html-align"),
    )!;
    const getState = (s: typeof v.state) => {
      // `PluginKey.getState` reads by field key; grab it from field name matching:
      return pluginInstance.getState(s) as { set: unknown };
    };
    const set1 = getState(v.state).set;
    v.dispatch(v.state.tr.insertText("x", 3));
    expect(getState(v.state).set).toBe(set1);
    v.dispatch(v.state.tr.insertText("y", 2));
    expect(getState(v.state).set).toBe(set1);
    await ed.destroy();
  });

  it("unfoldFor never calls foldAttention on a plain caret move", () => {
    const schema2 = new Schema({
      nodes: {
        doc: { content: "paragraph+" },
        paragraph: { content: "text*" },
        text: {},
      },
    });
    let calls = 0;
    const foldPlugin = new Plugin({
      key: rawHtmlPreviewKey,
      state: {
        init: () =>
          ({
            spans: [
              {
                headPos: 20,
                head: { from: 21, to: 30, text: "<details>" },
                bodyFrom: 30,
                endPos: 40,
                end: { from: 41, to: 52, text: "</details>" },
                endSize: 12,
              },
            ],
            open: new Map(),
          }) as unknown as import("./details-fold").RawHtmlPreviewState,
        apply: (_tr, prev) => prev,
      },
    });
    const provider = new Plugin({
      key: new PluginKey("provider-attn"),
      state: {
        init: () => ({}),
        apply: (_tr, prev) => prev,
      },
    });
    (provider.spec as Record<string, unknown>).foldAttention = () => {
      calls++;
      return [{ key: "a", from: 32, to: 35 }];
    };
    const base = EditorState.create({
      doc: schema2.node("doc", null, [
        schema2.node("paragraph", null, [schema2.text("hello world")]),
      ]),
      plugins: [foldPlugin, provider],
    });
    const tr = base.tr.setMeta("x", 1).setMeta("addToHistory", false);
    const next = base.apply(tr);
    const result = unfoldFor([tr], base, next);
    expect(result).toBeNull();
    expect(calls).toBe(0);
  });
});
