import { expect, it } from "vitest";
import { writesInPlace } from "./writes-in-place";

it("lets the first writing into an empty document land as it is written", () => {
  expect(writesInPlace(true, { action: "append" })).toBe(true);
  expect(writesInPlace(true, { action: "insert_at_cursor" })).toBe(true);
  expect(writesInPlace(true, { action: "insert_after" })).toBe(true);
});

it("keeps Accept for changes to text the writer already has", () => {
  expect(writesInPlace(false, { action: "append" })).toBe(false);
  expect(writesInPlace(false, { action: "replace" })).toBe(false);
  expect(writesInPlace(true, { action: "replace" })).toBe(false);
  expect(writesInPlace(true, { action: "delete" })).toBe(false);
});

it("leaves a picture to its own Accept, which saves it", () => {
  expect(
    writesInPlace(true, {
      action: "append",
      image: { id: "i1", alt: "", width: 1, height: 1 },
    }),
  ).toBe(false);
});

it("leaves text with a picture placeholder to its own Accept", () => {
  expect(
    writesInPlace(true, {
      action: "append",
      text: "A harbour at dawn.\n\n![alt](moxie-picture:16:9 a harbour)",
    }),
  ).toBe(false);
  expect(
    writesInPlace(true, {
      action: "append",
      text: "A harbour at dawn.\n\n![alt](moxie-generated:k1)",
    }),
  ).toBe(false);
  expect(writesInPlace(true, { action: "append", text: "A harbour." })).toBe(
    true,
  );
});
