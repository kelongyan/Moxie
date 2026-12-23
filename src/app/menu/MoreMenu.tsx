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
import { usePresenceProps } from "../../ui/usePresence";
import { useViewportClamp } from "../../utils/hooks/useViewportClamp";
import { isImeKeydown } from "../../utils/ime";
import { runMenuAction } from "./app-menu-actions";
import {
  NO_RECENTS,
  type MenuChecks,
  type RecentLists,
} from "./app-menu-model";
import { buildMoreMenu } from "./more-menu-model";
import { moreNavRows, moreRowId, type MoreNavRow } from "./more-menu-nav";
import { readRecents } from "./recents";
import { MoreList } from "./MoreList";
import "./more-menu.css";

/**
 * The window bar's menu: one card holding the app's commands in their
 * groups, all in place. Submenus open inline under their row instead of as
 * a second floating panel, so a mouse only travels down one list and a
 * keyboard walks the same rows.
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
      <MoreList
        groups={menu.groups}
        navIndex={menu.navIndex}
        activeIndex={menu.activeIndex}
        activeId={menu.activeId}
        openSub={menu.openSub}
        onHoverIndex={menu.setActive}
        onActivate={menu.activate}
        onKeyDown={menu.onKeyDown}
      />
    </div>,
    document.body,
  );
}

type MoreStrings = Parameters<typeof buildMoreMenu>[0];
type MoreShortcuts = Parameters<typeof buildMoreMenu>[1];

/** The menu's data and state: the groups with the real recent files, and
 *  the active row the keys move through. */
function useMoreMenu(
  t: MoreStrings,
  shortcuts: MoreShortcuts,
  checks: MenuChecks | undefined,
  onClose: () => void,
) {
  const [recents, setRecents] = useState<RecentLists>(NO_RECENTS);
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

  const groups = useMemo(
    () => buildMoreMenu(t, shortcuts, recents, checks),
    [t, shortcuts, recents, checks],
  );
  const rows = useMemo(() => moreNavRows(groups, openSub), [groups, openSub]);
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
    // the keyboard is, and the menu must not swallow them.
    onClose();
    runMenuAction(row.entry.action);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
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
    groups,
    navIndex,
    activeIndex,
    activeId,
    openSub,
    setActive,
    activate,
    onKeyDown,
  };
}
