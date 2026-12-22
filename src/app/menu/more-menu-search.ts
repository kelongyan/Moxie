import type { Filterable } from "../../utils/list-filter";
import type { MenuEntry, MenuNode } from "./app-menu-model";
import type { MoreGroup } from "./more-menu-model";

/**
 * Pure logic for the window bar's menu: flattening its commands for search
 * and for the keyboard's walk. Kept apart from the component so the rules
 * can be tested without a DOM.
 */

/** One command the search box can find, with the path it sits at. */
export interface MoreSearchItem extends Filterable {
  entry: MenuEntry;
  /** Where the command lives: "Edit", "Save and export › Export". */
  path: string;
}

/** A row the arrow keys can land on, in display order. */
export type MoreNavRow =
  | { kind: "action"; key: string; entry: MenuEntry; depth: number }
  | { kind: "toggle"; key: string; entry: MenuEntry; open: boolean };

/** Every runnable command in the menu, flattened for search. The label
 *  stays as the menu shows it; the path is kept apart as keywords and as
 *  the row's hint, so a group name finds its commands too. Disabled rows and
 *  separators are left out: nothing runs them. */
export function moreMenuSearchItems(groups: MoreGroup[]): MoreSearchItem[] {
  const out: MoreSearchItem[] = [];
  const walk = (nodes: MenuNode[], path: string[]) => {
    for (const node of nodes) {
      if (node === "separator" || node.disabled) continue;
      if (node.submenu) {
        walk(node.submenu, [...path, node.label]);
        continue;
      }
      if (!node.action) continue;
      const pathLabel = path.join(" › ");
      out.push({
        label: node.label,
        keywords: pathLabel,
        entry: node,
        path: pathLabel,
      });
    }
  };
  for (const group of groups) walk(group.rows, [group.label]);
  return out;
}

/** The rows the arrow keys walk when the menu is not searching: enabled
 *  commands and submenu toggles, with an open submenu's commands following
 *  its row. Keys match the ones the list renders with. */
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

/** The rows the arrow keys walk while searching: every match, best first. */
export function moreSearchNavRows(matches: MoreSearchItem[]): MoreNavRow[] {
  return matches.map((item, i) => ({
    kind: "action" as const,
    key: `s:${i}`,
    entry: item.entry,
    depth: 0,
  }));
}

/** The label split around the typed text when it appears in it directly,
 *  ignoring case. Pinyin and group-name matches leave the label whole. */
export function splitLabelMatch(
  label: string,
  query: string,
): [string, string, string] | null {
  const needle = query.trim();
  if (!needle) return null;
  const at = label.toLowerCase().indexOf(needle.toLowerCase());
  if (at < 0) return null;
  return [
    label.slice(0, at),
    label.slice(at, at + needle.length),
    label.slice(at + needle.length),
  ];
}

/** The DOM id of the nth row the keyboard can land on. */
export function moreRowId(index: number): string {
  return `more-menu-row-${index}`;
}
