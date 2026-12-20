// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { editorViewCtx } from "@milkdown/kit/core";
import type { Editor } from "@milkdown/kit/core";
import { createTestEditor } from "../../document-view/editor-test-harness";
import { pendingEditKey, type PendingPreview } from "./pending-edit-plugin";

let editor: Editor | null = null;
afterEach(async () => {
  await editor?.destroy();
  editor = null;
});

const TEXT = "Alpha beta. Gamma delta.";

function appendPreview(callId: string): PendingPreview {
  return {
    callId,
    proposal: { action: "append", text: "New." },
    from: 1,
    to: 1,
    expectedText: "",
    replacement: "New.",
  };
}

it("removes several previews in one transaction", async () => {
  editor = await createTestEditor(TEXT);
  editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    view.dispatch(
      view.state.tr.setMeta(pendingEditKey, {
        type: "add",
        previews: ["a", "b", "c"].map(appendPreview),
      }),
    );
    view.dispatch(
      view.state.tr.setMeta(pendingEditKey, {
        type: "removeMany",
        callIds: ["a", "c"],
      }),
    );
    expect(
      pendingEditKey.getState(view.state)?.previews.map((p) => p.callId),
    ).toEqual(["b"]);
  });
});

it("keeps parked changes when a visible sentence is decided", async () => {
  editor = await createTestEditor(TEXT);
  editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    const sentence = (before: string, after: string) => ({
      from: 1,
      to: 13,
      before,
      after,
      take: null,
      expected: TEXT,
    });
    const preview: PendingPreview = {
      callId: "c1",
      proposal: { action: "replace", block: "k3f9", text: "New." },
      from: 1,
      to: 1 + TEXT.length,
      expectedText: TEXT,
      replacement: "New.",
      sentences: {
        hunks: [],
        changes: [sentence("Alpha beta.", "Alpha.")],
        parked: [sentence("Gamma delta.", "Gamma.")],
      },
    };
    view.dispatch(
      view.state.tr.setMeta(pendingEditKey, {
        type: "add",
        previews: [preview],
      }),
    );
    view.dispatch(
      view.state.tr.setMeta(pendingEditKey, {
        type: "decide",
        callId: "c1",
        index: 0,
        take: true,
      }),
    );
    const after = pendingEditKey.getState(view.state)?.previews[0];
    expect(after?.sentences?.changes[0].take).toBe(true);
    expect(after?.sentences?.parked).toHaveLength(1);
    expect(after?.sentences?.parked?.[0].after).toBe("Gamma.");
  });
});
