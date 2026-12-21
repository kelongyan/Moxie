// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { resolveStrings } from "../../i18n/strings";
import { tabBarLabels, tabMenuItems } from "./tab-menu";

const t = resolveStrings("en");

const source = (over = {}) => ({
  t,
  phone: false,
  split: false,
  activeTabId: "b",
  tabIds: ["a", "b", "c"],
  pathOf: (id: string) => (id === "a" ? "/notes/a.md" : null),
  readOnlyOf: () => false,
  onToggleReadOnly: vi.fn(),
  onClose: vi.fn(),
  onMoveToNewWindow: vi.fn(),
  closeSaved: vi.fn(),
  ...over,
});

const labels = (items: ReturnType<typeof tabMenuItems>) =>
  items.filter((item) => item !== "separator").map((item) => item.label);

describe("a tab's menu", () => {
  it("offers the side, the path, reading mode and the close groups", () => {
    // "a" has a file, and nothing to its left.
    const items = tabMenuItems(source(), "a");
    expect(labels(items)).toEqual([
      t.openBeside,
      t.moveToNewWindow,
      t.menuCopyPath,
      t.menuToggleReadOnly,
      t.menuCloseTab,
      t.closeOtherTabs,
      t.closeTabsToRight,
    ]);
  });

  it("leaves out what has nothing to do: a pathless tab, and no tabs the wrong side", () => {
    // "c" is the draft at the end: no path to copy, nothing to its right.
    const named = labels(tabMenuItems(source(), "c"));
    expect(named).not.toContain(t.menuCopyPath);
    expect(named).not.toContain(t.closeTabsToRight);
    expect(named).toContain(t.closeTabsToLeft);
  });

  it("splits the window for the tab in front, and opens another beside it for the rest", () => {
    const o = source();
    const at = tabMenuItems(o, "b")[0];
    const other = tabMenuItems(o, "a")[0];
    expect(at !== "separator" && at.onSelect).toBeTypeOf("function");
    // Neither throws without a window: the layout lives outside React.
    expect(() => other !== "separator" && other.onSelect()).not.toThrow();
  });

  it("closes only the saved tabs of a group", () => {
    const closeSaved = vi.fn();
    const items = tabMenuItems(source({ closeSaved }), "b");
    const others = items.find(
      (item) => item !== "separator" && item.label === t.closeOtherTabs,
    );
    if (others === "separator" || !others) throw new Error("no Close Others");
    others.onSelect();
    expect(closeSaved).toHaveBeenCalledWith(["a", "c"]);
  });

  it("names the bar for a screen reader with the menu's own words", () => {
    expect(tabBarLabels(t)).toEqual({
      tabs: t.menuDocuments,
      close: t.menuCloseTab,
      add: t.menuNewTab,
      unsaved: t.unsavedIndicator,
    });
  });
});
