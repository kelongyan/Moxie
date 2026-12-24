import { describe, expect, it } from "vitest";
import { splitStreamBlocks } from "./markdown-stream-blocks";

const para = (n: number) =>
  `Paragraph ${n} with enough words to make the whole reply longer than two hundred and fifty characters for chunking to kick in.`;

describe("splitStreamBlocks", () => {
  it("cuts a long multi-paragraph reply into stable chunks plus a live tail", () => {
    const text = Array.from({ length: 8 }, (_, i) => para(i)).join("\n\n");
    const parts = splitStreamBlocks(text);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.join("")).toBe(text);
  });

  it("keeps code fences, math blocks and lists whole", () => {
    const text = [
      para(0),
      "```ts",
      "const x = 1;",
      "",
      "const y = 2;",
      "```",
      "$$",
      "a = b",
      "",
      "c = d",
      "$$",
      "- item one",
      "",
      "- item two",
      "setext line",
      "===",
      "",
      ...Array.from({ length: 4 }, (_, i) => para(i + 10)),
    ].join("\n");
    const parts = splitStreamBlocks(text);
    expect(parts.join("")).toBe(text);
    for (const p of parts) {
      // No chunk opens an unclosed code fence or math block.
      expect((p.match(/```/g) ?? []).length % 2).toBe(0);
    }
    // No list items split into separate lists.
    expect(
      parts.some((p) => p.includes("item one") && !p.includes("item two")),
    ).toBe(false);
  });

  it("disables splitting when a link reference definition is present", () => {
    const text =
      Array.from({ length: 5 }, (_, i) => `${para(i)} [see][r]`).join("\n\n") +
      "\n\n[r]: https://example.com\n";
    expect(splitStreamBlocks(text)).toEqual([text]);
  });

  it("never changes an already-cut stable chunk as more tokens arrive", () => {
    const full =
      Array.from({ length: 12 }, (_, i) => para(i)).join("\n\n") + "\n";
    let prev: string[] = [];
    for (let n = 1; n <= full.length; n += 7) {
      const parts = splitStreamBlocks(full.slice(0, n));
      const stable = parts.slice(0, -1);
      expect(stable.length).toBeGreaterThanOrEqual(prev.length);
      for (let i = 0; i < prev.length; i++)
        expect(stable[i], `chunk ${i} at prefix ${n}`).toBe(prev[i]);
      expect(parts.join("")).toBe(full.slice(0, n));
      prev = stable;
    }
  });
});
