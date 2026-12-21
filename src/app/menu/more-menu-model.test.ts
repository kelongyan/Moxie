// @vitest-environment jsdom
//
// formatCombo reads navigator, which Node 20 doesn't define globally.

import { describe, expect, it } from "vitest";
import { defaultShortcuts, type Shortcuts } from "../../prefs/SettingsContext";
import type { Strings } from "../../i18n/strings";
import { resolveStrings } from "../../i18n/strings";
import {
  buildAppMenu,
  NO_RECENTS,
  type MenuNode,
  type NativeMenuId,
} from "./app-menu-model";
import { buildMoreMenu } from "./more-menu-model";

/**
 * The overflow menu stands in for the app menu, so nothing may be lost in
 * it: every command the app menu reaches is still reachable here.
 */

const t = resolveStrings("en") as Strings;

const shortcuts: Shortcuts = {
  ...defaultShortcuts(false),
  triggerCompletion: "mod+shift+space",
  triggerGrammarCheck: "mod+shift+g",
  toggleFloatingChat: "mod+shift+k",
  toggleSidebar: "mod+\\",
  toggleAgentPanel: "mod+shift+l",
  toggleSplitView: "mod+shift+e",
  toggleZenMode: "mod+shift+j",
  toggleSourceMode: "mod+/",
  toggleTypewriterMode: "",
  findReplace: "mod+f",
  searchFiles: "mod+shift+o",
};

/** Every entry in the tree, submenus included. */
function flatten(nodes: MenuNode[]): Exclude<MenuNode, "separator">[] {
  return nodes.flatMap((node) =>
    node === "separator"
      ? []
      : [node, ...(node.submenu ? flatten(node.submenu) : [])],
  );
}

/** The native ids a tree reaches, with the menu's own ids counted too. */
function nativeIds(nodes: MenuNode[]): string[] {
  return flatten(nodes)
    .map((node) => node.action)
    .filter(
      (action): action is { native: NativeMenuId } =>
        !!action && "native" in action,
    )
    .map((action) => action.native);
}

describe("the overflow menu", () => {
  const appMenu = buildAppMenu(t, shortcuts, NO_RECENTS);
  const more = buildMoreMenu(t, shortcuts, NO_RECENTS);

  it("holds every command the app menu reaches", () => {
    const appIds = new Set(nativeIds(appMenu));
    const moreIds = new Set(more.flatMap((group) => nativeIds(group.rows)));
    const missing = [...appIds].filter((id) => !moreIds.has(id));
    expect(missing).toEqual([]);
  });

  it("reaches every command the app menu reaches", () => {
    const appIds = new Set(nativeIds(appMenu));
    const moreIds = new Set(more.flatMap((group) => nativeIds(group.rows)));
    // Nothing extra either: the overflow menu is the app menu, regrouped.
    const extra = [...moreIds].filter((id) => !appIds.has(id));
    expect(extra).toEqual([]);
  });

  it("groups the commands by task", () => {
    // A few groups, each with a name, rather than one long list.
    expect(more.length).toBeGreaterThan(3);
    expect(more.length).toBeLessThan(8);
    for (const group of more) {
      expect(group.label.length).toBeGreaterThan(0);
      expect(group.rows.length).toBeGreaterThan(0);
    }
  });

  it("keeps the commands that have no shortcut hint of their own", () => {
    // Undo, redo and select-all are local actions: they run on this side.
    const ids = more.flatMap((group) =>
      group.rows.map((row) => (row === "separator" ? null : row.action)),
    );
    const local = ids.filter((action) => !!action && "local" in action) as {
      local: string;
    }[];
    expect(local.map((a) => a.local).sort()).toEqual(["redo", "undo"]);
  });
});
