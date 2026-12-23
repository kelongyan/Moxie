import { Plugin, Selection } from "@milkdown/kit/prose/state";
import { $prose } from "@milkdown/kit/utils";
import { stateWithLiveSelection } from "../live-selection";
import { isImeKeyEvent } from "../keys/ime";

/** Typora keeps heading hashes hidden in the rich view. Backspace at the
 *  start still turns the heading into body text, and Left leaves it. */
export const headingMarkerPlugin = $prose(
  () =>
    new Plugin({
      props: {
        handleKeyDown(view, event) {
          if (isImeKeyEvent(view, event)) return false;

          // Backspace at the start of a heading makes it body text at any level, as
          // in Typora; Milkdown's keymap stepped it down one level at a time.
          if (
            event.key === "Backspace" &&
            !event.metaKey &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.shiftKey
          ) {
            const state = stateWithLiveSelection(view);
            const { $from, empty } = state.selection;
            if (!empty || $from.parent.type.name !== "heading") return false;
            if ($from.parentOffset !== 0) return false;
            event.preventDefault();
            view.dispatch(
              state.tr.setNodeMarkup(
                $from.before(),
                state.schema.nodes.paragraph,
              ),
            );
            return true;
          }

          if (event.key !== "ArrowLeft") return false;
          if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey)
            return false;
          const { state } = view;
          const { $from, empty } = state.selection;
          if (!empty) return false;
          if ($from.parent.type.name !== "heading" || $from.parentOffset !== 0)
            return false;
          // The hidden marker is not a caret stop: Left from the first
          // character leaves the heading for the previous block.
          const target = Selection.near(
            state.doc.resolve($from.before($from.depth)),
            -1,
          );
          if (target.from === state.selection.from) return false;
          event.preventDefault();
          view.dispatch(state.tr.setSelection(target));
          return true;
        },
      },
    }),
);
