import type { EditorState } from "@milkdown/kit/prose/state";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";

export const zenFocusKey = new PluginKey("zen-focus");

/** The top-level block holding the caret while zen mode is on, else null. */
function zenBlock(state: EditorState) {
  if (!document.documentElement.classList.contains("zen")) return null;
  const $head = state.selection.$head;
  if ($head.depth < 1) return null;
  const from = $head.before(1);
  const node = state.doc.nodeAt(from);
  return node ? { from, node } : null;
}

/**
 * Zen mode's focus: marks the top-level block the caret is in as
 * `.zen-current`, and CSS dims the rest while the editor carries
 * `.zen-focused` and <html> carries `.zen` (the same condition as
 * `:has(> .zen-current)`, without Blink invalidating every block's styles
 * on each keystroke). One decoration, whatever the document length.
 */
export const zenFocusPlugin = $prose(
  () =>
    new Plugin({
      key: zenFocusKey,
      props: {
        attributes(state): Record<string, string> {
          return zenBlock(state) ? { class: "zen-focused" } : {};
        },
        decorations(state) {
          const found = zenBlock(state);
          if (!found) return null;
          const { from, node } = found;
          return DecorationSet.create(state.doc, [
            Decoration.node(from, from + node.nodeSize, {
              class: "zen-current",
            }),
          ]);
        },
      },
    }),
);
