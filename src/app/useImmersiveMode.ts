import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { canToggleFullscreen } from "../platform/capabilities";
import { thisWindow } from "../platform/this-window";
import { appDrawsWindowFrame } from "../platform/window-chrome";
import { IMMERSIVE_MODE_EVENT, TOGGLE_IMMERSIVE_EVENT } from "../utils/events";
import { isImeKeydown } from "../utils/ime";

/** How long to wait for a resize to settle before reading the window back,
 * so an OS shortcut that left full screen takes the chrome with it. */
const SETTLE_MS = 200;

/**
 * Immersive mode: the whole screen for the page. The window goes full screen
 * where it can, and the chrome steps back to a quiet row along the window's
 * top edge (modes.css). `Esc`, the bar's own button or the shortcut leaves
 * it, and so does leaving full screen by any other means. Where there is no
 * window to resize - the phone, a browser tab - the chrome still steps back,
 * which is the part that matters.
 *
 * One for this window, and not kept: a window opened in full screen starts
 * there, and nothing else does.
 */
export function useImmersiveMode() {
  const [immersive, setImmersive] = useState(false);
  // Whether this mode is the reason the window is full screen: leaving must
  // give back the windowed state, and only if it took the window over.
  const tookFullScreen = useRef(false);
  const desired = useRef(false);
  const generation = useRef(0);
  const queue = useRef(Promise.resolve());

  const applyFullScreen = useCallback(async (on: boolean, request: number) => {
    if (!canToggleFullscreen) return;
    const win = thisWindow();
    try {
      const full = await win.isFullscreen();
      if (request !== generation.current || desired.current !== on) return;
      if (on) {
        if (full) return;
        tookFullScreen.current = true;
        await win.setFullscreen(true);
      } else if (tookFullScreen.current) {
        tookFullScreen.current = false;
        await win.setFullscreen(false);
      }
    } catch {
      // No backend (the browser build): the chrome alone steps back.
    }
  }, []);

  const setMode = useCallback(
    (on: boolean) => {
      desired.current = on;
      setImmersive(on);
      const request = ++generation.current;
      queue.current = queue.current
        .then(() => applyFullScreen(on, request))
        .catch(() => {});
    },
    [applyFullScreen],
  );
  const toggleImmersive = useCallback(
    () => setMode(!immersive),
    [immersive, setMode],
  );
  // The menu and the palette reach the window in front through an event, so
  // neither has to hold the state.
  const latest = useRef(immersive);
  latest.current = immersive;
  useEffect(() => {
    const onToggle = () => setMode(!latest.current);
    window.addEventListener(TOGGLE_IMMERSIVE_EVENT, onToggle);
    return () => window.removeEventListener(TOGGLE_IMMERSIVE_EVENT, onToggle);
  }, [setMode]);

  // Before paint: the page grows in the same frame the class lands, so the
  // text never jumps twice.
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("immersive", immersive);
  }, [immersive]);
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent(IMMERSIVE_MODE_EVENT, { detail: immersive }),
    );
  }, [immersive]);

  // A window opened in full screen (a tab torn off an immersive one) is in
  // it already; only where the app draws the frame is that ours to read as
  // immersive, since a Mac's full screen is the system's own gesture.
  useEffect(() => {
    if (!appDrawsWindowFrame || !canToggleFullscreen) return;
    let alive = true;
    const request = generation.current;
    void thisWindow()
      .isFullscreen()
      .then((on) => {
        if (
          on === true &&
          alive &&
          request === generation.current &&
          !desired.current
        ) {
          desired.current = true;
          setImmersive(true);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Left full screen some other way (a window manager shortcut, a display
  // change): the chrome comes back with it. Windows and Linux send no
  // fullscreen event, so the size is read once the window settles.
  useEffect(() => {
    if (!immersive || !canToggleFullscreen) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      void thisWindow()
        .isFullscreen()
        .then((on) => {
          if (!alive || on) return;
          tookFullScreen.current = false;
          setMode(false);
        })
        .catch(() => {});
    };
    let stop: (() => void) | undefined;
    void thisWindow()
      .onResized(() => {
        clearTimeout(timer);
        timer = setTimeout(check, SETTLE_MS);
      })
      .then((unlisten) => {
        if (alive) stop = unlisten;
        else unlisten();
      })
      .catch(() => {});
    return () => {
      alive = false;
      clearTimeout(timer);
      stop?.();
    };
  }, [immersive, setMode]);

  useEffect(() => {
    if (!immersive) return;
    // The same bargain as zen mode: whatever Escape closes first keeps it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || isImeKeydown(e)) return;
      if (
        document.querySelector(
          ':is([role="dialog"], [role="menu"], .inline-chat, .find-replace-bar, .context-menu):not([data-state="closing"] *, [data-state="closing"])',
        )
      )
        return;
      setMode(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [immersive, setMode]);

  return { immersive, setImmersive: setMode, toggleImmersive };
}
