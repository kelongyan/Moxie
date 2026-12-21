import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMenuAim } from "../../ui/menu-aim";
import { CheckIcon, ChevronIcon } from "../../ui/icons";
import { formatCombo } from "../../utils/shortcuts";
import { runMenuAction } from "./app-menu-actions";
import type { MenuEntry, MenuNode } from "./app-menu-model";
import "./app-menu.css";

/**
 * The menu's list and rows: a panel of rows, each of which may open a
 * flyout beside it. Shared by the app menu (the native menu bar's stand-in)
 * and the window bar's overflow menu, so both look and behave alike.
 */

/**
 * A row with the group it belongs to. The overflow menu names its groups;
 * the app menu does not, so it leaves this out.
 */
export type GroupedEntry = MenuEntry & { group?: string };

/** The group a row names, if it names one. */
function groupOf(node: MenuNode): string | undefined {
  if (node === "separator") return undefined;
  return (node as GroupedEntry).group;
}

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
  className,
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
  /** The list's own class, for a panel of its own look. */
  className?: string;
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
    // A flyout is hidden for a frame while it measures, and a hidden element
    // can't take focus, so wait two frames.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => focusItem(listRef.current, 0));
    });
    return () => cancelAnimationFrame(frame);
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
    }
  }

  // A list with an on/off item gives every row the trailing check column,
  // so the shortcut hints stay in one line whether a mark is showing or not.
  const checkColumn = items.some(
    (item) => item !== "separator" && item.checked !== undefined,
  );

  // The group the last row named, so a heading is drawn only when the
  // group changes.
  let lastGroup: string | undefined;

  return (
    <div
      ref={listRef}
      className={`app-menu-list${nested ? "" : " floating-surface"}${
        className ? ` ${className}` : ""
      }`}
      role="menu"
      onKeyDown={onKeyDown}
      onMouseMove={aim.move}
    >
      {items.map((item, i) => {
        // A row that names its group gets the group's heading above it, the
        // first time the group appears.
        const group = groupOf(item);
        const heading =
          group && group !== lastGroup ? (
            <div key={`h${i}`} className="app-menu-heading">
              {group}
            </div>
          ) : null;
        if (group) lastGroup = group;
        if (item === "separator")
          return (
            <div key={i} className="app-menu-separator" role="separator" />
          );
        return (
          <Fragment key={i}>
            {heading}
            <MenuRow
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
          </Fragment>
        );
      })}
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
    runMenuAction(item.action);
    onDismiss();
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

  useEffect(() => {
    const panel = ref.current;
    const row = anchor.current;
    if (!panel || !row) return;
    const rowBox = row.getBoundingClientRect();
    const panelBox = panel.getBoundingClientRect();
    const margin = 6;

    // Beside the list, a small gap from its edge, never over it.
    const list = (row.closest(".app-menu-list") ?? row).getBoundingClientRect();
    const gap = 4;
    let left = list.right + gap;
    if (left + panelBox.width > window.innerWidth - margin) {
      left = Math.max(margin, list.left - gap - panelBox.width);
    }
    let top = rowBox.top - 5;
    if (top + panelBox.height > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - margin - panelBox.height);
    }
    setPos({ left, top });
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
