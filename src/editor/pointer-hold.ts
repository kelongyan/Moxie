import { isReadOnly } from "./read-only-plugin";
import { Plugin, PluginKey, type EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { cursorTouches } from "./marks/enclosure-runs";
import { transactionSource } from "./change-source";

/** Where the selection was when the mouse button went down, mapped through
 *  edits since, and whether it was showing source; null while no button is
 *  held. */
interface Held {
  from: number;
  to: number;
  shows: boolean;
}

/**
 * What `revealSelection` reads. A plain click on rendered content only moves
 * the caret, and a mouse drag (or Shift-click) only selects rendered text:
 * `quiet` keeps hidden syntax hidden through both until the user actually
 * edits (types, moves with the keyboard, or asks for the source with a
 * double click). While a button is held, `held` keeps what the press
 * started on, so a drag doesn't redraw marks under the pointer.
 */
interface RevealGate {
  held: Held | null;
  quiet: boolean;
}

const pointerHoldKey = new PluginKey<RevealGate>("pointer-hold");

/**
 * The selection the plugins that show source under the caret (a span's `**`)
 * draw for: while the mouse button is held on the page, where it was when
 * the button went down; after a plain click, nothing; otherwise the
 * selection. Their marks coming and going under the pointer made the web
 * view start a drag selection over at each one, so a drag from bold text
 * selected nothing; they catch up once the button is let go.
 */
export function revealSelection(state: EditorState): {
  from: number;
  to: number;
} {
  // Read-only, as in the split view's preview, nothing shows as source: the
  // caret can't change it, so `**` would only be in the way.
  if (noRevealKey.getState(state) || isReadOnly(state)) return NOWHERE;
  const gate = pointerHoldKey.getState(state);
  if (!gate) return state.selection;
  if (gate.held) return gate.held.shows ? gate.held : NOWHERE;
  if (gate.quiet) return NOWHERE;
  return state.selection;
}

const noRevealKey = new PluginKey<boolean>("no-reveal");
// Before every position, so no range is ever touched.
const NOWHERE = { from: -2, to: -2 };

/** A view that is only read (the split view's preview): every syntax drawn,
 *  none shown as source wherever its selection lands. */
export const noRevealPlugin = $prose(
  () =>
    new Plugin<boolean>({
      key: noRevealKey,
      state: { init: () => true, apply: (_tr, on) => on },
    }),
);

/** Whether what was drawn for `before`'s selection is stale in `after`. */
export function revealMoved(before: EditorState, after: EditorState): boolean {
  const a = revealSelection(before);
  const b = revealSelection(after);
  return a.from !== b.from || a.to !== b.to;
}

/**
 * The innermost node a click could be editing the source of: an inline
 * node with content (`**a**`, `` `a` ``, `[a](b)`), or a code or maths
 * block whose source was revealed.
 */
function editingUnit(state: EditorState): { from: number; to: number } | null {
  const { $from, empty } = state.selection;
  if (!empty) return null;
  const parent = $from.parent;
  const inline = parent.isInline && !parent.isText;
  const block =
    parent.type.name === "code_block" || parent.type.name === "math_block";
  if (!inline && !block) return null;
  return { from: $from.before($from.depth), to: $from.after($from.depth) };
}

/**
 * Whether a click that collapsed the selection stays in source that was
 * already showing for that node, so clicking around inside a revealed
 * link's URL or a formula doesn't hide it again.
 */
function pointerKeepsSource(
  oldState: EditorState,
  newState: EditorState,
): boolean {
  const unit = editingUnit(newState);
  return !!unit && cursorTouches(revealSelection(oldState), unit.from, unit.to);
}

/** What ends a press: the button let go, a drag of the selected text over
 *  (no mouseup follows one), or - when a mouseup outside the window went
 *  unseen - the button found up as the mouse moves, or a key typed. */
const RELEASES = ["mouseup", "dragend", "mousemove", "keydown"] as const;

/** Held down through a drag to change what it does, so they end nothing. */
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta"]);

function stillHeld(event: Event): boolean {
  // Another button's mouseup mid-drag leaves the left one down.
  if (
    event instanceof MouseEvent &&
    (event.type === "mousemove" || event.button !== 0)
  )
    return (event.buttons & 1) === 1;
  return event instanceof KeyboardEvent && MODIFIERS.has(event.key);
}

/** The caret placed again where it is. A link or span showing its source
 *  moves the text the caret is in (a "[" appears before it), and
 *  WebKit kept drawing the caret at its old place on screen for a few frames,
 *  in the middle of a word. */
function redrawCaret() {
  const selection = document.getSelection();
  const at = selection?.anchorNode;
  if (!selection?.isCollapsed || !at) return;
  // Where the browser has it, set again: only drawn anew.
  const range = document.createRange();
  range.setStart(at, selection.anchorOffset);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Whether the selection was last set by the pointer (ProseMirror's own
 *  record of where it came from). */
function clicked(view: EditorView): boolean {
  const input = (
    view as unknown as { input?: { lastSelectionOrigin?: string } }
  ).input;
  return input?.lastSelectionOrigin === "pointer";
}

export const pointerHoldPlugin = $prose(() => {
  // MouseEvent.detail of the press a pointer selection belongs to: 1 for a
  // click or drag, 2 or more for a double/triple click's word or line. Kept
  // per editor view so split panes never share a press.
  let pressDetail = 1;
  return new Plugin<RevealGate>({
    key: pointerHoldKey,
    state: {
      init: () => ({ held: null, quiet: false }),
      apply(tr, prev, oldState, newState) {
        const set = tr.getMeta(pointerHoldKey) as Held | null | undefined;
        let held = set !== undefined ? set : prev.held;
        if (set === undefined && held && tr.docChanged)
          held = {
            ...held,
            from: tr.mapping.map(held.from),
            to: tr.mapping.map(held.to),
          };
        let quiet = prev.quiet;
        // A composition's DOM updates move the caret too; revealing
        // delimiters mid-composition would shift the text under the IME.
        if (tr.selectionSet && !tr.getMeta("composition")) {
          const pointer = !!tr.getMeta("pointer");
          if (!pointer || pressDetail >= 2) quiet = false;
          else if (newState.selection.empty)
            quiet = !(!prev.quiet && pointerKeepsSource(oldState, newState));
          else quiet = true;
        } else if (
          tr.steps.length > 0 &&
          !tr.getMeta("composition") &&
          transactionSource(tr) === "user"
        ) {
          // Typing can leave the selection where it was: a DOM change
          // that reports no new selection is still an edit.
          quiet = false;
        }
        return held === prev.held && quiet === prev.quiet
          ? prev
          : { held, quiet };
      },
    },
    view(view) {
      const page = view.dom.closest<HTMLElement>(".editor-scroll") ?? view.dom;
      const listen = (on: boolean) => {
        const method = on ? "addEventListener" : "removeEventListener";
        for (const type of RELEASES) window[method](type, release, true);
      };
      const release = (event: Event) => {
        if (stillHeld(event)) return;
        listen(false);
        if (!view.isDestroyed && pointerHoldKey.getState(view.state))
          view.dispatch(view.state.tr.setMeta(pointerHoldKey, null));
      };
      const press = (event: MouseEvent) => {
        pressDetail = event.button === 0 ? event.detail || 1 : 1;
        if (event.button !== 0) return;
        const { from, to } = view.state.selection;
        const quiet = pointerHoldKey.getState(view.state)?.quiet ?? false;
        view.dispatch(
          view.state.tr.setMeta(pointerHoldKey, {
            from,
            to,
            shows: !quiet,
          }),
        );
        listen(true);
      };
      const resetPressDetail = () => {
        pressDetail = 1;
      };
      window.addEventListener("keydown", resetPressDetail, true);
      window.addEventListener("blur", resetPressDetail);
      // Captured, so the button is held before anything moves the
      // selection.
      page.addEventListener("mousedown", press, true);
      return {
        // A click only moved the caret, and what shows as source moved
        // with it: the text shifted under the caret. Not for keys, whose
        // Up and Down keep their column through the browser's own caret.
        update(view, prev) {
          if (
            clicked(view) &&
            view.state.doc === prev.doc &&
            view.state.selection.empty &&
            !view.composing &&
            view.hasFocus() &&
            revealMoved(prev, view.state)
          )
            redrawCaret();
        },
        destroy() {
          listen(false);
          window.removeEventListener("keydown", resetPressDetail, true);
          window.removeEventListener("blur", resetPressDetail);
          page.removeEventListener("mousedown", press, true);
        },
      };
    },
  });
});
