// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { editorViewCtx, serializerCtx } from "@milkdown/kit/core";
import type { Editor } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { createTestEditor } from "../../document-view/editor-test-harness";
import { usePendingEdits } from "./usePendingEdits";
import { pendingEditKey } from "./pending-edit-plugin";

const emptyRects = () => [] as unknown as DOMRectList;
const zeroRect = () =>
  ({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    toJSON: () => ({}),
  }) as DOMRect;
if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = emptyRects;
  Range.prototype.getBoundingClientRect = zeroRect;
}
const textProto = Text.prototype as unknown as {
  getClientRects?: typeof emptyRects;
  getBoundingClientRect?: typeof zeroRect;
};
if (!textProto.getClientRects) {
  textProto.getClientRects = emptyRects;
  textProto.getBoundingClientRect = zeroRect;
}

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.replaceChildren();
});

function runner(e: Editor) {
  return <T>(fn: (ctx: Ctx) => T) => e.action(fn);
}

function markdown(e: Editor) {
  return e.action((ctx) =>
    ctx.get(serializerCtx)(ctx.get(editorViewCtx).state.doc),
  );
}

async function setup(options: Parameters<typeof usePendingEdits>[1] = {}) {
  editor = await createTestEditor("");
  const e = editor;
  const hook = renderHook(() => usePendingEdits(runner(e), options));
  const sync = () =>
    act(() =>
      hook.result.current.syncFromPlugin(
        e.action(
          (ctx) =>
            pendingEditKey.getState(ctx.get(editorViewCtx).state)?.previews ??
            [],
        ),
      ),
    );
  const show = (proposals: { callId: string; text: string }[]) => {
    act(() =>
      hook.result.current.showPreviews(
        proposals.map(({ callId, text }) => ({
          callId,
          proposal: { action: "append", text },
        })),
        null,
      ),
    );
    sync();
  };
  return { hook, sync, show, e };
}

describe("two additions into an empty document", () => {
  it("accepts both, in order, without dropping the second", async () => {
    const { hook, sync, show, e } = await setup();
    show([
      { callId: "c1", text: "First paragraph." },
      { callId: "c2", text: "Second paragraph." },
    ]);
    act(() => {
      hook.result.current.accept("c1");
    });
    sync();
    act(() => {
      hook.result.current.accept("c2");
    });
    sync();
    const text = markdown(e);
    expect(text.indexOf("First paragraph.")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("Second paragraph.")).toBeGreaterThan(
      text.indexOf("First paragraph."),
    );
    expect(hook.result.current.status("c1")).toBe("accepted");
    expect(hook.result.current.status("c2")).toBe("accepted");
  });

  it("does not bring an accepted call back when the turn arrives again", async () => {
    const { hook, sync, show, e } = await setup();
    show([{ callId: "c1", text: "Only once." }]);
    act(() => {
      hook.result.current.accept("c1");
    });
    sync();
    const accepted = markdown(e);
    show([{ callId: "c1", text: "Only once." }]);
    expect(hook.result.current.previews).toHaveLength(0);
    expect(hook.result.current.status("c1")).toBe("accepted");
    expect(markdown(e)).toBe(accepted);
  });
});

describe("an automatic landing", () => {
  it("leaves the focus in the chat composer", async () => {
    const { hook, sync, show, e } = await setup();
    const composer = document.createElement("textarea");
    document.body.appendChild(composer);
    composer.focus();
    expect(document.activeElement).toBe(composer);
    show([{ callId: "c1", text: "The keeper woke." }]);
    act(() => {
      hook.result.current.acceptWrittenInPlace("c1");
    });
    sync();
    expect(markdown(e)).toContain("The keeper woke.");
    expect(document.activeElement).toBe(composer);
    expect(hook.result.current.status("c1")).toBe("written");
  });

  it("stays out of the review bar and its announcement while it settles", async () => {
    const autoApplied = new Set(["c1"]);
    const { hook, sync, show, e } = await setup({
      autoApplied: { current: autoApplied },
    });
    show([{ callId: "c1", text: "The keeper woke." }]);
    expect(hook.result.current.decidable).toHaveLength(0);
    expect(hook.result.current.reviewStops).toHaveLength(0);
    act(() => {
      autoApplied.delete("c1");
      hook.result.current.acceptWrittenInPlace("c1");
    });
    sync();
    expect(markdown(e)).toContain("The keeper woke.");
    expect(hook.result.current.status("c1")).toBe("written");
  });
});

describe("a decision on a preview that already left", () => {
  it("changes nothing and keeps the status it had", async () => {
    const { hook, sync, show, e } = await setup();
    show([{ callId: "c1", text: "Once." }]);
    act(() => {
      hook.result.current.accept("c1");
    });
    sync();
    expect(hook.result.current.status("c1")).toBe("accepted");
    let acceptedAgain = true;
    act(() => {
      acceptedAgain = hook.result.current.accept("c1");
    });
    sync();
    expect(acceptedAgain).toBe(false);
    expect(hook.result.current.status("c1")).toBe("accepted");
    expect(markdown(e).match(/Once\./g)).toHaveLength(1);
  });
});
