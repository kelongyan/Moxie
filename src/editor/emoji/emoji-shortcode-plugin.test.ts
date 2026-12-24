// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  closeViews,
  openView,
  type TestView,
} from "../../document-view/editor-view-kit";
import { emojiNames } from "./emoji-shortcode-plugin";

afterEach(closeViews);
beforeAll(() => emojiNames.load());

const shown = (t: TestView) =>
  [...t.view.dom.querySelectorAll(".md-emoji")].map((el) => el.textContent);

describe(":shortcode: emoji", () => {
  it("shows a known shortcode as its emoji and saves it as written", async () => {
    const source = "Ship it :rocket: :tada: :+1:";
    const t = await openView(source);
    t.select(1);
    expect(shown(t)).toEqual(["🚀", "🎉", "👍"]);
    expect(t.view.dom.querySelectorAll(".md-emoji-source")).toHaveLength(3);
    expect(t.markdown()).toBe(source);
  });

  it("detects a shortcode typed into a document with none, and ignores wide edits without shortcodes fast", async () => {
    const plain = Array.from(
      { length: 2000 },
      (_, i) => `Plain paragraph ${i} with text.`,
    ).join("\n\n");
    const t = await openView(plain);
    expect(shown(t)).toEqual([]);
    // Bulk edit with no colons: stays without emoji and returns quickly.
    const t0 = performance.now();
    t.view.dispatch(
      t.view.state.tr
        .insertText("plain text", 10, 20)
        .setMeta("addToHistory", false),
    );
    for (let i = 0; i < 50; i++)
      t.view.dispatch(t.view.state.tr.insertText("x", i * 5, i * 5 + 1));
    expect(performance.now() - t0).toBeLessThan(200);
    // Typing a shortcode still triggers emoji loading via the slice check.
    t.view.dispatch(t.view.state.tr.insertText(":smile:", 1, 1));
    await new Promise((r) => setTimeout(r, 50));
    expect(shown(t)).toContain("😄");
  });

  it("leaves unknown names, times and code alone", async () => {
    const t = await openView("At 10:30:00 :not_an_emoji: `:smile:`");
    t.select(1);
    expect(shown(t)).toEqual([]);
  });

  it("leaves a code block alone", async () => {
    const t = await openView("```\n:smile:\n```\n\nafter");
    expect(shown(t)).toEqual([]);
  });

  it("shows the source of the shortcode the caret is on", async () => {
    const t = await openView("a :smile: b :tada:");
    t.caretAtEnd();
    expect(shown(t)).toEqual(["😄"]);
    t.select(1);
    expect(shown(t)).toEqual(["😄", "🎉"]);
  });

  it("keeps an emoji drawn on a click and shows its source on a double click", async () => {
    const t = await openView("a :smile: b");
    t.select(1);
    // jsdom has no layout, which ProseMirror's own mouse handling reads.
    if (!("elementFromPoint" in document))
      Object.assign(document, { elementFromPoint: () => null });
    const emoji = () => t.view.dom.querySelector(".md-emoji")!;
    emoji().dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        detail: 1,
      }),
    );
    window.dispatchEvent(new MouseEvent("mouseup"));
    expect(shown(t)).toEqual(["😄"]);
    expect(t.caretLine()).toBe("a :smile:| b");
    emoji().dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        detail: 2,
      }),
    );
    window.dispatchEvent(new MouseEvent("mouseup"));
    expect(shown(t)).toEqual([]);
    expect(t.caretLine()).toBe("a :|smile: b");
  });

  it("draws a shortcode once it is typed and the caret moves on", async () => {
    const t = await openView("");
    t.type("hi :wave:");
    expect(shown(t)).toEqual([]);
    t.type(" there");
    expect(shown(t)).toEqual(["👋"]);
    expect(t.markdown()).toBe("hi :wave: there");
  });
});
