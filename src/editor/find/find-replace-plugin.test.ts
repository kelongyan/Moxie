// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { editorViewCtx, type Editor } from "@milkdown/kit/core";
import { Schema } from "@milkdown/kit/prose/model";
import { EditorState, TextSelection } from "@milkdown/kit/prose/state";
import { createTestEditor } from "../../document-view/editor-test-harness";
import { computeMatches, findReplaceKey } from "./find-replace-plugin";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "inline*" },
    md_span: { content: "inline*", inline: true, group: "inline" },
    text: { group: "inline" },
  },
});
const span = (text: string) => schema.node("md_span", null, schema.text(text));
const doc = schema.node(
  "doc",
  null,
  schema.node("paragraph", null, [
    schema.text("before"),
    span("bold"),
    schema.text("after"),
  ]),
);

describe("search across inline enclosure boundaries", () => {
  it.each(["before", "bold", "after"])(
    "replaces %s without consuming neighboring node tokens",
    (query) => {
      const { matches } = computeMatches(doc, query, false, false);
      expect(matches).toHaveLength(1);
      const match = matches[0];
      expect(match.to - match.from).toBe(query.length);
      const state = EditorState.create({ doc });
      const changed = state.apply(
        state.tr.insertText("NEW", match.from, match.to),
      ).doc;
      expect(changed.firstChild?.childCount).toBe(3);
      expect(changed.firstChild?.child(1).type.name).toBe("md_span");
      expect(changed.textContent).toBe(doc.textContent.replace(query, "NEW"));
    },
  );
  it("rejects invalid regex and terminates on zero-width matches", () => {
    expect(computeMatches(doc, "[", false, true).error).toBe(true);
    const result = computeMatches(doc, "(?=o)", false, true);
    expect(result.matches.length).toBe(2);
    expect(result.matches.every((match) => match.from === match.to)).toBe(true);
  });
});

const editors: Editor[] = [];
afterEach(async () => {
  await Promise.all(editors.splice(0).map((e) => e.destroy()));
});

const snapshot = (view: import("@milkdown/kit/prose/view").EditorView) => {
  const s = findReplaceKey.getState(view.state)!;
  return {
    matches: s.matches.map((m) => [m.from, m.to, m.text]),
    activeIndex: s.activeIndex,
    error: s.error,
    decos: s.decorations.find().map((d) => [d.from, d.to]),
  };
};

const expectMatchesFresh = (
  view: import("@milkdown/kit/prose/view").EditorView,
) => {
  const s = findReplaceKey.getState(view.state)!;
  const fresh = computeMatches(
    view.state.doc,
    s.query,
    s.caseSensitive,
    s.useRegex,
  );
  expect(s.error).toBe(fresh.error);
  expect(s.matches.map((m) => [m.from, m.to, m.text])).toEqual(
    fresh.matches.map((m) => [m.from, m.to, m.text]),
  );
  expect(s.decorations.find().length).toBe(
    fresh.matches.filter((m) => m.to > m.from).length,
  );
};

describe("following edits in the find plugin", () => {
  it("matches a fresh whole-document search after random edits, on a 6,000-block document", async () => {
    const markdown = Array.from({ length: 6000 }, (_, i) =>
      i % 20 === 0
        ? `## Section ${i}`
        : i % 3 === 0
          ? `Para ${i} has Foo and foo together.`
          : `Paragraph ${i} with text.`,
    ).join("\n\n");
    const editor = await createTestEditor(markdown, {
      enableCompletion: false,
      enableGrammarCheck: false,
    });
    editors.push(editor);
    const view = editor.ctx.get(editorViewCtx);
    const search = (query: string, caseSensitive = false, useRegex = false) =>
      view.dispatch(
        view.state.tr.setMeta(findReplaceKey, {
          type: "search",
          query,
          caseSensitive,
          useRegex,
        }),
      );

    search("foo");
    expect(findReplaceKey.getState(view.state)!.matches.length).toBe(3800);
    let seed = 99;
    const rand = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    const inserts = ["foo", "Foo", "xfoo", " ", "\n\n", "bar"];
    for (let round = 0; round < 40; round++) {
      const size = view.state.doc.content.size;
      const pos = 1 + rand(size - 2);
      const del = rand(4);
      const put = inserts[rand(inserts.length)];
      view.dispatch(
        view.state.tr
          .setSelection(TextSelection.near(view.state.doc.resolve(pos)))
          .insertText(put, pos, Math.min(size - 1, pos + del)),
      );
      expectMatchesFresh(view);
    }

    // Zero-width regex and case-sensitive following edits too.
    search("(?=o)", false, true);
    for (let round = 0; round < 10; round++) {
      const pos = 10 + round * 37;
      view.dispatch(view.state.tr.insertText("oo", pos));
      expectMatchesFresh(view);
    }
    search("Foo", true, false);
    view.dispatch(view.state.tr.insertText("Foo", 5));
    expectMatchesFresh(view);
    expect(snapshot(view).error).toBe(false);
  }, 60_000);

  it("re-searches only nearby textblocks on a single keystroke in a long document", async () => {
    const markdown = Array.from(
      { length: 6000 },
      (_, i) => `Paragraph ${i} has foo inside.`,
    ).join("\n\n");
    const editor = await createTestEditor(markdown, {
      enableCompletion: false,
      enableGrammarCheck: false,
    });
    editors.push(editor);
    const view = editor.ctx.get(editorViewCtx);
    view.dispatch(
      view.state.tr.setMeta(findReplaceKey, {
        type: "search",
        query: "foo",
        caseSensitive: false,
        useRegex: false,
      }),
    );
    // Measure a burst of 20 edits after warmup.
    view.dispatch(view.state.tr.insertText("a", 3));
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) {
      view.dispatch(view.state.tr.insertText("b", 3 + i));
    }
    const ms = performance.now() - t0;
    expectMatchesFresh(view);
    // Whole-document re-search per key on 6,000 blocks costs >300 ms in jsdom;
    // local textblock re-search keeps the whole burst inside ~100 ms.
    expect(ms).toBeLessThan(250);
  }, 60_000);
});
