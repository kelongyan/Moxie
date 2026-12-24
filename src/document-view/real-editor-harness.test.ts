// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { editorViewCtx, type Editor } from "@milkdown/kit/core";
import {
  createRealConfiguredEditor,
  createTestEditor,
} from "./editor-test-harness";

vi.mock("mermaid", () => ({
  default: { initialize() {}, render: () => new Promise(() => {}) },
}));

const editors: Editor[] = [];
afterEach(async () => {
  await Promise.all(editors.splice(0).map((e) => e.destroy()));
});

describe("createRealConfiguredEditor", () => {
  it("mounts the window's lazy-block node views, unlike the bare test editor", async () => {
    const markdown = Array.from(
      { length: 2500 },
      (_, i) =>
        `Paragraph ${i} of a long document, with **bold** words and enough prose to cross the lazy threshold.`,
    ).join("\n\n");
    const configured = await createRealConfiguredEditor(markdown);
    editors.push(configured);
    const bare = await createTestEditor(markdown);
    editors.push(bare);

    const configuredDom = configured.ctx.get(editorViewCtx).dom;
    const bareDom = bare.ctx.get(editorViewCtx).dom;
    expect(
      configuredDom.querySelectorAll(".lazy-block").length,
    ).toBeGreaterThan(1000);
    expect(bareDom.querySelectorAll(".lazy-block").length).toBe(0);
  });
});
