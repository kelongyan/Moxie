import { describe, expect, it } from "vitest";
import { matchRanges, splitAtRanges } from "./match-highlight";

describe("matchRanges", () => {
  it("finds a plain hit and its offsets", () => {
    expect(matchRanges("Read me.md", "read")).toEqual([[0, 4]]);
    expect(matchRanges("notes-2026.md", "2026")).toEqual([[6, 10]]);
  });

  it("is case-insensitive and finds several runs", () => {
    expect(matchRanges("ReadMe.md", "readme")).toEqual([[0, 6]]);
    expect(matchRanges("a-bc-Bd", "b")).toEqual([
      [2, 3],
      [5, 6],
    ]);
  });

  it("folds accents onto their original letters", () => {
    expect(matchRanges("Café notes", "cafe")).toEqual([[0, 4]]);
    expect(matchRanges("Café notes", "cafÉ")).toEqual([[0, 4]]);
  });

  it("highlights nothing for a pinyin-only match", () => {
    // 笔记 matches "biji" only through the pinyin keys, not the name.
    expect(matchRanges("笔记.md", "biji")).toEqual([]);
  });

  it("matches CJK characters directly", () => {
    expect(matchRanges("我的笔记.md", "笔记")).toEqual([[2, 4]]);
  });

  it("an empty query matches nothing", () => {
    expect(matchRanges("anything", "  ")).toEqual([]);
  });

  it("overlapping runs merge", () => {
    expect(matchRanges("aaab", "aa")).toEqual([[0, 2]]);
  });
});

describe("splitAtRanges", () => {
  it("splits into plain and hit parts", () => {
    expect(splitAtRanges("Read me.md", [[0, 4]])).toEqual([
      { text: "Read", hit: true },
      { text: " me.md", hit: false },
    ]);
  });

  it("joins nothing when the whole name hits", () => {
    expect(splitAtRanges("todo", [[0, 4]])).toEqual([
      { text: "todo", hit: true },
    ]);
  });
});
