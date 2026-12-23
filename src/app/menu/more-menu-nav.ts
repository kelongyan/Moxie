import type { MenuEntry } from "./app-menu-model";
import type { MoreGroup } from "./more-menu-model";

/**
 * Pure logic for the window bar's menu: the rows its keyboard can walk.
 * Kept apart from the component so the rules can be tested without a DOM.
 */

/** A row the arrow keys can land on, in display order. */
export type MoreNavRow =
  | { kind: "action"; key: string; entry: MenuEntry; depth: number }
  | { kind: "toggle"; key: string; entry: MenuEntry; open: boolean };

/** The rows the arrow keys walk: enabled commands and submenu toggles, with
 *  an open submenu's commands following its row. Keys match the ones the
 *  list renders with. */
export function moreNavRows(
  groups: MoreGroup[],
  openSub: string | null,
): MoreNavRow[] {
  const out: MoreNavRow[] = [];
  groups.forEach((group, gi) => {
    group.rows.forEach((node, ri) => {
      if (node === "separator" || node.disabled) return;
      const key = `${gi}:${ri}`;
      if (node.submenu) {
        const open = openSub === key;
        out.push({ kind: "toggle", key, entry: node, open });
        if (!open) return;
        // The menu builds submenus one level deep; nothing sits under these.
        node.submenu.forEach((child, ci) => {
          if (child === "separator" || child.disabled || child.submenu) return;
          if (!child.action) return;
          out.push({
            kind: "action",
            key: `${key}:${ci}`,
            entry: child,
            depth: 1,
          });
        });
        return;
      }
      if (!node.action) return;
      out.push({ kind: "action", key, entry: node, depth: 0 });
    });
  });
  return out;
}

/** The DOM id of the nth row the keyboard can land on. */
export function moreRowId(index: number): string {
  return `more-menu-row-${index}`;
}
