// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { TextSelection } from "@milkdown/kit/prose/state";
import {
  closeViews,
  openView,
  type TestView,
} from "../document-view/editor-view-kit";

// A drag selection begun on bold text selected nothing: the caret arriving
// drew the span's `**` under the pointer, and the web view started the drag
// over. While the mouse button is held, they wait.

afterEach(closeViews);

const marks = (t: TestView) =>
  [...t.view.dom.querySelectorAll(".enclosure-delimiter, .heading-marker")].map(
    (el) => el.textContent,
  );

/** The selection a plain mouse click makes: collapsed, marked as coming
 *  from the pointer. */
function clickAt(t: TestView, pos: number) {
  t.view.dispatch(
    t.view.state.tr
      .setSelection(TextSelection.create(t.view.state.doc, pos))
      .setMeta("pointer", true),
  );
}

/** The button pressed on the text, as a drag selection begins. */
function press(t: TestView) {
  // jsdom has no layout, which ProseMirror's own mouse handling reads.
  if (!("elementFromPoint" in document))
    Object.assign(document, { elementFromPoint: () => null });
  t.view.dom
    .querySelector("p")!
    .dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
}

const release = (event: Event = new MouseEvent("mouseup")) =>
  window.dispatchEvent(event);

it("a span's ** stays hidden while and after a drag selection", async () => {
  const t = await openView("# Title\n\nSome **bold** words.");
  const from = t.caretAt("Title", 2);
  const to = t.caretAt("bold", 2);
  t.caretAtEnd();
  press(t);
  // Where a drag takes the selection: from the bold word up into the heading.
  t.view.dispatch(
    t.view.state.tr
      .setSelection(TextSelection.create(t.view.state.doc, to, from))
      .setMeta("pointer", true),
  );
  expect(marks(t)).toEqual([]);
  release();
  expect(marks(t)).toEqual([]);
});

it("a drag across bold, code and a link reveals nothing when released", async () => {
  const t = await openView(
    "One **bold** word.\n\nRun `code` here.\n\nA [link](https://a.com) end.",
  );
  const boldStart = t.caretAt("bold", 0);
  const linkEnd = t.caretAt("link", 4);
  const codeMid = t.caretAt("code", 1);
  t.caretAtEnd();
  press(t);
  t.view.dispatch(
    t.view.state.tr
      .setSelection(
        TextSelection.create(t.view.state.doc, codeMid, codeMid + 2),
      )
      .setMeta("pointer", true),
  );
  t.view.dispatch(
    t.view.state.tr
      .setSelection(TextSelection.create(t.view.state.doc, boldStart, linkEnd))
      .setMeta("pointer", true),
  );
  release();
  expect(marks(t)).toEqual([]);
  expect(t.view.dom.querySelector(".link-source")).toBeNull();
  expect(t.view.dom.querySelectorAll(".wikilink-source-hidden").length).toBe(0);
  // An edit after a mouse selection still reveals the source for editing.
  t.type("X");
  expect(marks(t).length).toBeGreaterThan(0);
  expect(t.markdown()).toContain("X");
});

it("keyboard or programmatic selection and a link's double click still reveal source", async () => {
  const t = await openView("Some **bold** and [link](https://a.com) here.");
  const boldMid = t.caretAt("bold", 2);
  const boldStart = t.caretAt("bold", 0);
  const linkMid = t.caretAt("link", 1);
  const linkFrom = t.caretAt("link", 0);
  t.caretAtEnd();
  clickAt(t, boldMid);
  expect(marks(t)).toEqual([]);
  t.view.dispatch(
    t.view.state.tr.setSelection(
      TextSelection.create(t.view.state.doc, boldStart, boldStart + 2),
    ),
  );
  expect(marks(t)).toEqual(["**", "**"]);
  clickAt(t, linkMid);
  expect(t.view.dom.querySelector(".link-source")).toBeNull();
  t.view.dom.dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, detail: 2 }),
  );
  release();
  t.view.dispatch(
    t.view.state.tr
      .setSelection(
        TextSelection.create(t.view.state.doc, linkFrom, linkFrom + 4),
      )
      .setMeta("pointer", true),
  );
  expect(t.view.dom.querySelector(".link-source")).not.toBeNull();
});

it("a drag begun on plain text keeps bold hidden after release", async () => {
  const t = await openView("Plain start, **bold words**, and `code` end.");
  const plainStart = t.caretAt("Plain", 0);
  const codeEnd = t.caretAt("code", 4);
  t.caretAtEnd();
  press(t);
  t.view.dispatch(
    t.view.state.tr
      .setSelection(TextSelection.create(t.view.state.doc, plainStart, codeEnd))
      .setMeta("pointer", true),
  );
  expect(marks(t)).toEqual([]);
  release();
  expect(marks(t)).toEqual([]);
});

it("a double click's pointer selection still shows the link's source", async () => {
  const t = await openView("A [link](https://a.com) here.");
  const linkStart = t.caretAt("link", 0);
  t.caretAtEnd();
  t.view.dom.dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, detail: 1 }),
  );
  release();
  t.view.dom.dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, detail: 2 }),
  );
  // ProseMirror reads the browser's double-click word selection back after
  // the button has already gone up.
  release();
  t.view.dispatch(
    t.view.state.tr
      .setSelection(
        TextSelection.create(t.view.state.doc, linkStart, linkStart + 4),
      )
      .setMeta("pointer", true),
  );
  expect(t.view.dom.querySelector(".link-source")).not.toBeNull();
  // The next single press goes back to quiet mouse behaviour.
  press(t);
  t.view.dispatch(
    t.view.state.tr
      .setSelection(
        TextSelection.create(t.view.state.doc, linkStart, linkStart + 2),
      )
      .setMeta("pointer", true),
  );
  release();
  expect(t.view.dom.querySelector(".link-source")).toBeNull();
});

it("the marks follow the caret at once again after the button is let go", async () => {
  const t = await openView("Some **bold** words.");
  t.caretAt("bold", 2);
  expect(marks(t)).toEqual(["**", "**"]);
  press(t);
  release();
  t.caretAtEnd();
  expect(marks(t)).toEqual([]);
});

it("a move with the button up lets go of a press whose mouseup was never seen", async () => {
  const t = await openView("Some **bold** words.");
  t.caretAtEnd();
  press(t);
  t.caretAt("bold", 2);
  // Still held while it moves: a drag.
  release(new MouseEvent("mousemove", { buttons: 1 }));
  expect(marks(t)).toEqual([]);
  release(new MouseEvent("mousemove", { buttons: 0 }));
  expect(marks(t)).toEqual(["**", "**"]);
});

it("a key typed lets go of such a press, but not Shift held through a drag", async () => {
  const t = await openView("Some **bold** words.");
  t.caretAtEnd();
  press(t);
  t.caretAt("bold", 2);
  release(new KeyboardEvent("keydown", { key: "Shift" }));
  expect(marks(t)).toEqual([]);
  release(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
  expect(marks(t)).toEqual(["**", "**"]);
});

it("another button let go mid-drag keeps the hold, the left one still down", async () => {
  const t = await openView("Some **bold** words.");
  t.caretAtEnd();
  press(t);
  t.caretAt("bold", 2);
  release(new MouseEvent("mouseup", { button: 2, buttons: 1 }));
  expect(marks(t)).toEqual([]);
  release();
  expect(marks(t)).toEqual(["**", "**"]);
});

it("a wikilink's brackets wait too while the button is held", async () => {
  const t = await openView("See [[Note]] here.");
  const hidden = () =>
    t.view.dom.querySelectorAll(".wikilink-source-hidden").length;
  t.caretAtEnd();
  expect(hidden()).toBe(2);
  press(t);
  t.caretAt("Note", 2);
  expect(hidden()).toBe(2);
  release();
  expect(hidden()).toBe(0);
});

it("puts the caret again where it is once a link's source shows around it", async () => {
  const t = await openView("A [link](u) here.");
  t.view.focus();
  Object.defineProperty(t.view, "hasFocus", { value: () => true });
  t.caretAtEnd();
  const placed: Range[] = [];
  const selection = document.getSelection()!;
  const add = selection.addRange.bind(selection);
  selection.addRange = (range: Range) => {
    placed.push(range);
    add(range);
  };
  try {
    // A click into the link: its "[" appears before the caret.
    (
      t.view as unknown as { input: { lastSelectionOrigin: string } }
    ).input.lastSelectionOrigin = "pointer";
    t.caretAt("link", 2);
    expect(placed.length).toBeGreaterThan(0);
    // Set again where the browser had it, the same node and offset.
    const shown = document.getSelection()!;
    expect(placed.at(-1)!.startContainer).toBe(shown.anchorNode);
    expect(placed.at(-1)!.startOffset).toBe(shown.anchorOffset);
  } finally {
    selection.addRange = add;
  }
});

it("a plain click on inline code keeps its backticks hidden until an edit", async () => {
  const t = await openView("Some `code` words.");
  const at = t.caretAt("code", 2);
  t.caretAtEnd();
  expect(marks(t)).toEqual([]);
  clickAt(t, at);
  expect(marks(t)).toEqual([]);
  // Typing, as the browser reports it, is an edit: the source shows.
  const { from } = t.view.state.selection;
  const tr = t.view.state.tr.insertText("X", from);
  tr.setSelection(TextSelection.create(tr.doc, from + 1));
  t.view.dispatch(tr);
  expect(marks(t)).toEqual(["`", "`"]);
});

it("a user edit that reports no selection change still shows the source", async () => {
  const t = await openView("Some `code` words.");
  const at = t.caretAt("code", 2);
  t.caretAtEnd();
  clickAt(t, at);
  expect(marks(t)).toEqual([]);
  t.view.dispatch(t.view.state.tr.insertText("X", at));
  expect(marks(t)).toEqual(["`", "`"]);
});

it("a click on a link keeps it a link; selecting a word shows its source", async () => {
  const t = await openView("A [link](https://a.com) here.");
  const at = t.caretAt("link", 2);
  t.caretAtEnd();
  clickAt(t, at);
  expect(t.view.dom.querySelector(".link-source")).toBeNull();
  // A double click selects the word; a selection shows the source.
  t.view.dispatch(
    t.view.state.tr.setSelection(
      TextSelection.create(t.view.state.doc, at - 1, at + 2),
    ),
  );
  expect(t.view.dom.querySelector(".link-source")).not.toBeNull();
  // Clicking around inside the revealed link keeps the source showing.
  clickAt(t, at + 1);
  expect(t.view.dom.querySelector(".link-source")).not.toBeNull();
  // Clicking outside hides it again.
  clickAt(t, 1);
  expect(t.view.dom.querySelector(".link-source")).toBeNull();
});

it("a click inside revealed source keeps it showing; elsewhere hides it", async () => {
  const t = await openView("A `code` word.");
  const at = t.caretAt("code", 2);
  expect(marks(t)).toEqual(["`", "`"]);
  clickAt(t, at + 1);
  expect(marks(t)).toEqual(["`", "`"]);
  clickAt(t, 1);
  expect(marks(t)).toEqual([]);
});
