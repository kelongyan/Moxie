import { useEffect, useRef } from "react";
import { CheckIcon, ChevronIcon } from "../../ui/icons";
import { formatCombo } from "../../utils/shortcuts";
import type { MenuEntry, MenuNode } from "./app-menu-model";
import type { MoreGroup } from "./more-menu-model";
import {
  moreRowId,
  splitLabelMatch,
  type MoreNavRow,
  type MoreSearchItem,
} from "./more-menu-search";

/**
 * The menu's list: one scrollable column of groups in place, or flat matches
 * while searching. Rows never take focus from the search box; the active row
 * is the one `aria-activedescendant` points at.
 */
export function MoreList({
  groups,
  matches,
  searching,
  query,
  navIndex,
  activeIndex,
  openSub,
  emptyLabel,
  onHoverIndex,
  onActivate,
}: {
  groups: MoreGroup[];
  matches: MoreSearchItem[];
  searching: boolean;
  query: string;
  navIndex: Map<string, number>;
  activeIndex: number | null;
  openSub: string | null;
  emptyLabel: string;
  onHoverIndex: (index: number) => void;
  onActivate: (row: MoreNavRow) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, query, openSub]);

  return (
    <div
      id="more-menu-list"
      ref={listRef}
      className="more-menu-list"
      role="menu"
    >
      {searching ? (
        matches.length === 0 ? (
          <div className="more-menu-empty">{emptyLabel}</div>
        ) : (
          <SearchRows
            matches={matches}
            query={query}
            navIndex={navIndex}
            activeIndex={activeIndex}
            onHoverIndex={onHoverIndex}
            onActivate={onActivate}
          />
        )
      ) : (
        <GroupRows
          groups={groups}
          query={query}
          navIndex={navIndex}
          activeIndex={activeIndex}
          openSub={openSub}
          onHoverIndex={onHoverIndex}
          onActivate={onActivate}
        />
      )}
    </div>
  );
}

function SearchRows({
  matches,
  query,
  navIndex,
  activeIndex,
  onHoverIndex,
  onActivate,
}: {
  matches: MoreSearchItem[];
  query: string;
  navIndex: Map<string, number>;
  activeIndex: number | null;
  onHoverIndex: (index: number) => void;
  onActivate: (row: MoreNavRow) => void;
}) {
  // Every row of a list that holds checks keeps the trailing slot, so the
  // shortcuts stay in one line whether a mark is showing or not.
  const checkColumn = matches.some((item) => item.entry.checked !== undefined);
  return (
    <>
      {matches.map((item, i) => {
        const key = `s:${i}`;
        const index = navIndex.get(key);
        return (
          <MoreRow
            key={key}
            entry={item.entry}
            path={item.path}
            query={query}
            select
            checkColumn={checkColumn}
            navIndex={index}
            active={
              index !== undefined &&
              activeIndex !== null &&
              index === activeIndex
            }
            onHoverIndex={onHoverIndex}
            onActivate={() =>
              onActivate({ kind: "action", key, entry: item.entry, depth: 0 })
            }
          />
        );
      })}
    </>
  );
}

function GroupRows({
  groups,
  query,
  navIndex,
  activeIndex,
  openSub,
  onHoverIndex,
  onActivate,
}: {
  groups: MoreGroup[];
  query: string;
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
                query={query}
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
  query,
  openSub,
  navIndex,
  activeIndex,
  checkColumn,
  onHoverIndex,
  onActivate,
}: {
  node: MenuNode;
  rowKey: string;
  query: string;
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
          query={query}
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
                  query={query}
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
      query={query}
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
  path,
  query,
  select = false,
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
  path?: string;
  query: string;
  /** Search results are a list typed into: the keys' row is selected. In
   *  the groups a row under the pointer or keys is hovered. */
  select?: boolean;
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
      }${active ? (select ? " is-active" : " is-hovered") : ""}`}
      onMouseEnter={() => {
        if (navIndex !== undefined) onHoverIndex(navIndex);
      }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onActivate}
    >
      <span className="more-menu-label">
        <Label text={entry.label} query={query} />
      </span>
      {path && <span className="more-menu-path">{path}</span>}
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

function Label({ text, query }: { text: string; query: string }) {
  const parts = splitLabelMatch(text, query);
  if (!parts) return <>{text}</>;
  return (
    <>
      {parts[0]}
      <span className="more-menu-match">{parts[1]}</span>
      {parts[2]}
    </>
  );
}
