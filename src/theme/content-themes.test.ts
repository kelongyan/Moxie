import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrast } from "./theme-chrome";
import { BUILTIN_CONTENT_THEMES } from "./builtin-themes";

const css = readFileSync(
  new URL("./content-themes.css", import.meta.url),
  "utf8",
);
const blocks = [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
  .filter((match) => match[2].includes("--doc-bg:"))
  .map((match) => ({
    selector: match[1].trim().split("\n").slice(-1)[0],
    values: Object.fromEntries(
      [...match[2].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [
        m[1],
        m[2],
      ]),
    ),
  }));
const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];

describe("built-in theme display contract", () => {
  it("ships Default and Primer in the picker", () => {
    expect(BUILTIN_CONTENT_THEMES.map((theme) => theme.id)).toEqual([
      "default",
      "primer",
    ]);
  });

  it("Primer's system dark matches explicit dark and keeps text legible", () => {
    const variants = blocks.filter((b) => b.selector.includes('"primer"'));
    expect(variants).toHaveLength(3);
    expect(variants[1].values).toEqual(variants[2].values);

    for (const [index, variant] of variants.entries()) {
      for (const fg of [
        "--doc-text",
        "--doc-muted",
        "--doc-accent",
        "--doc-token-string",
        "--doc-token-number",
        "--doc-token-keyword",
        "--doc-token-function",
        "--doc-token-tag",
      ]) {
        for (const bg of ["--doc-bg", "--doc-code-bg"]) {
          expect(
            contrast(rgb(variant.values[fg]), rgb(variant.values[bg])),
            `variant ${index} ${fg} on ${bg}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      // Task checkboxes and primary buttons draw white ink on the fill.
      expect(
        contrast(rgb(variant.values["--primer-task-fill"]), rgb("#ffffff")),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(rgb(variant.values["--ui-accent-fill"]), rgb("#ffffff")),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
