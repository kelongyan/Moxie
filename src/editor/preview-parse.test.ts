// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Editor } from "@milkdown/kit/core";
import { createTestEditor } from "../document-view/editor-test-harness";
import { parseChange, parseWhole, type PreviewParse } from "./preview-parse";
import { parseMarkdownSource } from "./markdown/parse-markdown-source";

let editor: Editor | null = null;
beforeAll(async () => {
  editor = await createTestEditor("", {
    enableCompletion: false,
    enableGrammarCheck: false,
  });
});
afterAll(async () => {
  await editor?.destroy();
});

const whole = (text: string) => editor!.action((ctx) => parseWhole(ctx, text))!;
const change = (was: PreviewParse, text: string) =>
  editor!.action((ctx) => parseChange(ctx, was, text));

const BLOCKS = [
  "# Title",
  "A paragraph with **bold** and $x^2$.",
  "- one\n- two\n- three",
  "| a | b |\n|---|---|\n| 1 | 2 |",
  "```js\nconst a = 1;\n\nconst b = 2;\n```",
  "$$\n\\int x\\,dx\n$$",
  "> a quote",
  "Second paragraph.",
  "<div>html</div>",
  "Last paragraph.",
];
const DOC = BLOCKS.join("\n\n") + "\n\n## Title\n";

const edit = (text: string, at: string, cut: number, put: string) => {
  const i = text.indexOf(at);
  return text.slice(0, i) + put + text.slice(i + cut);
};

describe("the preview's parse by pieces", () => {
  it("reads a whole text as the editor's own parser does", () => {
    const own = editor!.action((ctx) => parseMarkdownSource(ctx, DOC))!;
    expect(whole(DOC).doc.eq(own)).toBe(true);
  });

  it("falls back to a whole read for math delimiters whose length changes", () => {
    const text = `${DOC}\n\n\\(a+b\\) inline\n`;
    const was = whole(text);
    expect(was.units).toEqual([]);
    expect(was.definitions).toBeNull();
    const next = `${text}more`;
    expect(change(was, next)).toBeNull();
    expect(whole(next).doc!.eq(parseMarkdownSourceInTest(next))).toBe(true);
  });

  it("reads only the changed block and keeps unchanged neighbours' node references", () => {
    const was = whole(DOC);
    const next = edit(DOC, "Second paragraph.", 0, "The ");
    const got = change(was, next)!;
    expect(got).not.toBeNull();
    expect(got.doc.eq(whole(next).doc)).toBe(true);
    let changed = 0;
    got.doc.forEach((node, _, i) => {
      if (node !== was.doc.child(i)) changed++;
    });
    expect(changed).toBeLessThanOrEqual(4);
    expect(changed).toBeLessThan(10);
  });

  const EDITS: [string, string, number, string, boolean?][] = [
    ["typing in a paragraph", "A paragraph", 0, "Now ", true],
    ["typing at the very start", "# Title", 0, "x", true],
    [
      "a heading renamed, its repeat's id following",
      "Title\n\nA",
      0,
      "New ",
      true,
    ],
    ["typing at the very end", "Last paragraph.", 15, " More.", true],
    ["a fence opened that swallows what follows", "Second", 0, "```\n"],
    ["a maths block left open", "> a quote", 0, "$$\n"],
    ["an HTML comment left open", "Second", 0, "<!--\n"],
    ["a setext underline under a paragraph", "\n\nSecond", 0, "\n==="],
    ["two paragraphs joined", "\n\nLast", 2, "\n"],
    ["a list item added after the list", "- three", 7, "\n\n- four", true],
    ["a list item made of a paragraph", "Second", 0, "- "],
    ["a blank line inside a fence", "const b", 0, "\n\n"],
    ["front matter added at the top", "# Title", 0, "---\ntitle: x\n---\n"],
    ["a block deleted", "> a quote\n\n", 11, "", true],
    ["everything after the title deleted", "\n\nA paragraph", DOC.length, ""],
  ];
  for (const [what, at, cut, put, byPieces] of EDITS)
    it(`gives what a whole read gives: ${what}`, () => {
      const was = whole(DOC);
      const next = edit(DOC, at, cut, put);
      const got = change(was, next);
      if (byPieces) expect(got).not.toBeNull();
      const full = whole(next);
      if (got) {
        expect(got.doc.eq(full.doc)).toBe(true);
        expect(got.units).toEqual(full.units);
      }
      const back = got ? change(got, DOC) : null;
      if (back) expect(back.doc.eq(whole(DOC).doc)).toBe(true);
    });

  it("gives what a whole read gives through a run of random edits", () => {
    let seed = 7;
    const random = () =>
      ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const KEYS = [
      "#",
      "-",
      "*",
      "`",
      "$",
      ">",
      "|",
      "\n",
      "\n\n",
      " ",
      "a",
      "<",
    ];
    let text = DOC;
    let was = whole(text);
    for (let i = 0; i < 200; i++) {
      const at = Math.floor(random() * text.length);
      const next =
        random() < 0.3
          ? text.slice(0, at) + text.slice(at + 1)
          : text.slice(0, at) +
            KEYS[Math.floor(random() * KEYS.length)] +
            text.slice(at);
      let full: PreviewParse;
      try {
        full = whole(next);
      } catch {
        continue;
      }
      text = next;
      const got = change(was, text);
      if (got) {
        expect(got.doc.eq(full.doc)).toBe(true);
        expect(got.units).toEqual(full.units);
      }
      was = got ?? full;
    }
  });

  it("reads a long document's footnotes and links by pieces, as a whole read would", () => {
    const notes = Array.from(
      { length: 200 },
      (_, i) => `[^n${i}]: Note ${i}.\n\n[r${i}]: https://x.org/${i} "T${i}"`,
    );
    const text = `${DOC}\nSee [it][r150] and[^n7], *here*.\n\n${notes.join("\n\n")}\n`;
    let was = whole(text);
    expect(was.definitions?.parts.length).toBe(400);
    let next = text;
    for (const put of [" [more][r3]", "[^n199]", " x", "\n\nNew [r9] para."]) {
      next = edit(next, "*here*", 6, `*here*${put}`);
      const got = change(was, next);
      expect(got).not.toBeNull();
      expect(got!.doc.eq(whole(next).doc)).toBe(true);
      expect(got!.units).toEqual(whole(next).units);
      was = got!;
    }
  });

  it("gives what a whole read gives through random edits beside definitions", () => {
    let seed = 11;
    const random = () =>
      ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const KEYS = ["[", "]", ":", "^", "\n", "\n\n", " ", "a", "-", "`"];
    let text = `${DOC}\nA [x][r1] and [y][] and [^1].\n\n[r1]: /one\n\n[y]: /two\n\n[^1]: Note.\n`;
    let was = whole(text);
    for (let i = 0; i < 150; i++) {
      const at = Math.floor(random() * text.length);
      const next =
        random() < 0.3
          ? text.slice(0, at) + text.slice(at + 1)
          : text.slice(0, at) +
            KEYS[Math.floor(random() * KEYS.length)] +
            text.slice(at);
      let full: PreviewParse;
      try {
        full = whole(next);
      } catch {
        continue;
      }
      text = next;
      const got = change(was, text);
      if (got) expect(got.doc.eq(full.doc)).toBe(true);
      was = got ?? full;
    }
  });

  it("keeps a 6,000-block document's parseChange fast", () => {
    const text =
      Array.from(
        { length: 6000 },
        (_, i) => `Paragraph ${i} with **bold** text and words.`,
      ).join("\n\n") + "\n";
    const was = whole(text);
    const next = edit(text, "Paragraph 3000", 13, "Paragraph 3000 edited");
    const t0 = performance.now();
    const got = change(was, next);
    const ms = performance.now() - t0;
    expect(got).not.toBeNull();
    expect(got!.doc.eq(whole(next).doc)).toBe(true);
    expect(ms).toBeLessThan(80);
  });

  it("re-reads around a blank-gap edit by pieces instead of falling back whole", () => {
    const text =
      Array.from({ length: 500 }, (_, i) =>
        i % 25 === 0
          ? `## Section ${i / 25 + 1}`
          : `Paragraph ${i} with plain text.`,
      ).join("\n\n") + "\n";
    const was = whole(text);
    // Type into the blank line right under the first heading and at the
    // very end of the file: both used to fail the right seam check and
    // re-parse all blocks.
    const headingEnd = text.indexOf("\n\n");
    for (const [at, put] of [
      [headingEnd, "\nnew line in the gap"],
      [text.length - 1, "tail words"],
    ] as const) {
      const next = text.slice(0, at) + put + text.slice(at);
      const got = change(was, next);
      expect(got).not.toBeNull();
      expect(got!.doc.eq(whole(next).doc)).toBe(true);
      expect(got!.units).toEqual(whole(next).units);
      // Blocks past the changed neighbourhood keep their exact node
      // reference (untouched by the partial parse).
      const shift = got!.doc.childCount - was.doc.childCount;
      for (let i = 100; i < was.doc.childCount - 5; i++)
        expect(got!.doc.child(i + shift)).toBe(was.doc.child(i));
    }
  });
});

function parseMarkdownSourceInTest(text: string) {
  return editor!.action((ctx) => parseMarkdownSource(ctx, text))!;
}
