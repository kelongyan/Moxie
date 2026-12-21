import type { Strings } from "../../i18n/strings";
import type { Shortcuts } from "../../prefs/SettingsContext";

import {
  exportEntries,
  formatEntries,
  recentEntries,
} from "./app-menu-sections";
/**
 * The app-drawn menu, as data, for windows with no native menu bar. Entries
 * that reach the backend use the same ids as the native menu.
 */

/** Native menu ids, typed so a typo is a compile error. */
export type NativeMenuId =
  | "settings"
  | "new-file"
  | "new-window"
  | "open-file"
  | "open-folder"
  | "close-folder"
  | "recent-clear"
  | "save-file"
  | "save-file-as"
  | "export-pdf"
  | "export-html"
  | "copy-path"
  | "close-tab"
  | "reopen-closed-tab"
  | "close-window"
  | "quit"
  | "find-replace"
  | "replace"
  | "find-next"
  | "insert-link"
  | "copy-as-plain-text"
  | "paste-as-plain-text"
  | "toggle-source-mode"
  | "view-mode-default"
  | "toggle-typewriter-mode"
  | "track-changes"
  | "toggle-sidebar"
  | "toggle-agent-panel"
  | "toggle-moxie-ai"
  | "toggle-split-view"
  | "toggle-read-only"
  | "toggle-zen-mode"
  | "split-right"
  | "split-down"
  | "close-split"
  | "zoom-in"
  | "zoom-out"
  | "zoom-reset"
  | `recent:${string}`
  | `recent-folder:${string}`
  | `export-pandoc:${string}`
  | `insert-block:${string}`
  | `toggle-mark:${string}`
  | `help-doc:${string}`
  | "help-community"
  | "help-report"
  | "help-tutorials"
  | "command-palette"
  // Phone menu only, with no native counterpart.
  | "share"
  | "documents";

/**
 * Items with no native id: their native twins are predefined items with
 * generated ids, so the frontend runs them directly.
 */
export type LocalMenuAction =
  | "undo"
  | "redo"
  | "cut"
  | "copy"
  | "paste"
  | "select-all"
  | "fullscreen"
  /** Full screen with the chrome stepped back: the window answers it
   *  (app/useImmersiveMode.ts). */
  | "immersive";

export type MenuAction = { native: NativeMenuId } | { local: LocalMenuAction };

export interface MenuEntry {
  label: string;
  /** A stored combo string ("mod+shift+s"). Set only where the combo is
   *  really bound. */
  accel?: string;
  /** Native tooltip, for entries whose label had to be shortened. */
  title?: string;
  action?: MenuAction;
  submenu?: MenuNode[];
  disabled?: boolean;
  /** An on/off mode, named by the thing itself ("Sidebar", never
   *  "Toggle ..."); shows a check mark when on. */
  checked?: boolean;
}

/** Which view modes are on, for the check marks beside them. */
export interface MenuChecks {
  sidebar?: boolean;
  agentPanel?: boolean;
  /** Moxie AI's master switch; unset counts as on. */
  moxieAi?: boolean;
  sourceMode?: boolean;
  splitView?: boolean;
  typewriter?: boolean;
  zen?: boolean;
  /** The document on screen can't be changed. */
  readOnly?: boolean;
  /** The document on screen tracks the writer's changes (Edit). */
  trackChanges?: boolean;
  fullscreen?: boolean;
  /** Not a check mark: a folder is open, so Close Folder has something to
   *  close. */
  folderOpen?: boolean;
  /** Not a check mark: the document's word count, which the phone's menu
   *  shows when its title row has no room for it. */
  words?: number;
}

export type MenuNode = MenuEntry | "separator";

/**
 * The same states keyed by native menu id, for the macOS check items. Full
 * Screen is left out: AppKit marks its own.
 */
export function nativeMenuChecks(checks: MenuChecks): Record<string, boolean> {
  const mode = viewModeChecks(checks);
  return {
    "toggle-sidebar": !!checks.sidebar,
    "toggle-agent-panel": !!checks.agentPanel,
    "view-mode-default": mode.default,
    "toggle-source-mode": mode.source,
    "toggle-split-view": mode.split,
    "toggle-typewriter-mode": !!checks.typewriter,
    "toggle-zen-mode": !!checks.zen,
    "toggle-read-only": mode.readOnly,
    "track-changes": !!checks.trackChanges,
  };
}

/** View › Mode's one check: read-only first, it is the document's. */
function viewModeChecks(checks: MenuChecks) {
  const readOnly = !!checks.readOnly;
  return {
    default: !readOnly && !checks.sourceMode && !checks.splitView,
    source: !readOnly && !!checks.sourceMode,
    split: !readOnly && !!checks.splitView,
    readOnly,
  };
}

/** What File > Open Recent lists, most recent first. */
export interface RecentLists {
  files: string[];
  /** Opened with File > Open Folder…; listed above the files. */
  folders: string[];
}

export const NO_RECENTS: RecentLists = { files: [], folders: [] };

export function buildAppMenu(
  t: Strings,
  shortcuts: Shortcuts,
  recents: RecentLists,
  checks: MenuChecks = {},
): MenuNode[] {
  const mode = viewModeChecks(checks);
  return [
    {
      label: t.menuFile,
      submenu: [
        {
          // Ctrl+N, as other editors have it; Ctrl+T works too.
          label: t.menuNewTab,
          accel: "mod+n",
          action: { native: "new-file" },
        },
        {
          // menu.rs's NEW_WINDOW_ACCEL.
          label: t.menuNewWindow,
          accel: "mod+shift+n",
          action: { native: "new-window" },
        },
        {
          label: t.menuOpenFile,
          accel: "mod+o",
          action: { native: "open-file" },
        },
        { label: t.menuOpenFolder, action: { native: "open-folder" } },
        { label: t.menuOpenRecent, submenu: recentEntries(t, recents) },
        {
          label: t.menuCloseFolder,
          action: { native: "close-folder" },
          disabled: !checks.folderOpen,
        },
        "separator",
        { label: t.menuSave, accel: "mod+s", action: { native: "save-file" } },
        {
          label: t.menuSaveAs,
          accel: "mod+shift+s",
          action: { native: "save-file-as" },
        },
        { label: t.menuExport, submenu: exportEntries(t) },
        { label: t.menuCopyPath, action: { native: "copy-path" } },
        "separator",
        {
          label: t.menuCloseTab,
          accel: "mod+w",
          action: { native: "close-tab" },
        },
        {
          label: t.menuReopenClosedTab,
          accel: "mod+shift+t",
          action: { native: "reopen-closed-tab" },
        },
        {
          label: t.menuCloseWindow,
          accel: "mod+shift+w",
          action: { native: "close-window" },
        },
      ],
    },
    {
      label: t.menuEdit,
      submenu: [
        { label: t.menuUndo, accel: "mod+z", action: { local: "undo" } },
        // Ctrl+Y is the redo Windows advertises; the history keymap binds
        // both.
        { label: t.menuRedo, accel: "mod+y", action: { local: "redo" } },
        "separator",
        { label: t.cut, accel: "mod+x", action: { local: "cut" } },
        { label: t.copy, accel: "mod+c", action: { local: "copy" } },
        { label: t.copyAsPlainText, action: { native: "copy-as-plain-text" } },
        { label: t.paste, accel: "mod+v", action: { local: "paste" } },
        {
          label: t.pasteAsPlainText,
          accel: "mod+shift+v",
          action: { native: "paste-as-plain-text" },
        },
        { label: t.selectAll, accel: "mod+a", action: { local: "select-all" } },
        "separator",
        {
          label: t.menuFindReplace,
          accel: shortcuts.findReplace,
          action: { native: "find-replace" },
        },
        {
          label: t.menuReplace,
          accel: "mod+alt+f",
          action: { native: "replace" },
        },
        {
          label: t.menuFindNext,
          accel: "mod+g",
          action: { native: "find-next" },
        },
      ],
    },
    { label: t.menuFormat, submenu: formatEntries(t, shortcuts) },
    {
      label: t.menuView,
      submenu: [
        {
          label: t.menuToggleSidebar,
          accel: shortcuts.toggleSidebar,
          action: { native: "toggle-sidebar" },
          checked: !!checks.sidebar,
        },
        {
          label: t.menuToggleAgentPanel,
          accel: shortcuts.toggleAgentPanel,
          action: { native: "toggle-agent-panel" },
          checked: !!checks.agentPanel,
          disabled: checks.moxieAi === false,
        },
        "separator",
        {
          label: t.menuViewMode,
          submenu: [
            {
              label: t.menuViewModeDefault,
              action: { native: "view-mode-default" },
              checked: mode.default,
            },
            {
              label: t.menuToggleSourceMode,
              accel: shortcuts.toggleSourceMode,
              action: { native: "toggle-source-mode" },
              checked: mode.source,
            },
            {
              label: t.menuToggleSplitView,
              accel: shortcuts.toggleSplitView,
              action: { native: "toggle-split-view" },
              checked: mode.split,
            },
            {
              label: t.menuToggleReadOnly,
              action: { native: "toggle-read-only" },
              checked: mode.readOnly,
            },
          ],
        },
        {
          label: t.menuTrackChanges,
          action: { native: "track-changes" },
          checked: !!checks.trackChanges,
        },
        {
          label: t.menuToggleZenMode,
          accel: shortcuts.toggleZenMode,
          action: { native: "toggle-zen-mode" },
          checked: !!checks.zen,
        },
        {
          label: t.menuToggleTypewriterMode,
          accel: shortcuts.toggleTypewriterMode,
          action: { native: "toggle-typewriter-mode" },
          checked: !!checks.typewriter,
        },
        "separator",
        {
          label: t.menuCommandPalette,
          accel: shortcuts.commandPalette,
          action: { native: "command-palette" },
        },
        "separator",
        {
          label: t.menuSplitRight,
          accel: shortcuts.splitEditor,
          action: { native: "split-right" },
        },
        { label: t.menuSplitDown, action: { native: "split-down" } },
        { label: t.menuCloseSplit, action: { native: "close-split" } },
        "separator",
        { label: t.menuZoomIn, accel: "mod+=", action: { native: "zoom-in" } },
        {
          label: t.menuZoomOut,
          accel: "mod+-",
          action: { native: "zoom-out" },
        },
        {
          label: t.menuZoomReset,
          accel: "mod+0",
          action: { native: "zoom-reset" },
        },
        "separator",
        // The predefined fullscreen item is unsupported on Windows, so this
        // calls the window API directly.
        {
          label: t.menuFullscreen,
          accel: "f11",
          action: { local: "fullscreen" },
          checked: !!checks.fullscreen,
        },
        {
          // The bar's own pill runs the same thing. Not F11: that is the
          // window's plain full screen, which this adds its quiet to.
          label: t.menuImmersive,
          accel: shortcuts.toggleImmersive,
          action: { local: "immersive" },
        },
      ],
    },
    {
      label: t.menuHelp,
      submenu: [
        {
          label: t.menuHelpWelcome,
          action: { native: "help-doc:welcome" },
        },
        "separator",
        { label: t.menuHelpMarkdown, action: { native: "help-doc:markdown" } },
        { label: t.menuHelpAgent, action: { native: "help-doc:agent" } },
        { label: t.menuHelpTutorials, action: { native: "help-tutorials" } },
        "separator",
        {
          label: t.menuHelpCommunity,
          action: { native: "help-community" },
        },
        { label: t.menuHelpReport, action: { native: "help-report" } },
      ],
    },
    "separator",
    { label: t.menuSettings, accel: "mod+,", action: { native: "settings" } },
    // Ctrl+Q closes nothing on Windows; Alt+F4 is the OS's own hint.
    { label: t.menuExit, accel: "alt+f4", action: { native: "quit" } },
  ];
}

/** One of the menu bar's titles and the list it opens. */
export interface MenuBarSection {
  label: string;
  items: MenuNode[];
}

/**
 * The menu as a bar of titles. Entries without a submenu (Settings…, Exit)
 * go to the end of File, as in a Windows app.
 */
export function menuBarSections(menu: MenuNode[]): MenuBarSection[] {
  const sections: MenuBarSection[] = [];
  const loose: MenuNode[] = [];
  for (const node of menu) {
    if (node === "separator") continue;
    if (node.submenu) sections.push({ label: node.label, items: node.submenu });
    else loose.push(node);
  }
  const [first] = sections;
  if (first && loose.length)
    first.items = [...first.items, "separator", ...loose];
  return sections;
}

/**
 * The iPhone's menu: one flat list, with only what a phone needs.
 */
export function buildMobileMenu(
  t: Strings,
  checks: MenuChecks = {},
  /** Moxie AI is offered on this install. */
  ai = true,
): MenuNode[] {
  const words = checks.words;
  return [
    ...(words
      ? [
          {
            label: `${words} ${words === 1 ? t.wordUnit : t.wordsUnit}`,
            disabled: true,
          },
          "separator" as const,
        ]
      : []),
    { label: t.menuDocuments, action: { native: "documents" } },
    { label: t.menuNewFile, action: { native: "new-file" } },
    { label: t.menuOpenFile, action: { native: "open-file" } },
    { label: t.menuSave, action: { native: "save-file" } },
    { label: t.menuShare, action: { native: "share" } },
    "separator",
    { label: t.menuFindReplace, action: { native: "find-replace" } },
    {
      label: t.menuViewSidebar,
      action: { native: "toggle-sidebar" },
      checked: !!checks.sidebar,
    },
    ...(ai
      ? [
          {
            label: t.menuMoxieAi,
            action: { native: "toggle-moxie-ai" },
            checked: checks.moxieAi !== false,
          } as MenuNode,
        ]
      : []),
    "separator",
    { label: t.menuSettings, action: { native: "settings" } },
  ];
}
