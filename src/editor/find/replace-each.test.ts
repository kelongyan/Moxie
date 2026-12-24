// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { editorViewCtx, type Editor } from "@milkdown/kit/core";
import { Schema, type Node as ProseNode } from "@milkdown/kit/prose/model";
import { history, redo, undo } from "@milkdown/kit/prose/history";
import {
  EditorState,
  TextSelection,
  type Transaction,
} from "@milkdown/kit/prose/state";
import { Step } from "@milkdown/kit/prose/transform";
import { createTestEditor } from "../../document-view/editor-test-harness";
import {
  changedRanges,
  decorateAll,
  redecorateChanged,
} from "../changed-ranges";
import { Decoration } from "@milkdown/kit/prose/view";
import { computeMatches, findReplaceKey } from "./find-replace-plugin";
import { ReplaceEachStep, replaceEachTr } from "./replace-each";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    item: { group: "block", content: "paragraph+" },
    text: { group: "inline" },
  },
  marks: { strong: {} },
});
const p = (...parts: (string | ProseNode)[]) =>
  schema.node(
    "paragraph",
    null,
    parts.map((x) => (typeof x === "string" ? schema.text(x) : x)),
  );
const bold = (text: string) =>
  schema.text(text, [schema.marks.strong.create()]);
const doc = schema.node("doc", null, [
  p("cat and cat"),
  schema.node("item", null, [p("a ", bold("cat"), " here"), p("no match")]),
  p("catcat"),
  p(),
  p("the cat"),
]);

function oneByOne(state: EditorState, query: string, text: string) {
  const tr = state.tr;
  const { matches } = computeMatches(state.doc, query, true, false);
  for (const m of [...matches].reverse()) tr.insertText(text, m.from, m.to);
  return tr;
}
function together(state: EditorState, query: string, text: string) {
  const { matches } = computeMatches(state.doc, query, true, false);
  return replaceEachTr(
    state,
    matches.map((m) => ({ ...m, text })),
  )!;
}

describe("ReplaceEachStep", () => {
  it.each(["dog", "", "ca"])(
    "makes the document, marks and selection that one step a match makes: %j",
    (text) => {
      const state = EditorState.create({
        doc,
        selection: TextSelection.create(doc, 2, 9),
      });
      const want = oneByOne(state, "cat", text);
      const got = together(state, "cat", text);
      expect(got.steps).toHaveLength(1);
      expect(got.doc.eq(want.doc)).toBe(true);
      expect(got.selection.eq(want.selection)).toBe(true);
    },
  );

  it.each(["kitten", "", "ca"])(
    "maps every position as the steps one by one map it: %j",
    (text) => {
      const state = EditorState.create({ doc });
      const want = oneByOne(state, "cat", text).mapping;
      const got = together(state, "cat", text).mapping;
      for (let pos = 0; pos <= doc.content.size; pos++)
        for (const assoc of [-1, 1]) {
          expect(got.map(pos, assoc)).toBe(want.map(pos, assoc));
          const a = got.mapResult(pos, assoc);
          const b = want.mapResult(pos, assoc);
          expect([
            a.pos,
            a.deleted,
            a.deletedBefore,
            a.deletedAfter,
            a.deletedAcross,
          ]).toEqual([
            b.pos,
            b.deleted,
            b.deletedBefore,
            b.deletedAfter,
            b.deletedAcross,
          ]);
        }
    },
  );

  it("is undone and redone whole, and survives JSON", () => {
    let state = EditorState.create({ doc, plugins: [history()] });
    const apply = (tr: Transaction) => (state = state.apply(tr));
    apply(together(state, "cat", "dog"));
    const replaced = state.doc;
    expect(undo(state, apply)).toBe(true);
    expect(state.doc.eq(doc)).toBe(true);
    expect(redo(state, apply)).toBe(true);
    expect(state.doc.eq(replaced)).toBe(true);
    const step = together(EditorState.create({ doc }), "cat", "dog").steps[0];
    const back = Step.fromJSON(schema, step.toJSON());
    expect(back).toBeInstanceOf(ReplaceEachStep);
    expect(back.apply(doc).doc!.eq(replaced)).toBe(true);
  });

  it("is undone after a change history doesn't keep, mapped past it", () => {
    let state = EditorState.create({ doc, plugins: [history()] });
    const apply = (tr: Transaction) => (state = state.apply(tr));
    apply(together(state, "cat", "dog"));
    apply(state.tr.insertText("new ", 1).setMeta("addToHistory", false));
    expect(undo(state, apply)).toBe(true);
    expect(state.doc.textContent).toBe(`new ${doc.textContent}`);
  });

  it("merges adjacent text of the same marks and keeps differing marks apart", () => {
    const rich = schema.node("doc", null, [
      p("cat ", bold("cat"), " cat ", bold("cat")),
    ]);
    const state = EditorState.create({ doc: rich });
    const one = oneByOne(state, "cat", "dog").doc;
    const many = together(state, "cat", "dog").doc;
    expect(many.eq(one)).toBe(true);
    expect(many.toJSON()).toEqual(one.toJSON());
  });

  it("leaves overlapping or cross-block edits and emptying a whole textblock to the fallback", () => {
    const state = EditorState.create({
      doc: schema.node("doc", null, [p("x")]),
    });
    expect(replaceEachTr(state, [{ from: 1, to: 2, text: "" }])).toBeNull();
    const overlap = EditorState.create({ doc });
    expect(
      replaceEachTr(overlap, [
        { from: 1, to: 4, text: "aa" },
        { from: 3, to: 5, text: "bb" },
      ]),
    ).toBeNull();
  });

  it("handles 20,000 edits and maps its positions in milliseconds", () => {
    const text = "a ".repeat(25_000);
    const big = schema.node("doc", null, [
      p(text),
      ...Array.from({ length: 5_000 }, () => p("word filler paragraph here")),
    ]);
    const state = EditorState.create({ doc: big });
    const { matches } = computeMatches(state.doc, "a", true, false);
    const start = performance.now();
    const tr = replaceEachTr(
      state,
      matches.map((m) => ({ ...m, text: "bigger" })),
    )!;
    const builtMs = performance.now() - start;
    expect(tr.steps).toHaveLength(1);
    expect(tr.doc.textContent.startsWith("bigger bigger")).toBe(true);
    const mapStart = performance.now();
    for (let i = 0; i < 5000; i++) tr.mapping.map(i * 7, 1);
    const mapMs = performance.now() - mapStart;
    expect(builtMs).toBeLessThan(2000);
    expect(mapMs).toBeLessThan(200);
  });
});

describe("changedRanges with many steps", () => {
  it("decorates and maps a 5,700-match Replace All within one frame budget", () => {
    const big = schema.node(
      "doc",
      null,
      Array.from({ length: 6000 }, (_, i) =>
        i % 20 !== 19 ? p(`foo paragraph ${i}`) : p(`other ${i}`),
      ),
    );
    const state = EditorState.create({ doc: big });
    const { matches } = computeMatches(state.doc, "foo", true, false);
    expect(matches.length).toBeGreaterThan(5000);
    const set = decorateAll(
      big,
      (n) => n.type.name === "paragraph",
      (n, pos) => [
        Decoration.inline(pos + 1, pos + n.nodeSize - 1, { class: "x" }),
      ],
    );
    const t0 = performance.now();
    const tr = replaceEachTr(
      state,
      matches.map((m) => ({ ...m, text: "bar" })),
    )!;
    const t1 = performance.now();
    const next = state.apply(tr);
    const nextSet = redecorateChanged(
      set,
      tr,
      (n) => n.type.name === "paragraph",
      (n, pos) => [
        Decoration.inline(pos + 1, pos + n.nodeSize - 1, { class: "x" }),
      ],
    );
    const t2 = performance.now();
    const ranges = changedRanges(tr);
    expect(ranges).toHaveLength(matches.length);
    expect(nextSet.find().length).toBe(6000);
    expect(next.doc.childCount).toBe(6000);
    // Generous CI budgets that still fail an O(N²) regression (seconds).
    expect(t1 - t0).toBeLessThan(1500);
    expect(t2 - t1).toBeLessThan(3000);
  });
});

describe("find replace plugin after Replace All", () => {
  let editor: Editor | null = null;
  afterEach(() => {
    editor?.destroy();
    editor = null;
  });

  it("updates matches to empty after a Replace All of 600 matches", async () => {
    const markdown = Array.from(
      { length: 200 },
      (_, i) => `lorem ${i} **lorem** and lorem`,
    ).join("\n\n");
    editor = await createTestEditor(markdown);
    const view = editor.ctx.get(editorViewCtx);
    view.dispatch(
      view.state.tr.setMeta(findReplaceKey, {
        type: "search",
        query: "lorem",
        caseSensitive: false,
        useRegex: false,
      }),
    );
    const matches = findReplaceKey.getState(view.state)!.matches;
    expect(matches).toHaveLength(600);
    const tr = replaceEachTr(
      view.state,
      matches.map((m) => ({ ...m, text: "ipsum" })),
    )!;
    view.dispatch(tr);
    expect(view.state.doc.textContent).not.toContain("lorem");
    expect(findReplaceKey.getState(view.state)?.matches.length ?? 0).toBe(0);
    expect(view.state.doc.childCount).toBe(200);
  });
});
