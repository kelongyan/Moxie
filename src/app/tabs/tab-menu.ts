import { copyPathItem } from "../../clipboard/copy-path";
import { canUseWindows } from "../../platform/capabilities";
import { openBeside, splitEditor } from "../split/split-layout";
import type { ContextMenuItem } from "../../ui/ContextMenu";
import type { Strings } from "../../i18n/strings";

/**
 * What a tab's right-click menu holds, shared by the bar in the window's top
 * row and by the bars of a pane split, so the two can't drift apart.
 */
export interface TabMenuSource {
  t: Strings;
  /** A phone's column only stacks. */
  phone: boolean;
  /** The window is already split into panes. */
  split: boolean;
  activeTabId: string;
  /** The bar's own tabs, in order: the menu closes around the chosen one. */
  tabIds: string[];
  pathOf: (id: string) => string | null | undefined;
  readOnlyOf: (id: string) => boolean;
  onToggleReadOnly: (id: string) => void;
  onClose: (id: string) => void;
  /** The window's tabs leave for a window of their own, where the platform
   *  allows it (`canUseWindows`). */
  onMoveToNewWindow: (id: string) => void;
  /** Closes every saved tab of a group; one with changes stays. */
  closeSaved: (ids: string[]) => void;
}

export function tabMenuItems(
  o: TabMenuSource,
  id: string,
): (ContextMenuItem | "separator")[] {
  const { t, phone, split, activeTabId, tabIds } = o;
  const path = o.pathOf(id);
  const at = tabIds.indexOf(id);
  const groups: [string, string[]][] = [
    [t.closeOtherTabs, tabIds.filter((tabId) => tabId !== id)],
    [t.closeTabsToLeft, tabIds.slice(0, at)],
    [t.closeTabsToRight, tabIds.slice(at + 1)],
  ];
  return [
    {
      label: phone ? t.menuSplitDown : t.openBeside,
      // The tab in front splits with its neighbour; another one opens
      // beside it.
      onSelect: () =>
        id === activeTabId && !split
          ? splitEditor(phone ? "column" : "row")
          : openBeside(id, activeTabId, phone ? "bottom" : "right"),
    },
    ...(canUseWindows
      ? [{ label: t.moveToNewWindow, onSelect: () => o.onMoveToNewWindow(id) }]
      : []),
    ...(path ? [copyPathItem(t, path)] : []),
    {
      label: t.menuToggleReadOnly,
      checked: o.readOnlyOf(id),
      onSelect: () => o.onToggleReadOnly(id),
    },
    "separator",
    { label: t.menuCloseTab, onSelect: () => o.onClose(id) },
    ...groups
      .filter(([, closing]) => closing.length > 0)
      .map(([label, closing]): ContextMenuItem => ({
        label,
        onSelect: () => o.closeSaved(closing),
      })),
  ];
}

/** What the bar's icon-only buttons' tooltips and a screen reader say. */
export function tabBarLabels(t: Strings) {
  return {
    tabs: t.menuDocuments,
    close: t.menuCloseTab,
    add: t.menuNewTab,
    unsaved: t.unsavedIndicator,
  };
}
