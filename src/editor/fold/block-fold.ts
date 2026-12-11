import { currentStrings } from "../../i18n/current";
import "./block-fold.css";

/**
 * One way to fold a block that is drawn rather than typed - an embedded
 * note: a caret in the margin on its left, shown on hover, and, folded, a
 * single line with the block's name. Which ones are folded is kept on this
 * machine, by the document and the block's place in it.
 */

const caretSpan = () =>
  Object.assign(document.createElement("span"), {
    className: "disclosure-caret",
  });

/** Puts the fold's caret and folded line at the start of `el`, for `name`;
 *  `key` rides on the caret (data-key), so markup kept as HTML keeps it. */
export function addBlockFoldMarkup(
  el: HTMLElement,
  name: string,
  key: string,
): void {
  el.classList.add("block-foldable");
  const caret = document.createElement("button");
  caret.type = "button";
  caret.className = "block-fold";
  caret.dataset.key = key;
  caret.append(caretSpan());
  const line = document.createElement("button");
  line.type = "button";
  line.className = "block-folded-line";
  line.append(
    caretSpan(),
    Object.assign(document.createElement("span"), {
      className: "block-folded-name",
      textContent: name,
    }),
  );
  el.prepend(caret, line);
}

/** Shows `el` folded to its line, or whole, its buttons saying which. */
export function showBlockFold(el: HTMLElement, folded: boolean): void {
  el.toggleAttribute("data-folded", folded);
  const caret = el.querySelector<HTMLElement>(":scope > .block-fold");
  const line = el.querySelector<HTMLElement>(":scope > .block-folded-line");
  const name =
    line?.querySelector(".block-folded-name")?.textContent ??
    line?.textContent ??
    "";
  const t = currentStrings();
  caret?.setAttribute("aria-expanded", String(!folded));
  caret?.setAttribute(
    "aria-label",
    `${folded ? t.outlineExpand : t.outlineCollapse}: ${name}`,
  );
  line?.setAttribute("aria-hidden", String(!folded));
  line?.setAttribute("aria-label", `${t.outlineExpand}: ${name}`);
}

/** The fold's key, if `target` is one of `el`'s fold buttons. */
export function foldButtonKey(target: EventTarget | null): string | null {
  const button = (target as Element | null)?.closest?.(
    ".block-fold, .block-folded-line",
  );
  const el = button?.parentElement;
  return (
    el?.querySelector<HTMLElement>(":scope > .block-fold")?.dataset.key ?? null
  );
}
