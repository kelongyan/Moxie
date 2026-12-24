// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Editor } from "@milkdown/kit/core";
import { createTestEditor } from "../../document-view/editor-test-harness";
import { readBlocks } from "./source-parts";
import {
  isPlainLine,
  plainWrittenText,
  plainHeading,
  plainSideShape,
} from "./plain-seam";
import { blockMarkdown } from "./block-markdown";
import { withEscapesAsWritten } from "./escapes-as-written";

let editor: Editor | null = null;
beforeAll(async () => {
  editor = await createTestEditor("", {
    enableCompletion: false,
    enableGrammarCheck: false,
  });
}, 30_000);
afterAll(async () => {
  await editor?.destroy();
});

describe("plain-seam fast path", () => {
  it("rejects every line carrying Markdown syntax or surrounding spaces", () => {
    for (const bad of [
      "",
      " leading",
      "trailing ",
      "tab\tinside",
      "\tleading",
      "# hash",
      "- list",
      "* star",
      "> quote",
      "[ref]: url",
      "```",
      "a_b",
      "a*b",
      "a\\b",
      "&nbsp;",
      "<b>",
      "a=b",
      "---",
      "1. item",
      "a|b",
      "~~x",
      "![alt](x)",
    ])
      expect(isPlainLine(bad), bad).toBe(false);
  });

  it("reads back exactly what plainSideShape promises across random seams", () => {
    editor!.action((ctx) => {
      let seed = 12345;
      const rand = () =>
        ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
      const WORDS = [
        "城市",
        "更新",
        "第",
        "段",
        "正文",
        "bar",
        "foo",
        "123",
        " ",
        "，",
        "。",
        "！",
        "？",
        "：",
        "、",
        "（",
        "）",
        "「",
        "」",
        "é",
        "ß",
        "Ä",
        "…",
        "—",
      ];
      const randomPlain = () => {
        let s = "";
        const n = 2 + Math.floor(rand() * 12);
        for (let i = 0; i < n; i++)
          s += WORDS[Math.floor(rand() * WORDS.length)];
        s = s.trim();
        return s || "字";
      };
      // Also include edge cases around boundaries.
      const sides = ["开头", "尾巴", "  保留", "a  b", "第 100 段", "  "];
      for (let iter = 0; iter < 10_000; iter++) {
        const pickLeft =
          rand() < 0.6 ? randomPlain() : `## ${randomPlain()}`.trim();
        const pickRight =
          rand() < 0.6 ? randomPlain() : `## ${randomPlain()}`.trim();
        const leftText =
          rand() < 0.08 ? sides[Math.floor(rand() * sides.length)] : pickLeft;
        const rightText =
          rand() < 0.08 ? sides[Math.floor(rand() * sides.length)] : pickRight;
        // Non-plain headings use hashes; keep them in for shape null checks.
        const leftRead = readBlocks(ctx, leftText);
        const rightRead = readBlocks(ctx, rightText);
        if (leftRead.length !== 1 || rightRead.length !== 1) continue;
        const ls = plainSideShape(leftText, leftRead[0]!);
        const rs = plainSideShape(rightText, rightRead[0]!);
        if (!ls || !rs) continue;
        expect(
          ls.kind === "heading" ? plainHeading(leftText)?.text : leftText,
        ).toBe(ls.text);
        // And prove the join across a blank line produces those exact two blocks.
        const joined = readBlocks(ctx, `${leftText}\n\n${rightText}`);
        expect(joined.length, `${leftText} + ${rightText}`).toBe(2);
        expect(joined[0]!.textContent, "left text").toBe(ls.text);
        expect(joined[0]!.type.name, "left type").toBe(ls.kind);
        expect(joined[1]!.textContent, "right text").toBe(rs.text);
        expect(joined[1]!.type.name, "right type").toBe(rs.kind);
      }
    });
  }, 60_000);

  it("matches the real serializer and escape-preserving writer for plain blocks", () => {
    editor!.action((ctx) => {
      const samples = [
        "普通段落 123",
        "城市更新 第 10 段正文",
        "段落 with words and 123",
        "中文，标点。感叹！",
        "trimmed",
        "foo bar 123 城市",
      ];
      const originals = [
        ...samples,
        "原文 \\[b\\] 城市",
        "原文 &nbsp; 城市",
        "原文 #tag 城市",
      ];
      for (const text of samples) {
        const read = readBlocks(ctx, text);
        expect(read.length).toBe(1);
        expect(plainWrittenText(read[0]!)).toBe(text);
        expect(blockMarkdown(ctx, read[0]!).trim()).toBe(
          plainWrittenText(read[0]!),
        );
      }
      for (const level of [1, 2, 3, 4, 5, 6]) {
        for (const text of samples) {
          const src = `${"#".repeat(level)} ${text}`;
          const read = readBlocks(ctx, src);
          expect(read.length).toBe(1);
          expect(plainWrittenText(read[0]!)).toBe(src);
          expect(blockMarkdown(ctx, read[0]!).trim()).toBe(src);
        }
      }
      // With no "\\" or "&" in the original, withEscapesAsWritten is identity
      // when written is plain too (no brackets/backslashes added for plain text).
      for (const original of originals)
        for (const text of samples)
          if (!original.includes("\\") && !original.includes("&"))
            expect(withEscapesAsWritten(original, text)).toBe(text);
    });
  });
});
