import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

export interface WindowSlice {
  /** First visible index rendered (inclusive). */
  start: number;
  /** Last visible index rendered (exclusive). */
  end: number;
  padTop: number;
  padBottom: number;
  rowHeight: number;
  /** Scrolls so `index` is inside the viewport, and brings its row into the slice. */
  reveal: (index: number) => void;
}

const NEAREST_SCROLL = () =>
  document.querySelector<HTMLElement>(".sidebar-body");

/**
 * Fixed-height list windowing for a tall flat list rendered inside a
 * scrolling container: only `~viewport/rowHeight + 2 * overscan` rows are
 * mounted, with spacers keeping the scrollbar's size unchanged. Below
 * `enabled` (`count` small) the slice covers every row and adds no spacers.
 */
export function useWindowedRows({
  count,
  enabled,
  rowHeight = 30,
  overscan = 50,
  scrollerRef,
}: {
  count: number;
  enabled: boolean;
  rowHeight?: number;
  overscan?: number;
  scrollerRef?: RefObject<HTMLElement | null>;
}): WindowSlice {
  const [view, setView] = useState({ top: 0, height: 600 });
  const measured = useRef(rowHeight);

  useEffect(() => {
    if (!enabled) return;
    const scroller = scrollerRef?.current ?? NEAREST_SCROLL();
    if (!scroller) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Measure real row height when available so custom zooms fit.
        const sample = document.querySelector<HTMLElement>(
          '.file-tree [data-windowed-row="true"]',
        );
        const h = sample?.getBoundingClientRect().height;
        if (h && Math.abs(h - measured.current) > 0.5) measured.current = h;
        setView({
          top: scroller.scrollTop,
          height: scroller.clientHeight || 600,
        });
      });
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    const resize =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    resize?.observe(scroller);
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", update);
      resize?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [enabled, scrollerRef]);

  const reveal = useCallback(
    (index: number) => {
      const scroller = scrollerRef?.current ?? NEAREST_SCROLL();
      if (!scroller) return;
      const rh = measured.current;
      const top = index * rh;
      const bottom = top + rh;
      if (top < scroller.scrollTop) scroller.scrollTop = top;
      else if (bottom > scroller.scrollTop + scroller.clientHeight)
        scroller.scrollTop = bottom - scroller.clientHeight;
      setView({ top: scroller.scrollTop, height: scroller.clientHeight });
    },
    [scrollerRef],
  );

  if (!enabled || count === 0) {
    return { start: 0, end: count, padTop: 0, padBottom: 0, rowHeight, reveal };
  }
  const rh = measured.current;
  const visible = Math.ceil(view.height / rh);
  const span = visible + overscan * 2;
  const start = Math.min(
    Math.max(0, count - span),
    Math.max(0, Math.floor(view.top / rh) - overscan),
  );
  const end = Math.min(count, start + span);
  return {
    start,
    end,
    padTop: start * rh,
    padBottom: Math.max(0, count - end) * rh,
    rowHeight: rh,
    reveal,
  };
}
