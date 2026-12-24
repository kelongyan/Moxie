// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultValueCtx,
  Editor,
  editorViewCtx,
  rootCtx,
} from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { Plugin, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { pendingEditKey, type PendingState } from "./pending-types";
import { streamFollowPlugin } from "./stream-follow-plugin";

const pendingStub = $prose(
  () =>
    new Plugin<PendingState>({
      key: pendingEditKey,
      state: {
        init: () => ({ previews: [] }) as unknown as PendingState,
        apply: (tr, prev) =>
          tr.getMeta("test-writing")
            ? ({ previews: [] } as unknown as PendingState)
            : prev,
      },
    }),
);

let view: EditorView;
let editor: Editor;
let scroller: HTMLDivElement;
let queries: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  scroller = document.createElement("div");
  scroller.className = "editor-scroll";
  document.body.appendChild(scroller);
  editor = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, scroller);
      ctx.set(defaultValueCtx, "hello world");
    })
    .use(commonmark)
    .use(pendingStub)
    .use(streamFollowPlugin)
    .create();
  view = editor.ctx.get(editorViewCtx);
  queries = vi.spyOn(view.dom, "querySelector");
});

afterEach(async () => {
  queries.mockRestore();
  await editor.destroy();
  scroller.remove();
});

const moveCaret = (pos: number) => {
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)),
  );
};

describe("streamFollowPlugin", () => {
  it("never queries the DOM on ordinary typing or caret moves", () => {
    queries.mockClear();
    for (let i = 0; i < 50; i++) {
      view.dispatch(view.state.tr.insertText("x", view.state.selection.from));
      moveCaret(1 + (i % 5));
    }
    expect(queries).not.toHaveBeenCalled();
  });

  it("still starts following when a streaming proposal begins writing", () => {
    const raf = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
    const cancel = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => {});
    const span = document.createElement("span");
    span.className = "pending-insert-typing";
    span.textContent = "writing";
    view.dom.appendChild(span);
    queries.mockClear();

    view.dispatch(view.state.tr.setMeta("test-writing", true));
    expect(queries.mock.calls.length).toBeGreaterThan(0);
    expect(raf).toHaveBeenCalled();

    queries.mockClear();
    for (let i = 0; i < 10; i++) moveCaret(1 + i);
    expect(queries).not.toHaveBeenCalled();

    raf.mockRestore();
    cancel.mockRestore();
    span.remove();
  });
});
