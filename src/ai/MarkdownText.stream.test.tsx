// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MarkdownText } from "./MarkdownText";
import { renderMarkdownHtml } from "../editor/markdown/render-html";

afterEach(cleanup);

const para = (n: number) =>
  `Paragraph ${n} with **bold text** and a [link](https://example.com/${n}) plus enough words to pass the split threshold easily.`;

describe("MarkdownText streaming block reuse", () => {
  it("keeps settled paragraph DOM nodes identical as more tokens stream in", () => {
    const full = Array.from({ length: 10 }, (_, i) => para(i)).join("\n\n");
    const { container, rerender } = render(
      <MarkdownText text={full.slice(0, 500)} live />,
    );
    const firstHtml = container.innerHTML;
    // Advance past the first settled block.
    rerender(<MarkdownText text={full.slice(0, 650)} live />);
    const settledFirstPara = container.querySelector("p")!;
    expect(settledFirstPara).toBeTruthy();
    for (let n = 660; n <= full.length; n += 40) {
      rerender(<MarkdownText text={full.slice(0, n)} live />);
      expect(container.querySelector("p")).toBe(settledFirstPara);
    }
    rerender(<MarkdownText text={full} live />);
    // Final DOM matches a full static render of the same text.
    const staticHost = document.createElement("div");
    staticHost.innerHTML = renderMarkdownHtml(full);
    expect(container.querySelectorAll("p").length).toBe(
      staticHost.querySelectorAll("p").length,
    );
    expect(container.textContent).toBe(staticHost.textContent);
    expect(firstHtml.length).toBeGreaterThan(0);
  });
});
