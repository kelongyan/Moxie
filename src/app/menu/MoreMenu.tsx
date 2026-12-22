import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { useSettings } from "../../prefs/SettingsContext";
import { scaledPx } from "../../ui/chrome-scale";
import { CloseIcon, SearchIcon } from "../../ui/icons";
import { usePresenceProps } from "../../ui/usePresence";
import { useViewportClamp } from "../../utils/hooks/useViewportClamp";
import { isImeKeydown } from "../../utils/ime";
import { prepareList, preparePinyin, rankList } from "../../utils/list-filter";
import { pinyinEngine } from "../../utils/pinyin";
import { runMenuAction } from "./app-menu-actions";
import {
  NO_RECENTS,
  type MenuChecks,
  type RecentLists,
} from "./app-menu-model";
import { buildMoreMenu } from "./more-menu-model";
import {
  moreMenuSearchItems,
  moreNavRows,
  moreRowId,
  moreSearchNavRows,
  type MoreNavRow,
  type MoreSearchItem,
} from "./more-menu-search";
import { readRecents } from "./recents";
import { MoreList } from "./MoreList";
import "./more-menu.css";

/**
 * The window bar's menu: one card holding a search box and the app's
 * commands in their groups, all in place. Submenus open inline under their
 * row instead of as a second floating panel, so a mouse only travels down
 * one list and a keyboard walks the same rows.
 */
export function MoreMenu({
  x,
  y,
  onClose,
  checks,
}: {
  /** The button's bottom-left corner, in viewport coordinates: the panel
   *  hangs under it, its left edge aligned with the button's. */
  x: number;
  y: number;
  onClose: () => void;
  /** Which view modes are on, for their check marks. */
  checks?: MenuChecks;
}) {
  const { t, settings } = useSettings();
  const ref = useRef<HTMLDivElement>(null);
  const pos = useViewportClamp(ref, x, y, {
    margin: scaledPx(8),
  });
  const presence = usePresenceProps(ref);
  const menu = useMoreMenu(t, settings.shortcuts, checks, onClose);

  return createPortal(
    <div
      {...presence}
      className="more-menu floating-surface"
      style={pos}
      data-floating-menu=""
    >
      <div className="more-menu-search">
        <div className="more-menu-field">
          <SearchIcon className="more-menu-search-icon" />
          <input
            className="more-menu-input"
            type="text"
            value={menu.query}
            placeholder={t.moreMenuSearchPlaceholder}
            aria-label={t.moreMenuSearchPlaceholder}
            role="combobox"
            aria-expanded="true"
            aria-controls="more-menu-list"
            aria-autocomplete="list"
            aria-activedescendant={menu.activeId}
            autoComplete="off"
            spellCheck={false}
            // The search box takes the focus, so typing finds a command right
            // away; closing it hands the focus straight back.
            autoFocus
            onChange={(e) => menu.setQuery(e.target.value)}
            onKeyDown={menu.onKeyDown}
          />
          {menu.query && (
            <button
              type="button"
              className="more-menu-clear"
              aria-label={t.moreMenuClearSearch}
              onMouseDown={(e) => e.preventDefault()}
              onClick={menu.clearQuery}
            >
              <CloseIcon />
            </button>
          )}
        </div>
      </div>
      <MoreList
        groups={menu.groups}
        matches={menu.matches}
        searching={menu.searching}
        query={menu.query}
        navIndex={menu.navIndex}
        activeIndex={menu.activeIndex}
        openSub={menu.openSub}
        emptyLabel={t.moreMenuNoMatches}
        onHoverIndex={menu.setActive}
        onActivate={menu.activate}
      />
    </div>,
    document.body,
  );
}

type MoreStrings = Parameters<typeof buildMoreMenu>[0];
type MoreShortcuts = Parameters<typeof buildMoreMenu>[1];

/**
 * The menu's data and state: the groups with the real recent files, the
 * search index with pinyin when it has loaded, and the active row the keys
 * move through.
 */
function useMoreMenu(
  t: MoreStrings,
  shortcuts: MoreShortcuts,
  checks: MenuChecks | undefined,
  onClose: () => void,
) {
  const [recents, setRecents] = useState<RecentLists>(NO_RECENTS);
  const [readingsReady, setReadingsReady] = useState(false);
  const [query, setQueryState] = useState("");
  const [active, setActive] = useState<number | null>(null);
  const [openSub, setOpenSub] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void readRecents()
      .then((found) => {
        if (alive) setRecents(found);
      })
      .catch(() => {
        // No backend at all: Open Recent shows its empty state.
      });
    return () => {
      alive = false;
    };
  }, []);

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

  const groups = useMemo(
    () => buildMoreMenu(t, shortcuts, recents, checks),
    [t, shortcuts, recents, checks],
  );
  const searching = query.trim().length > 0;
  const searchItems = useMemo(() => moreMenuSearchItems(groups), [groups]);
  const prepared = useMemo(() => prepareList(searchItems), [searchItems]);
  const matches = useMemo<MoreSearchItem[]>(() => {
    if (!searching) return [];
    // The readings, so a Chinese label is found when it is spelled out.
    if (readingsReady) preparePinyin(prepared, Infinity);
    return rankList(prepared, query, 60);
  }, [prepared, query, readingsReady, searching]);
  const rows = useMemo(
    () =>
      searching ? moreSearchNavRows(matches) : moreNavRows(groups, openSub),
    [searching, matches, groups, openSub],
  );
  const navIndex = useMemo(
    () => new Map(rows.map((row, i) => [row.key, i])),
    [rows],
  );
  const activeIndex =
    active === null || rows.length === 0
      ? null
      : Math.min(active, rows.length - 1);
  const activeId =
    activeIndex !== null && rows[activeIndex]
      ? moreRowId(activeIndex)
      : undefined;

  const setQuery = (next: string) => {
    setQueryState(next);
    // Typing puts the keys on the best match; an empty box leaves the
    // groups unlit until the user points at or walks to a row.
    setActive(next.trim() ? 0 : null);
  };
  const clearQuery = () => {
    setQueryState("");
    setActive(null);
  };
  const toggleSub = (key: string) => {
    setOpenSub((now) => (now === key ? null : key));
  };
  const activate = (row: MoreNavRow) => {
    if (row.kind === "toggle") {
      const at = navIndex.get(row.key);
      if (at !== undefined) setActive(at);
      toggleSub(row.key);
      return;
    }
    if (!row.entry.action) return;
    // Hand the focus back before the command runs: Undo and Redo act where
    // the keyboard is, and the search box must not swallow them.
    onClose();
    runMenuAction(row.entry.action);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isImeKeydown(e)) return;
    const current = activeIndex === null ? undefined : rows[activeIndex];
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (rows.length)
        setActive(
          activeIndex === null ? 0 : Math.min(activeIndex + 1, rows.length - 1),
        );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length)
        setActive(
          activeIndex === null ? rows.length - 1 : Math.max(activeIndex - 1, 0),
        );
    } else if (
      e.key === "ArrowRight" &&
      current?.kind === "toggle" &&
      !current.open
    ) {
      e.preventDefault();
      toggleSub(current.key);
    } else if (
      e.key === "ArrowLeft" &&
      current?.kind === "toggle" &&
      current.open
    ) {
      e.preventDefault();
      toggleSub(current.key);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (current) activate(current);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  return {
    query,
    searching,
    groups,
    matches,
    navIndex,
    activeIndex,
    activeId,
    openSub,
    setQuery,
    clearQuery,
    setActive,
    activate,
    onKeyDown,
  };
}
