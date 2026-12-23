// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { closeViews, openView } from "../../document-view/editor-view-kit";

afterEach(closeViews);

describe("heading markers", () => {
  it("stay hidden when the caret enters or edits the heading", async () => {
    const t = await openView("# 二、民生保障类\n\n正文");

    t.caretAt("民生", 1);
    expect(t.view.dom.querySelector(".heading-marker")).toBeNull();

    t.caretAt("二、", 0);
    t.type("新");
    expect(t.view.dom.querySelector(".heading-marker")).toBeNull();
    expect(t.markdown()).toBe("# 新二、民生保障类\n\n正文");
  });

  it("Backspace at the start still turns the heading into body text", async () => {
    const t = await openView("# Title\n\nBody");

    t.caretAt("Title", 0);
    expect(t.press("Backspace")).toBe(true);
    expect(t.markdown()).toBe("Title\n\nBody");
  });

  it("Left from the start still leaves the heading", async () => {
    const t = await openView("Before\n\n# Title\n\nAfter");

    t.caretAt("Title", 0);
    expect(t.press("ArrowLeft")).toBe(true);
    expect(t.caretLine()).toBe("Before|");
  });
});
