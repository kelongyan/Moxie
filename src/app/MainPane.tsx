import { useKeptLoaded } from "../utils/kept-loaded";
import { useStartupReady } from "../document/startup-state";
import { editorHeld } from "../document/editor-held";
import type { ReactNode } from "react";
import { Suspense, type ComponentProps, type CSSProperties } from "react";
import { usePhoneLayout } from "../ui/usePhoneLayout";
import { EditorPane } from "../document-view/EditorPane";
import {
  canDragTabsBetweenWindows,
  canUseWindows,
} from "../platform/capabilities";
import { lazyModule } from "../lazy/lazy-module";
import { lazyComponent } from "../lazy/lazy-component";
import { DocSourceEditor } from "../editor/modes/lazy-doc-source-editor";
import {
  showsStartPage,
  tabIsDirty,
  tabTitle,
  type DocTab,
} from "../document/doc-tabs";
import { tabReadOnly } from "../document/read-only";
import type { Strings } from "../i18n/strings";
import type { TourAi } from "../utils/events";
import type { AgentMode } from "../prefs/SettingsContext";
import { TabBar } from "./tabs/TabBar";
import { tabBarLabels, tabMenuItems } from "./tabs/tab-menu";
import { SplitDivider } from "./split/SplitDivider";
import { panesOf, splitGrid } from "./split/split-tree";
import "./split/split-panes.css";
import {
  focusPane,
  reorderInPane,
  type SplitLayout,
} from "./split/split-layout";
import { pullTab } from "./split/split-drop";

type TabBarProps = ComponentProps<typeof TabBar>;

// Its Markdown renderer loads when a tab first shows it, not with the window.
// Shown only when the user chose it, so kept out of the startup chunk.
const StartPage = lazyComponent(
  lazyModule("start-page", () => import("./StartPage")),
  (m) => m.StartPage,
);
const SplitView = lazyComponent(
  lazyModule("split-view", () => import("../editor/modes/SplitView")),
  (m) => m.SplitView,
);

/** Panes named in reading order, for tests and styles to find. */
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth"];

/** The document column: the tab bar over every open tab's editor. */

/** A document's editor out of sight ten minutes is let go, unless Moxie
 *  AI or undecided changes live in it, or it has no file to come back
 *  from; shown again, it opens at its text with its undo history. */
const EDITOR_HIDDEN_MS = 10 * 60_000;

function EditorKept({
  tabId,
  shown,
  children,
}: {
  tabId: string;
  shown: boolean;
  children: ReactNode;
}) {
  const loaded = useKeptLoaded("editor", shown, {
    hiddenMs: EDITOR_HIDDEN_MS,
    max: Infinity,
    hold: () => editorHeld(tabId),
  });
  return loaded ? children : null;
}

export function MainPane({
  tabs,
  activeTabId,
  showTabBar,
  tabsInBar,
  split,
  onActivate,
  onClose,
  onAdd,
  onDetach,
  onMoveToNewWindow,
  onToggleReadOnly,
  onReorder,
  onKeep,
  previewTab,
  onChange,
  typewriter,
  tour,
  t,
}: {
  tabs: DocTab[];
  activeTabId: string;
  showTabBar: boolean;
  /** The window's top row carries its tabs, so this column shows no bar of
   *  its own until it splits into panes. */
  tabsInBar: boolean;
  /** The pane split as the window's tabs stand (useWindowDocuments). */
  split: SplitLayout | null;
  onActivate: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onAdd: () => void;
  /** A tab pulled out of the window leaves for a window of its own (macOS). */
  onDetach: (tabId: string) => void;
  onMoveToNewWindow: (tabId: string) => void;
  onToggleReadOnly: (tabId: string) => void;
  onReorder: (tabId: string, index: number) => void;
  /** A preview tab kept. */
  onKeep: (tabId: string) => void;
  previewTab: TabBarProps["previewTab"];
  onChange: (tabId: string, markdown: string) => void;
  typewriter: boolean;
  /** The tour's practice tab, its AI and the AI panel mode its lesson
   *  needs, while the tour runs; else null. */
  tour: { tabId: string; ai: TourAi; mode: AgentMode | null } | null;
  t: Strings;
}) {
  const phone = usePhoneLayout();
  const startupReady = useStartupReady();
  const grid = split && splitGrid(split.root);
  const panes = split ? panesOf(split.root) : [];
  // Each pane shows its tab in front; its place in reading order names it.
  const shownIn = new Map(
    panes.flatMap((p, i) =>
      p.front ? [[p.front, { id: p.id, name: ORDINALS[i] ?? `${i + 1}` }]] : [],
    ),
  );
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  // The saved tabs close; one with unsaved changes stays, its dot showing,
  // rather than a prompt for each.
  const closeSaved = (list: DocTab[]) => {
    for (const tab of list) if (!tabIsDirty(tab)) onClose(tab.id);
  };
  // The same menu the window's top row offers, read against this bar's tabs.
  const menuFor = (list: DocTab[]) => (id: string) =>
    tabMenuItems(
      {
        t,
        phone,
        split: !!split,
        activeTabId,
        tabIds: list.map((tab) => tab.id),
        pathOf: (tabId) => byId.get(tabId)?.path,
        readOnlyOf: (tabId) => {
          const tab = byId.get(tabId);
          return !!tab && tabReadOnly(tab);
        },
        onToggleReadOnly,
        onClose,
        onMoveToNewWindow,
        closeSaved: (ids) =>
          closeSaved(ids.flatMap((tabId) => byId.get(tabId) ?? [])),
      },
      id,
    );
  const tabBar = (
    list: DocTab[],
    active: string,
    pane: string | null,
    style?: CSSProperties,
    inner = false,
  ) => (
    <TabBar
      key={pane ?? "window"}
      style={style}
      paneId={pane ?? undefined}
      inner={inner}
      tabs={list.map((tab) => ({
        id: tab.id,
        title: tabTitle(tab, t),
        dirty: tabIsDirty(tab),
        preview: tab.preview,
      }))}
      onKeep={onKeep}
      activeTabId={active}
      onActivate={onActivate}
      onClose={onClose}
      onAdd={() => {
        if (pane !== null) focusPane(pane);
        onAdd();
      }}
      // Pulled over the documents it splits; out of the window it tears
      // off where the platform gives global cursor positions.
      onPullOut={(id, title) =>
        pullTab(id, title, {
          tabIds: tabs.map((tab) => tab.id),
          activate: onActivate,
          detach: canDragTabsBetweenWindows ? onDetach : undefined,
          releaseOutside:
            canUseWindows && !canDragTabsBetweenWindows
              ? onMoveToNewWindow
              : undefined,
        })
      }
      onReorder={
        pane === null
          ? onReorder
          : (id, index) => reorderInPane(pane, id, index)
      }
      previewTab={pane === null || pane === panes[0]?.id ? previewTab : null}
      menuFor={menuFor(list)}
      labels={tabBarLabels(t)}
    />
  );

  return (
    <main
      className={split ? "main-pane main-pane-split" : "main-pane"}
      data-split={split?.root.direction}
      style={grid?.column}
    >
      {split && grid
        ? panes.map((p) =>
            tabBar(
              p.tabs.flatMap((id) => byId.get(id) ?? []),
              p.front ?? "",
              p.id,
              grid.bars.get(p.id),
              !grid.top.has(p.id),
            ),
          )
        : // The window's own bar, on the layouts whose top row carries no
          // tabs (a phone, and iOS).
          !tabsInBar && showTabBar && tabBar(tabs, activeTabId, null)}

      {/* A tab's editor stays mounted while hidden, so switching keeps its
        state; one out of sight a long while is let go (EditorKept). */}
      {/* In a split, a click or focus in a pane brings its tab to the front. */}
      {startupReady &&
        tabs.map((tab) => {
          const pane = shownIn.get(tab.id);
          return (
            <div
              key={tab.id}
              data-active-tab={tab.id === activeTabId}
              data-tab-id={tab.id}
              data-pane={pane?.name}
              data-pane-id={pane?.id}
              className={pane ? "split-pane" : undefined}
              style={
                pane && grid
                  ? grid.bodies.get(pane.id)
                  : { display: tab.id === activeTabId ? "contents" : "none" }
              }
              onPointerDownCapture={
                pane && tab.id !== activeTabId
                  ? () => onActivate(tab.id)
                  : undefined
              }
              onFocusCapture={
                pane && tab.id !== activeTabId
                  ? () => onActivate(tab.id)
                  : undefined
              }
            >
              {showsStartPage(tab) ? (
                <Suspense fallback={null}>
                  <StartPage t={t} />
                </Suspense>
              ) : tab.sourceMode && tab.splitView ? (
                <Suspense fallback={null}>
                  <SplitView
                    content={tab.content}
                    filePath={tab.path}
                    typewriter={typewriter}
                    onChange={(markdown) => onChange(tab.id, markdown)}
                    readOnly={tabReadOnly(tab)}
                  />
                </Suspense>
              ) : tab.sourceMode ? (
                <Suspense fallback={null}>
                  <DocSourceEditor
                    value={tab.content}
                    docPath={tab.path}
                    typewriter={typewriter}
                    onChange={(markdown) => onChange(tab.id, markdown)}
                    readOnly={tabReadOnly(tab)}
                  />
                </Suspense>
              ) : (
                <EditorKept
                  tabId={tab.id}
                  shown={tab.id === activeTabId || !!pane || !tab.path}
                >
                  <EditorPane
                    key={`${tab.id}-${tab.reloadKey}`}
                    tabId={tab.id}
                    filePath={tab.path}
                    docTitle={tabTitle(tab, t)}
                    initialValue={tab.content}
                    onChange={onChange}
                    isActive={tab.id === activeTabId}
                    tour={tour && tab.id === tour.tabId ? tour.ai : null}
                    tourMode={tour && tab.id === tour.tabId ? tour.mode : null}
                    readOnly={tabReadOnly(tab)}
                  />
                </EditorKept>
              )}
            </div>
          );
        })}
      {split &&
        grid?.dividers.map(({ line, style }) => (
          <SplitDivider
            key={`${line.path.join(".")}:${line.index}`}
            layout={split}
            line={line}
            style={style}
            t={t}
          />
        ))}
    </main>
  );
}
