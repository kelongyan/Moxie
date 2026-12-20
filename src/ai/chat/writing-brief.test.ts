import { expect, it } from "vitest";
import {
  EMPTY_BRIEF,
  briefBlock,
  briefIsSet,
  withBrief,
} from "./writing-brief";

it("builds the brief block only from what is set", () => {
  expect(briefBlock(EMPTY_BRIEF)).toBe("");
  expect(briefIsSet(EMPTY_BRIEF)).toBe(false);
  const brief = {
    ...EMPTY_BRIEF,
    audience: "new readers",
    length: "600 words",
    tone: "warm",
    format: "blog post",
    outlineFirst: true,
  };
  expect(briefIsSet(brief)).toBe(true);
  const block = briefBlock(brief);
  expect(block).toContain("Audience: new readers");
  expect(block).toContain("Length: 600 words");
  expect(block).toContain("Tone: warm");
  expect(block).toContain("Format: blog post");
  expect(block).toContain("first propose only a short outline");
  expect(withBrief("Write about tides.", brief)).toBe(
    `${block}\n\nWrite about tides.`,
  );
  expect(withBrief("Hi", EMPTY_BRIEF)).toBe("Hi");
});

it("an outline-only brief is set even with every field empty", () => {
  expect(briefIsSet({ ...EMPTY_BRIEF, outlineFirst: true })).toBe(true);
});
