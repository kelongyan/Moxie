import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { scaledPx } from "../../ui/chrome-scale";
import { useMenuAim } from "../../ui/menu-aim";
import { CheckIcon, ChevronIcon } from "../../ui/icons";
import { formatCombo } from "../../utils/shortcuts";
import { runMenuAction } from "./app-menu-actions";
import { prewarmForMenuEntry } from "./menu-prewarm";
import type { MenuEntry, MenuNode } from "./app-menu-model";
import "./app-menu.css";

/**
 * The app menu's list and rows: one compact column, each row with a submenu
 * opening a flyout beside it, as in upstream Textus.
 */

/** For the flyouts' timing, read in event handlers only. */
const clock = () => performance.now();

/** Focuses the nth enabled item of a list, wrapping at both ends. */
function focusItem(list: HTMLElement | null, index: number) {
  if (!list) return;
  // `:scope >` keeps an open flyout's items out of the parent's arrow-key
  // walk - they are DOM children of the row they hang off.
  const rows = Array.from(
    list.querySelectorAll<HTMLButtonElement>(
      ":scope > .app-menu-row > .app-menu-item:not(:disabled)",
    ),
  );
  if (rows.length === 0) return;
  rows[(index + rows.length) % rows.length]?.focus();
}

export function MenuList({
  items,
  onDismiss,
  onLeave,
  autoFocus = false,
  inline = false,
  nested = false,
}: {
  items: MenuNode[];
  /** Submenus open in place under their row, as on iOS, not beside it. */
  inline?: boolean;
  /** Opened in place inside another list: no surface of its own. */
  nested?: boolean;
  /** Close the whole menu - an item was chosen, or Escape. */
  onDismiss: () => void;
  /** Close just this submenu and hand focus back to the row it hangs off. */
  onLeave?: () => void;
  autoFocus?: boolean;
}) {
  // One open flyout per level, by row index.
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Moving from one submenu straight to the next swaps them without the
  // slide, as macOS does.
  const lastFlyout = useRef(-Infinity);
  const [instantFlyout, setInstantFlyout] = useState(false);
  const showFlyout = (index: number | null) => {
    if (index === openIndex) return;
    const now = clock();
    if (openIndex !== null) lastFlyout.current = now;
    setInstantFlyout(index !== null && now - lastFlyout.current < 400);
    setOpenIndex(index);
  };
  // A pointer on its way to the open flyout leaves it open (menu-aim.ts).
  const aim = useMenuAim<number>(
    showFlyout,
    () => listRef.current,
    () =>
      listRef.current?.querySelector<HTMLElement>(
        ":scope > .app-menu-row > .app-menu-flyout",
      ) ?? null,
  );

  useEffect(() => {
    if (!autoFocus) return;
    let frame = 0;
    let tries = 0;
    const focusWhenVisible = () => {
      const list = listRef.current;
      if (!list) return;
      // A flyout is hidden until its layout effect has measured it, and a
      // hidden element can't take focus.
      if (getComputedStyle(list).visibility === "hidden") {
        if (++tries < 12) frame = requestAnimationFrame(focusWhenVisible);
        return;
      }
      focusItem(list, 0);
    };
    frame = requestAnimationFrame(focusWhenVisible);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [autoFocus]);

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const rows = listRef.current?.querySelectorAll<HTMLButtonElement>(
      ":scope > .app-menu-row > .app-menu-item:not(:disabled)",
    );
    const current = Array.from(rows ?? []).indexOf(
      document.activeElement as HTMLButtonElement,
    );
    // Every branch stops propagation: with a flyout open both lists are on
    // the same bubble path, and the parent would move its own focus too.
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      focusItem(listRef.current, current + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "ArrowLeft" && onLeave) {
      e.preventDefault();
      e.stopPropagation();
      onLeave();
    } else if (e.key === "Escape" && onLeave) {
      e.preventDefault();
      e.stopPropagation();
      onLeave();
    }
  }

  // A list with an on/off item gives every row the trailing check column,
  // so the shortcut hints stay in one line whether a mark is showing or not.
  const checkColumn = items.some(
    (item) => item !== "separator" && item.checked !== undefined,
  );

  return (
    <div
      ref={listRef}
      className={`app-menu-list${nested ? "" : " floating-surface"}`}
      role="menu"
      onKeyDown={onKeyDown}
      onMouseMove={aim.move}
    >
      {items.map((item, i) =>
        item === "separator" ? (
          <div key={i} className="app-menu-separator" role="separator" />
        ) : (
          <MenuRow
            key={i}
            item={item}
            checkColumn={checkColumn}
            open={openIndex === i}
            instantFlyout={instantFlyout}
            inline={inline}
            // Hovering a row with no submenu closes the open one.
            onHover={() => aim.hover(item.submenu ? i : null)}
            onEnterFlyout={aim.hold}
            // The keyboard's choice; a hover still pending doesn't undo it.
            onOpenSubmenu={() => {
              aim.hold();
              showFlyout(i);
            }}
            onCloseSubmenu={() => {
              aim.hold();
              showFlyout(null);
            }}
            onDismiss={onDismiss}
          />
        ),
      )}
    </div>
  );
}

function MenuRow({
  item,
  checkColumn,
  open,
  instantFlyout,
  inline,
  onHover,
  onEnterFlyout,
  onOpenSubmenu,
  onCloseSubmenu,
  onDismiss,
}: {
  item: MenuEntry;
  /** Keep the trailing check column, marked or empty. */
  checkColumn: boolean;
  open: boolean;
  /** Its flyout appears without sliding. */
  instantFlyout: boolean;
  inline: boolean;
  onHover: () => void;
  /** The pointer reached its flyout. */
  onEnterFlyout: () => void;
  onOpenSubmenu: () => void;
  onCloseSubmenu: () => void;
  onDismiss: () => void;
}) {
  const rowRef = useRef<HTMLButtonElement>(null);
  const hasSubmenu = !!item.submenu;
  // Set only when the submenu was opened from the keyboard, so a mouse
  // hover doesn't yank focus off whatever the user was typing into.
  const [focusSubmenu, setFocusSubmenu] = useState(false);

  function activate() {
    if (item.disabled) return;
    if (hasSubmenu) {
      if (inline && open) return onCloseSubmenu();
      setFocusSubmenu(true);
      onOpenSubmenu();
      return;
    }
    if (!item.action) return;
    onDismiss();
    runMenuAction(item.action);
  }

  return (
    // role="none" because a menu's children must be menuitems; this box
    // exists only to anchor the flyout.
    <div className="app-menu-row" role="none">
      <button
        ref={rowRef}
        type="button"
        role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
        aria-checked={item.checked}
        className="app-menu-item"
        title={item.title}
        disabled={item.disabled}
        aria-haspopup={hasSubmenu ? "menu" : undefined}
        aria-expanded={hasSubmenu ? open : undefined}
        onMouseEnter={() => {
          // The keyboard flag outlives the flyout; a later hover would
          // otherwise pull focus into the submenu.
          setFocusSubmenu(false);
          onHover();
          prewarmForMenuEntry(item);
        }}
        onClick={activate}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" && hasSubmenu) {
            e.preventDefault();
            e.stopPropagation();
            setFocusSubmenu(true);
            onOpenSubmenu();
          }
        }}
      >
        <span className="app-menu-label">{item.label}</span>
        {item.accel && (
          <span className="app-menu-accel">{formatCombo(item.accel)}</span>
        )}
        {/* One mark for every on/off item, always at the trailing edge. */}
        {checkColumn && !hasSubmenu && (
          <span className="app-menu-check" aria-hidden="true">
            {item.checked && <CheckIcon />}
          </span>
        )}
        {hasSubmenu && <ChevronIcon className="app-menu-chevron" />}
      </button>
      {hasSubmenu && open && inline && (
        <div className="app-menu-inline">
          <MenuList
            items={item.submenu ?? []}
            onDismiss={onDismiss}
            inline
            nested
          />
        </div>
      )}
      {hasSubmenu && open && !inline && (
        <Flyout
          anchor={rowRef}
          instant={instantFlyout}
          onMouseEnter={onEnterFlyout}
        >
          <MenuList
            items={item.submenu ?? []}
            onDismiss={onDismiss}
            autoFocus={focusSubmenu}
            onLeave={() => {
              setFocusSubmenu(false);
              onCloseSubmenu();
              rowRef.current?.focus();
            }}
          />
        </Flyout>
      )}
    </div>
  );
}

/** A submenu panel beside its row, measured after mount and nudged back
 *  inside the window when it would hang off an edge. */
function Flyout({
  anchor,
  instant,
  onMouseEnter,
  children,
}: {
  anchor: React.RefObject<HTMLButtonElement | null>;
  instant: boolean;
  onMouseEnter: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const panel = ref.current;
    const row = anchor.current;
    if (!panel || !row) return;
    const place = () => {
      const rowBox = row.getBoundingClientRect();
      const panelBox = panel.getBoundingClientRect();
      const margin = scaledPx(6);

      // Beside the list, a small gap from its edge, never over it.
      const list = (
        row.closest(".app-menu-list") ?? row
      ).getBoundingClientRect();
      const gap = scaledPx(4);
      let left = list.right + gap;
      if (left + panelBox.width > window.innerWidth - margin) {
        left = Math.max(margin, list.left - gap - panelBox.width);
      }
      let top = rowBox.top - scaledPx(5);
      if (top + panelBox.height > window.innerHeight - margin) {
        top = Math.max(margin, window.innerHeight - margin - panelBox.height);
      }
      setPos({ left, top });
    };
    place();
    const list = row.closest(".app-menu-list");
    list?.addEventListener("scroll", place);
    window.addEventListener("resize", place);
    return () => {
      list?.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
    };
  }, [anchor, children]);

  // On <body>, as the menu is: inside a submenu's panel, which moves as it
  // opens, a submenu of a submenu would be placed from that panel instead.
  return createPortal(
    <div
      ref={ref}
      className={`app-menu-flyout${instant ? " app-menu-flyout-instant" : ""}`}
      onMouseEnter={onMouseEnter}
      data-floating-menu=""
      // Painted only once measured.
      style={pos ?? { visibility: "hidden", left: 0, top: 0 }}
    >
      {children}
    </div>,
    document.body,
  );
}
