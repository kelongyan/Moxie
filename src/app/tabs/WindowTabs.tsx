import { TabBar } from "./TabBar";
import { tabBarLabels, tabMenuItems } from "./tab-menu";
import { pullTab } from "../split/split-drop";
import {
  canDragTabsBetweenWindows,
  canUseWindows,
} from "../../platform/capabilities";
import { tabIsDirty, tabTitle, type DocTab } from "../../document/doc-tabs";
import { tabReadOnly } from "../../document/read-only";
import { usePhoneLayout } from "../../ui/usePhoneLayout";
import type { ComponentProps } from "react";
import type { Strings } from "../../i18n/strings";

type PreviewTab = ComponentProps<typeof TabBar>["previewTab"];

/**
 * The window's documents as pills in its one top row, the way Blue Editor
 * carries them: the row is the tab bar, so the page starts right under it.
 *
 * App.tsx decides when to show it: while the window holds one column of
 * documents. A pane split gives every pane its own bar below (MainPane.tsx),
 * and the row keeps the title instead of naming the same documents twice.
 */
export function WindowTabs({
  tabs,
  activeTabId,
  onActivate,
  onClose,
  onAdd,
  onDetach,
  onMoveToNewWindow,
  onToggleReadOnly,
  onReorder,
  onKeep,
  previewTab,
  t,
}: {
  tabs: DocTab[];
  activeTabId: string;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onAdd: () => void;
  onDetach: (id: string) => void;
  onMoveToNewWindow: (id: string) => void;
  onToggleReadOnly: (id: string) => void;
  onReorder: (id: string, index: number) => void;
  onKeep: (id: string) => void;
  previewTab: PreviewTab;
  t: Strings;
}) {
  const phone = usePhoneLayout();
  const ids = tabs.map((tab) => tab.id);
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  // The saved tabs close; one with unsaved changes stays, its dot showing,
  // rather than a prompt for each.
  const closeSaved = (list: string[]) => {
    for (const id of list) {
      const tab = byId.get(id);
      if (tab && !tabIsDirty(tab)) onClose(id);
    }
  };
  return (
    <TabBar
      className="window-bar-tabs"
      dragRegion
      tabs={tabs.map((tab) => ({
        id: tab.id,
        title: tabTitle(tab, t),
        dirty: tabIsDirty(tab),
        preview: tab.preview,
      }))}
      activeTabId={activeTabId}
      onActivate={onActivate}
      onClose={onClose}
      onAdd={onAdd}
      // Pulled over the documents it splits; out of the window it tears
      // off where the platform gives global cursor positions.
      onPullOut={(id, title) =>
        pullTab(id, title, {
          tabIds: ids,
          activate: onActivate,
          detach: canDragTabsBetweenWindows ? onDetach : undefined,
          releaseOutside:
            canUseWindows && !canDragTabsBetweenWindows
              ? onMoveToNewWindow
              : undefined,
        })
      }
      onReorder={onReorder}
      onKeep={onKeep}
      previewTab={previewTab}
      menuFor={(id) =>
        tabMenuItems(
          {
            t,
            phone,
            split: false,
            activeTabId,
            tabIds: ids,
            pathOf: (tabId) => byId.get(tabId)?.path,
            readOnlyOf: (tabId) => {
              const tab = byId.get(tabId);
              return !!tab && tabReadOnly(tab);
            },
            onToggleReadOnly,
            onClose,
            onMoveToNewWindow,
            closeSaved,
          },
          id,
        )
      }
      labels={tabBarLabels(t)}
    />
  );
}
