import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSettings } from "../../prefs/SettingsContext";
import { scaledPx } from "../../ui/chrome-scale";
import { readRecents } from "./recents";
import { useViewportClamp } from "../../utils/hooks/useViewportClamp";
import {
  buildAppMenu,
  buildMobileMenu,
  NO_RECENTS,
  type RecentLists,
  type MenuChecks,
} from "./app-menu-model";
import { thisWindow } from "../../platform/this-window";
import {
  canToggleFullscreen,
  hasAppMenu,
  hasMoxieAi,
} from "../../platform/capabilities";
import { usePresenceProps } from "../../ui/usePresence";
import { usePhoneLayout } from "../../ui/usePhoneLayout";
import { MenuList } from "./app-menu-list";
import { trackingShown } from "../../ai/margin/track-changes-state";

/**
 * The app-drawn menu behind the ☰ button: a compact cascade on desktop,
 * with each top-level menu opening beside its row, and the phone's flat
 * list. Labels come from the app's i18n table; commands fire the native
 * menu ids.
 */

interface AppMenuProps {
  /** Viewport position of the button's bottom-left corner; the button owns
   *  dismissal and focus restoration. */
  x: number;
  y: number;
  onClose: () => void;
  /** Which view modes are on, for their check marks. */
  checks?: MenuChecks;
}

export function AppMenu({ x, y, onClose, checks }: AppMenuProps) {
  const { t, settings } = useSettings();
  const ref = useRef<HTMLDivElement>(null);
  const pos = useViewportClamp(ref, x, y, { margin: scaledPx(8) });
  const phone = usePhoneLayout();
  const presence = usePresenceProps(ref);

  const { recents, fullscreen } = useMenuOpening();

  const menu = hasAppMenu
    ? buildAppMenu(t, settings.shortcuts, recents, {
        ...checks,
        fullscreen,
        trackChanges: trackingShown(),
      })
    : buildMobileMenu(t, checks, hasMoxieAi);
  const items = menu;

  // On <body>: inside the title row's own stacking layer it could never rise
  // above the find bar.
  return createPortal(
    <div {...presence} className="app-menu" style={pos} data-floating-menu="">
      <MenuList
        items={items}
        onDismiss={onClose}
        // On a phone a focused first row would only look selected.
        autoFocus={!phone}
        inline={phone}
      />
    </div>,
    document.body,
  );
}

/** What the menu reads once as it opens: the recent files and folders, and
 *  whether the window is in full screen. */
function useMenuOpening() {
  const [recents, setRecents] = useState<RecentLists>(NO_RECENTS);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (!hasAppMenu) return;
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
    if (!hasAppMenu || !canToggleFullscreen) return;
    let alive = true;
    try {
      void thisWindow()
        .isFullscreen()
        .then((on) => {
          if (alive) setFullscreen(on === true);
        })
        .catch(() => {});
    } catch {
      // No window to ask (a test, the dev shim): Full Screen shows off.
    }
    return () => {
      alive = false;
    };
  }, []);

  return { recents, fullscreen };
}
