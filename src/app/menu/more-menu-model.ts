import type { Strings } from "../../i18n/strings";
import type { Shortcuts } from "../../prefs/SettingsContext";

import {
  exportEntries,
  formatEntries,
  recentEntries,
} from "./app-menu-sections";
import type {
  MenuChecks,
  MenuEntry,
  MenuNode,
  RecentLists,
} from "./app-menu-model";

/**
 * The window bar's overflow menu, as its own model: the app's commands
 * grouped by what the user is doing, each group a submenu beside the row
 * that names it. The app menu (the native menu bar's stand-in) keeps its own
 * shape - this is the one people reach for with a pointer.
 */

/** A group in the overflow menu: a name, and what it holds. */
export interface MoreGroup {
  label: string;
  /** The rows of the group, in the order they are offered. */
  rows: MenuNode[];
}

/**
 * The overflow menu's groups.
 *
 * The native menu is organised by the top-level menus it has; this one is
 * organised by the task: what you open, what you write, what you change, and
 * what you send the document out as.
 */
export function buildMoreMenu(
  t: Strings,
  shortcuts: Shortcuts,
  recents: RecentLists,
  checks: MenuChecks = {},
): MoreGroup[] {
  return [
    // What you open.
    {
      label: t.moreGroupCreate,
      rows: [
        {
          label: t.menuNewTab,
          accel: "mod+n",
          action: { native: "new-file" },
        },
        {
          label: t.menuNewWindow,
          accel: "mod+shift+n",
          action: { native: "new-window" },
        },
        "separator",
        {
          label: t.menuOpenFile,
          accel: "mod+o",
          action: { native: "open-file" },
        },
        { label: t.menuOpenFolder, action: { native: "open-folder" } },
        {
          label: t.menuOpenRecent,
          submenu: recentEntries(t, recents),
        },
        {
          label: t.menuCloseFolder,
          action: { native: "close-folder" },
          disabled: !checks.folderOpen,
        },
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

    // What you write.
    {
      label: t.moreGroupEdit,
      rows: [
        {
          label: t.menuUndo,
          accel: "mod+z",
          action: { local: "undo" },
        },
        {
          label: t.menuRedo,
          accel: "mod+y",
          action: { local: "redo" },
        },
        "separator",
        {
          label: t.menuInsertLink,
          accel: "mod+k",
          action: { native: "insert-link" },
        },
        // The marks and the blocks, under one name.
        {
          label: t.menuFormat,
          submenu: formatEntries(t, shortcuts),
        },
        "separator",
        // The pair, under one name.
        {
          label: t.menuFindReplace,
          submenu: [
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
        "separator",
        {
          // The plain-text pair, under one name.
          label: t.menuPlainText,
          submenu: [
            {
              label: t.copyAsPlainText,
              action: { native: "copy-as-plain-text" },
            },
            {
              label: t.pasteAsPlainText,
              accel: "mod+shift+v",
              action: { native: "paste-as-plain-text" },
            },
          ],
        },
      ],
    },

    // What you change about the document.
    {
      label: t.menuView,
      rows: [
        {
          label: t.menuViewMode,
          submenu: [
            {
              label: t.menuViewModeDefault,
              action: { native: "view-mode-default" },
              checked:
                !checks.readOnly && !checks.sourceMode && !checks.splitView,
            },
            {
              label: t.menuToggleSourceMode,
              accel: shortcuts.toggleSourceMode,
              action: { native: "toggle-source-mode" },
              checked: !checks.readOnly && !!checks.sourceMode,
            },
            {
              label: t.menuToggleSplitView,
              accel: shortcuts.toggleSplitView,
              action: { native: "toggle-split-view" },
              checked: !checks.readOnly && !!checks.splitView,
            },
            {
              label: t.menuToggleReadOnly,
              action: { native: "toggle-read-only" },
              checked: !!checks.readOnly,
            },
            "separator",
            {
              label: t.menuTrackChanges,
              action: { native: "track-changes" },
              checked: !!checks.trackChanges,
            },
            {
              label: t.menuToggleTypewriterMode,
              accel: shortcuts.toggleTypewriterMode,
              action: { native: "toggle-typewriter-mode" },
              checked: !!checks.typewriter,
            },
            {
              label: t.menuToggleZenMode,
              accel: shortcuts.toggleZenMode,
              action: { native: "toggle-zen-mode" },
              checked: !!checks.zen,
            },
          ],
        },
        "separator",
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
          // The window's own layout, under one name.
          label: t.moreGroupLayout,
          submenu: [
            {
              label: t.menuSplitRight,
              accel: shortcuts.splitEditor,
              action: { native: "split-right" },
            },
            {
              label: t.menuSplitDown,
              action: { native: "split-down" },
            },
            {
              label: t.menuCloseSplit,
              action: { native: "close-split" },
            },
          ],
        },
        "separator",
        {
          label: t.menuZoomIn,
          accel: "mod+=",
          action: { native: "zoom-in" },
        },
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
      ],
    },

    // What you send it out as.
    {
      label: t.moreGroupSave,
      rows: [
        {
          label: t.menuSave,
          accel: "mod+s",
          action: { native: "save-file" },
        },
        {
          label: t.menuSaveAs,
          accel: "mod+shift+s",
          action: { native: "save-file-as" },
        },
        "separator",
        {
          label: t.menuExport,
          submenu: exportEntries(t),
        },
        {
          label: t.menuCopyPath,
          action: { native: "copy-path" },
        },
      ],
    },

    // The guides, and the way out.
    {
      label: t.menuHelp,
      rows: [
        {
          label: t.menuHelpWelcome,
          action: { native: "help-doc:welcome" },
        },
        {
          label: t.menuHelpMarkdown,
          action: { native: "help-doc:markdown" },
        },
        {
          label: t.menuHelpAgent,
          action: { native: "help-doc:agent" },
        },
        {
          label: t.menuHelpTutorials,
          action: { native: "help-tutorials" },
        },
        {
          label: t.menuHelpCommunity,
          action: { native: "help-community" },
        },
        {
          label: t.menuHelpReport,
          action: { native: "help-report" },
        },
      ],
    },

    // The app's own settings, and the way out of it.
    {
      label: t.moreGroupApp,
      rows: [
        {
          label: t.menuSettings,
          accel: "mod+,",
          action: { native: "settings" },
        },
        {
          label: t.menuCommandPalette,
          accel: shortcuts.commandPalette,
          action: { native: "command-palette" },
        },
        "separator",
        {
          // Ctrl+Q closes nothing on Windows; Alt+F4 is the OS's own hint.
          label: t.menuExit,
          accel: "alt+f4",
          action: { native: "quit" },
        },
      ],
    },
  ];
}

/**
 * The groups as the rows the panel draws: each group's name is a row that
 * opens it, so the panel is one level deep and the groups beside it.
 */
export function moreMenuRows(groups: MoreGroup[]): MenuEntry[] {
  return groups.map((group) => ({
    label: group.label,
    submenu: group.rows,
  }));
}
