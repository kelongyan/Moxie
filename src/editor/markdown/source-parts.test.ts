// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import type { Editor } from "@milkdown/kit/core";
import { createTestEditor } from "../../document-view/editor-test-harness";
import { readBatched, readBlocks } from "./source-parts";

const editors: Editor[] = [];
afterEach(async () => {
  await Promise.all(editors.splice(0).map((e) => e.destroy()));
});

describe("readBatched", () => {
  it("returns exactly what readBlocks returns for each text, including tricky and non-prose pieces", async () => {
    const editor = await createTestEditor("");
    editors.push(editor);
    const pieces = Array.from({ length: 60 }, (_, i) =>
      i % 15 === 0
        ? `\`\`\`js\nconst openFence${i} = true;\n\`\`\``
        : i % 11 === 0
          ? `<!--moxie-batch-sep-->`
          : i % 7 === 0
            ? `- item ${i}\n- item ${i + 1}`
            : `Paragraph ${i} with foo and bar, plain text.`,
    );
    editor.action((ctx) => {
      const batched = readBatched(ctx, pieces);
      expect(batched).toHaveLength(pieces.length);
      pieces.forEach((p, i) => {
        const single = readBlocks(ctx, p);
        expect(batched[i].length).toBe(single.length);
        expect(batched[i].every((n, k) => n.eq(single[k]))).toBe(true);
      });
    });
  });
});
