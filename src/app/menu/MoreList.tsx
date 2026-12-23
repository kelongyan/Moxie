import { useEffect, useRef, type KeyboardEvent } from "react";
import { CheckIcon, ChevronIcon } from "../../ui/icons";
import { formatCombo } from "../../utils/shortcuts";
import type { MenuEntry, MenuNode } from "./app-menu-model";
import type { MoreGroup } from "./more-menu-model";
import { moreRowId, type MoreNavRow } from "./more-menu-nav";

/**
 * The menu's list: one scrollable column of groups. Rows never take focus
 * from the list; the active row is the one `aria-activedescendant` points at.
 */
export function MoreList({
  groups,
  navIndex,
  activeIndex,
  activeId,
  openSub,
  onHoverIndex,
  onActivate,
  onKeyDown,
}: {
  groups: MoreGroup[];
  navIndex: Map<string, number>;
  activeIndex: number | null;
  activeId: string | undefined;
  openSub: string | null;
  onHoverIndex: (index: number) => void;
  onActivate: (row: MoreNavRow) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, openSub]);
  useEffect(() => {
    listRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      ref={listRef}
      className="more-menu-list"
      role="menu"
      tabIndex={-1}
      aria-activedescendant={activeId}
      onKeyDown={onKeyDown}
    >
      <GroupRows
        groups={groups}
        navIndex={navIndex}
        activeIndex={activeIndex}
        openSub={openSub}
        onHoverIndex={onHoverIndex}
        onActivate={onActivate}
      />
    </div>
  );
}

function GroupRows({
  groups,
  navIndex,
  activeIndex,
  openSub,
  onHoverIndex,
  onActivate,
}: {
  groups: MoreGroup[];
  navIndex: Map<string, number>;
  activeIndex: number | null;
  openSub: string | null;
  onHoverIndex: (index: number) => void;
  onActivate: (row: MoreNavRow) => void;
}) {
  return (
    <>
      {groups.map((group, gi) => {
        const checkColumn = group.rows.some(
          (node) =>
            node !== "separator" && !node.submenu && node.checked !== undefined,
        );
        return (
          <div
            className="more-menu-group"
            key={group.label}
            role="group"
            aria-label={group.label}
          >
            <div className="app-menu-heading" aria-hidden="true">
              {group.label}
            </div>
            {group.rows.map((node, ri) => (
              <GroupNode
                key={`${gi}:${ri}`}
                node={node}
                rowKey={`${gi}:${ri}`}
                openSub={openSub}
                navIndex={navIndex}
                activeIndex={activeIndex}
                checkColumn={checkColumn}
                onHoverIndex={onHoverIndex}
                onActivate={onActivate}
              />
            ))}
          </div>
        );
      })}
    </>
  );
}

function GroupNode({
  node,
  rowKey,
  openSub,
  navIndex,
  activeIndex,
  checkColumn,
  onHoverIndex,
  onActivate,
}: {
  node: MenuNode;
  rowKey: string;
  openSub: string | null;
  navIndex: Map<string, number>;
  activeIndex: number | null;
  checkColumn: boolean;
  onHoverIndex: (index: number) => void;
  onActivate: (row: MoreNavRow) => void;
}) {
  if (node === "separator") {
    return <div className="app-menu-separator" role="separator" />;
  }
  if (node.submenu) {
    const open = openSub === rowKey;
    const index = navIndex.get(rowKey);
    const subCheck = node.submenu.some(
      (child) => child !== "separator" && child.checked !== undefined,
    );
    return (
      <>
        <MoreRow
          entry={node}
          toggle
          open={open}
          checkColumn={false}
          navIndex={index}
          active={
            index !== undefined && activeIndex !== null && index === activeIndex
          }
          onHoverIndex={onHoverIndex}
          onActivate={() =>
            onActivate({ kind: "toggle", key: rowKey, entry: node, open })
          }
        />
        {open && (
          <div className="more-menu-sub">
            {node.submenu.map((child, ci) => {
              if (child === "separator") {
                return (
                  <div
                    key={`sep-${ci}`}
                    className="app-menu-separator"
                    role="separator"
                  />
                );
              }
              const childKey = `${rowKey}:${ci}`;
              const childIndex = navIndex.get(childKey);
              return (
                <MoreRow
                  key={childKey}
                  entry={child}
                  checkColumn={subCheck}
                  navIndex={childIndex}
                  active={
                    childIndex !== undefined &&
                    activeIndex !== null &&
                    childIndex === activeIndex
                  }
                  depth={1}
                  onHoverIndex={onHoverIndex}
                  onActivate={() =>
                    onActivate({
                      kind: "action",
                      key: childKey,
                      entry: child,
                      depth: 1,
                    })
                  }
                />
              );
            })}
          </div>
        )}
      </>
    );
  }
  const index = navIndex.get(rowKey);
  return (
    <MoreRow
      entry={node}
      checkColumn={checkColumn}
      navIndex={index}
      active={
        index !== undefined && activeIndex !== null && index === activeIndex
      }
      onHoverIndex={onHoverIndex}
      onActivate={() =>
        onActivate({ kind: "action", key: rowKey, entry: node, depth: 0 })
      }
    />
  );
}

function MoreRow({
  entry,
  toggle = false,
  open = false,
  checkColumn,
  navIndex,
  active,
  depth = 0,
  onHoverIndex,
  onActivate,
}: {
  entry: MenuEntry;
  toggle?: boolean;
  open?: boolean;
  checkColumn: boolean;
  navIndex: number | undefined;
  active: boolean;
  depth?: number;
  onHoverIndex: (index: number) => void;
  onActivate: () => void;
}) {
  const hasSubmenu = toggle || !!entry.submenu;
  return (
    <button
      type="button"
      id={navIndex !== undefined ? moreRowId(navIndex) : undefined}
      role={entry.checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={entry.checked}
      aria-expanded={hasSubmenu ? open : undefined}
      data-active={active ? "true" : undefined}
      tabIndex={-1}
      disabled={entry.disabled}
      title={entry.title}
      className={`app-menu-item more-menu-item${
        depth > 0 ? " more-menu-item-sub" : ""
      }${active ? " is-hovered" : ""}`}
      onMouseEnter={() => {
        if (navIndex !== undefined) onHoverIndex(navIndex);
      }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onActivate}
    >
      <span className="more-menu-label">{entry.label}</span>
      {entry.accel && (
        <span className="more-menu-accel">{formatCombo(entry.accel)}</span>
      )}
      {checkColumn && !hasSubmenu && (
        <span className="more-menu-check" aria-hidden="true">
          {entry.checked && <CheckIcon />}
        </span>
      )}
      {hasSubmenu && (
        <ChevronIcon
          className={`more-menu-chevron${open ? " more-menu-chevron-open" : ""}`}
        />
      )}
    </button>
  );
}
