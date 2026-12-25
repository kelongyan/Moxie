import { useSyncExternalStore } from "react";

function currentScale(): number {
  if (
    typeof document !== "undefined" &&
    document.documentElement.dataset.windowChrome === "mobile"
  )
    return 1;
  if (typeof document === "undefined") return 1;
  return (
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--ui-text-scale",
      ),
    ) || 1
  );
}

/** The interface's scale now, as `--chrome-scale` has it: Interface Scale
 *  (`uiTextScale`) alone — window width never enlarges the interface. */
export function chromeScaleAt(): number {
  return currentScale();
}

/** `n` interface pixels as drawn now: a size set from script grows with
 *  the interface as the stylesheets' lengths do. */
export function scaledPx(n: number): number {
  return n * currentScale();
}

const SCALE_EVENT = "moxie:chrome-scale-changed";
const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

function subscribeChromeScale(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  listeners.add(onChange);
  if (!observer) {
    observer = new MutationObserver(() =>
      window.dispatchEvent(new CustomEvent(SCALE_EVENT)),
    );
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "data-window-chrome"],
    });
  }
  window.addEventListener(SCALE_EVENT, onChange);
  return () => {
    window.removeEventListener(SCALE_EVENT, onChange);
    listeners.delete(onChange);
    if (listeners.size === 0 && observer) {
      observer.disconnect();
      observer = null;
    }
  };
}

/** `chromeScaleAt()` in React: re-renders when Interface Scale changes. */
export function useChromeScale(): number {
  return useSyncExternalStore(subscribeChromeScale, currentScale, () => 1);
}
