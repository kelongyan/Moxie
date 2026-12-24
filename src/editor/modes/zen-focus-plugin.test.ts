// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { editorViewCtx } from "@milkdown/kit/core";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { Editor } from "@milkdown/kit/core";
import { createTestEditor } from "../../document-view/editor-test-harness";

let editor: Editor | null = null;
beforeAll(async () => {
  document.documentElement.classList.remove("zen");
  editor = await createTestEditor("One paragraph.\n\nTwo paragraphs.", {
    enableCompletion: false,
    enableGrammarCheck: false,
  });
}, 30000);

afterAll(async () => {
  document.documentElement.classList.remove("zen");
  await editor?.destroy();
});

const view = () => editor!.action((ctx) => ctx.get(editorViewCtx))!;

describe("zenFocusPlugin", () => {
  it("draws no zen-focused root class outside zen mode", () => {
    document.documentElement.classList.remove("zen");
    view().dispatch(view().state.tr);
    expect(view().dom.classList.contains("zen-focused")).toBe(false);
    expect(view().dom.querySelectorAll(".zen-current").length).toBe(0);
  });

  it("marks the root and current block in zen mode, and clears both on leaving", () => {
    document.documentElement.classList.add("zen");
    view().dispatch(
      view().state.tr.setSelection(TextSelection.atStart(view().state.doc)),
    );
    expect(view().dom.classList.contains("zen-focused")).toBe(true);
    expect(view().dom.querySelectorAll(".zen-current").length).toBe(1);

    document.documentElement.classList.remove("zen");
    view().dispatch(view().state.tr);
    expect(view().dom.classList.contains("zen-focused")).toBe(false);
    expect(view().dom.querySelectorAll(".zen-current").length).toBe(0);
  });
});
