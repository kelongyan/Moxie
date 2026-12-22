// @vitest-environment jsdom
//
// formatCombo reads navigator, which Node 20 doesn't define globally.

import { describe, expect, it } from "vitest";
import type { Strings } from "../../i18n/strings";
import { resolveStrings } from "../../i18n/strings";
import { defaultShortcuts, type Shortcuts } from "../../prefs/SettingsContext";
import { NO_RECENTS } from "./app-menu-model";
import { buildMoreMenu } from "./more-menu-model";
import {
  moreMenuSearchItems,
  moreNavRows,
  moreRowId,
  moreSearchNavRows,
  splitLabelMatch,
} from "./more-menu-search";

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

const groups = buildMoreMenu(t, shortcuts, NO_RECENTS, { folderOpen: false });

describe("the overflow menu's search index", () => {
  it("keeps the label clean and the path apart for a submenu command", () => {
    const items = moreMenuSearchItems(groups);
    const heading = items.find((item) => item.label === "Heading 1");
    expect(heading?.path).toBe("Edit › Format");
    expect(heading?.entry.label).toBe("Heading 1");
  });

  it("leaves disabled rows and separators out of the search", () => {
    const items = moreMenuSearchItems(groups);
    expect(items.some((item) => item.label === "Close Project")).toBe(false);
    expect(items.some((item) => item.label === "No Recent Files")).toBe(false);
  });

  it("finds commands by their group's name through the keywords", () => {
    const items = moreMenuSearchItems(groups);
    const view = items.find((item) => item.label === "Sidebar");
    expect(view?.keywords).toBe("View");
  });
});

describe("the overflow menu's keyboard rows", () => {
  it("walks enabled commands and toggles, skipping disabled rows", () => {
    const rows = moreNavRows(groups, null);
    expect(rows.some((row) => row.entry.label === "Close Project")).toBe(false);
    expect(rows.some((row) => row.kind === "toggle")).toBe(true);
    expect(rows.every((row) => row.kind === "action" || !row.open)).toBe(true);
  });

  it("puts an open submenu's commands right after its row", () => {
    const closed = moreNavRows(groups, null);
    const toggleAt = closed.findIndex(
      (row) => row.kind === "toggle" && row.entry.label === "Format",
    );
    const toggle = closed[toggleAt];
    const open = moreNavRows(groups, toggle.key);
    const openedAt = open.findIndex((row) => row.key === toggle.key);
    expect(open[openedAt + 1]).toMatchObject({
      kind: "action",
      depth: 1,
      entry: { label: "Highlight" },
    });
    // The next top-level row still follows the submenu's commands.
    expect(open[openedAt + 1 + toggle.entry.submenu!.length]).toBeDefined();
  });

  it("maps search matches to action rows in the same order", () => {
    const matches = moreMenuSearchItems(groups).slice(0, 3);
    const rows = moreSearchNavRows(matches);
    expect(rows.map((row) => row.entry.label)).toEqual(
      matches.map((item) => item.entry.label),
    );
    expect(rows.every((row) => row.kind === "action")).toBe(true);
  });

  it("gives each navigable row its own DOM id", () => {
    expect(moreRowId(0)).toBe("more-menu-row-0");
    expect(moreRowId(12)).toBe("more-menu-row-12");
  });
});

describe("matching a label for the highlight", () => {
  it("splits around the typed text, ignoring case", () => {
    expect(splitLabelMatch("Command Palette", "pal")).toEqual([
      "Command ",
      "Pal",
      "ette",
    ]);
  });

  it("leaves a label whole when the text is not in it", () => {
    expect(splitLabelMatch("Undo", "zz")).toBeNull();
    expect(splitLabelMatch("Undo", "  ")).toBeNull();
  });
});
