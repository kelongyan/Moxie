import { Suspense, useCallback, useRef, useState } from "react";
import { useSettings } from "../prefs/SettingsContext";
import { scaledPx } from "../ui/chrome-scale";
import { MenuIcon } from "../ui/icons";
import { Tooltip } from "../ui/Tooltip";
import { useCloseOnOutsideClick } from "../utils/hooks/useCloseOnOutsideClick";
import { Presence } from "../ui/usePresence";
import { AppMenu } from "./menu/app-menu-lazy";
import type { MenuChecks } from "./menu/app-menu-model";

/** The space between the window bar and the menu it opens. */
const MENU_GAP = 6;

/**
 * Where the window bar's underside is, so the overflow menu starts below it
 * rather than under the button's bar.
 */
function barBottom(): number {
  const bar = document.querySelector<HTMLElement>(".window-bar");
  return bar ? bar.getBoundingClientRect().bottom : 0;
}

/**
 * The app's commands, behind the first button of the row: left of the
 * sidebar's toggle, where the window bar starts. The card hangs under the
 * button, its left edge aligned with the button's; its top-level menus open
 * their submenus beside the row that names them.
 */
export function WindowMenuButton({ checks }: { checks?: MenuChecks }) {
  const { t } = useSettings();
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  // What had the focus before the menu took it, to give it back.
  const focusOnClose = useRef<HTMLElement | null>(null);
  const closeMore = useCallback(() => {
    setMore(null);
    focusOnClose.current?.focus();
    focusOnClose.current = null;
  }, []);
  // The button is the anchor: a second press closes it, and its own rows are
  // inside.
  const moreAnchor = useCloseOnOutsideClick<HTMLDivElement>(
    closeMore,
    true,
    more !== null,
  );

  return (
    <div ref={moreAnchor} className="window-bar-more-anchor">
      <Tooltip text={t.appMenu}>
        <button
          type="button"
          className="window-bar-action window-bar-more"
          aria-haspopup="menu"
          aria-expanded={more !== null}
          aria-label={t.appMenu}
          onClick={(e) => {
            if (more) return closeMore();
            // The menu takes focus for its rows; closing it hands the focus
            // straight back, so the caret never moves.
            focusOnClose.current = document.activeElement as HTMLElement | null;
            const rect = e.currentTarget.getBoundingClientRect();
            // Its left edge is the button's, so the panel opens toward the
            // page; and it starts a small gap below the window bar, so its
            // first row is not under it.
            setMore({
              x: rect.left,
              y: barBottom() + scaledPx(MENU_GAP),
            });
          }}
        >
          <MenuIcon />
        </button>
      </Tooltip>
      <Presence show={more !== null} exitMs={120}>
        {more && (
          <Suspense fallback={null}>
            <AppMenu
              x={more.x}
              y={more.y}
              onClose={closeMore}
              checks={checks}
            />
          </Suspense>
        )}
      </Presence>
    </div>
  );
}
