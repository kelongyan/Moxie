import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSettings } from "../../prefs/SettingsContext";
import { useViewportClamp } from "../../utils/hooks/useViewportClamp";
import { prepareList, preparePinyin, rankList } from "../../utils/list-filter";
import { pinyinEngine } from "../../utils/pinyin";
import { usePresenceProps } from "../../ui/usePresence";
import { MenuList } from "./app-menu-list";
import {
  NO_RECENTS,
  type MenuChecks,
  type MenuEntry,
  type MenuNode,
} from "./app-menu-model";
import { buildMoreMenu, moreMenuRows } from "./more-menu-model";
import "./more-menu.css";

/**
 * The window bar's overflow menu: the app's commands in a few groups, each
 * opening beside the row that names it, and a search box that finds any of
 * them at once. It stands in for the menu button the bar used to carry, so
 * nothing is lost when that button goes.
 */

/** A row in the search index: the entry, and where it came from. */
type Row = MenuEntry & {
  /** The group it is in, for the filter to look in too. */
  keywords?: string;
};

export function MoreMenu({
  x,
  y,
  onClose,
  checks,
}: {
  /** The button's bottom-right corner, in viewport coordinates: the panel
   *  hangs under it, its right edge aligned with the button's. */
  x: number;
  y: number;
  onClose: () => void;
  /** Which view modes are on, for their check marks. */
  checks?: MenuChecks;
}) {
  const { t, settings } = useSettings();
  const ref = useRef<HTMLDivElement>(null);
  const pos = useViewportClamp(ref, x, y, { alignEnd: true });
  const presence = usePresenceProps(ref);
  const [query, setQuery] = useState("");
  const { rows, matches } = useMenuRows(t, settings.shortcuts, checks, query);

  // What the panel shows. Not searching: the groups, one row each, and the
  // group opens beside it. Searching: the entries that matched, flat and
  // clickable - a match inside a group is the match itself.
  const content: MenuNode[] = query.trim()
    ? matches.map((row) => {
        const entry = { ...row };
        // The filter's own field: it is not part of the entry the menu draws.
        delete entry.keywords;
        delete entry.submenu;
        return entry as MenuEntry;
      })
    : rows;

  return createPortal(
    <div {...presence} className="more-menu" style={pos} data-floating-menu="">
      <div className="more-menu-search">
        <input
          className="more-menu-input"
          type="text"
          value={query}
          placeholder={t.moreMenuSearchPlaceholder}
          aria-label={t.moreMenuSearchPlaceholder}
          // The search box takes the focus, so typing finds a command right
          // away.
          autoFocus
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              onClose();
            }
          }}
        />
      </div>
      <MenuList
        items={content}
        onDismiss={onClose}
        className="more-menu-list"
      />
    </div>,
    document.body,
  );
}

/**
 * The menu's groups, and the entries a query finds among them.
 *
 * The readings, so a Chinese label is found when it is spelled out: the
 * engine loads in the background, and the entries are worked out again when
 * it arrives.
 */
function useMenuRows(
  t: Parameters<typeof buildMoreMenu>[0],
  shortcuts: Parameters<typeof buildMoreMenu>[1],
  checks: MenuChecks | undefined,
  query: string,
) {
  const [readingsReady, setReadingsReady] = useState(false);
  useEffect(() => {
    if (pinyinEngine.peek()) {
      setReadingsReady(true);
      return;
    }
    let alive = true;
    void pinyinEngine
      .load()
      .then(() => {
        if (alive) setReadingsReady(true);
      })
      .catch(() => {
        // Without the readings a search still finds the labels themselves.
      });
    return () => {
      alive = false;
    };
  }, []);

  // The groups, each a row that opens it.
  const groups = useMemo(
    () => buildMoreMenu(t, shortcuts, NO_RECENTS, checks),
    [t, shortcuts, checks],
  );

  // Every entry of every group, once, for the filter: the label, the group
  // it is in, and the path it sits at, so a Chinese path finds the entry
  // under it.
  const entries = useMemo(() => leavesOf(groups), [groups]);
  const prepared = useMemo(() => prepareList(entries), [entries]);
  const matches = useMemo(() => {
    if (!query.trim()) return [];
    // The readings, so a Chinese label is found when it is spelled out.
    if (readingsReady) preparePinyin(prepared, Infinity);
    return rankList(prepared, query, 60);
  }, [prepared, query, readingsReady]);

  return { rows: moreMenuRows(groups), matches };
}

/**
 * Every entry of the groups, and the entries of the submenus in them: what a
 * search can find, each with the path it sits at, so a result says where it
 * was.
 */
function leavesOf(
  groups: { label: string; rows: MenuNode[] }[],
  prefix = "",
): Row[] {
  const out: Row[] = [];
  for (const group of groups) {
    const path = prefix ? `${prefix} › ${group.label}` : group.label;
    for (const node of group.rows) {
      if (node === "separator") continue;
      if (node.submenu) {
        out.push(
          ...leavesOf([{ label: node.label, rows: node.submenu }], path),
        );
        continue;
      }
      out.push({
        ...node,
        keywords: path,
        // The path is part of the label the filter reads, so a Chinese path
        // finds the entry under it.
        label: `${path} › ${node.label}`,
      });
    }
  }
  return out;
}
