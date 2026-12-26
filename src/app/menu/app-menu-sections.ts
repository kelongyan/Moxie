import type { Strings } from "../../i18n/strings";
import type { HeadingAction, Shortcuts } from "../../prefs/SettingsContext";
import { basename } from "../../utils/path";

import type { MenuNode, RecentLists } from "./app-menu-model";
/** Parts of the menus built from what is open now: File › Open Recent and
 *  Export, and Format's entries. */

/** Recent files by name, full path on hover. A folder's name ends in a
 *  separator to tell it from the files. */
export function recentEntries(t: Strings, recents: RecentLists): MenuNode[] {
  const { files, folders } = recents;
  if (files.length === 0 && folders.length === 0) {
    return [{ label: t.menuRecentNone, disabled: true }];
  }
  const folderNodes = folders.map((path): MenuNode => {
    const trimmed = path.replace(/[\\/]+$/, "");
    const sep = trimmed.includes("\\") && !trimmed.includes("/") ? "\\" : "/";
    return {
      label: `${basename(trimmed) || trimmed}${sep}`,
      title: path,
      action: { native: `recent-folder:${path}` },
    };
  });
  const fileNodes = files.map((path): MenuNode => ({
    label: basename(path) || path,
    title: path,
    action: { native: `recent:${path}` },
  }));
  return [
    ...folderNodes,
    ...(folderNodes.length && fileNodes.length ? ["separator" as const] : []),
    ...fileNodes,
    "separator",
    { label: t.menuRecentClear, action: { native: "recent-clear" } },
  ];
}

/** The formats pandoc writes, kept in step with the native menu's list. The
 *  window bar's Export menu offers these under "More Formats". */
export function pandocEntries(t: Strings): MenuNode[] {
  const pandoc: [string, string][] = [
    ["docx", t.menuExportDocx],
    ["odt", t.menuExportOdt],
    ["rtf", t.menuExportRtf],
    ["epub", t.menuExportEpub],
    ["latex", t.menuExportLatex],
    ["mediawiki", t.menuExportMediawiki],
    ["rst", t.menuExportRst],
    ["textile", t.menuExportTextile],
    ["opml", t.menuExportOpml],
  ];
  return pandoc.map(([format, label]): MenuNode => ({
    label,
    action: { native: `export-pandoc:${format}` },
  }));
}

/** File > Export. */
export function exportEntries(t: Strings): MenuNode[] {
  return [
    {
      label: t.menuExportPdf,
      accel: "mod+p",
      action: { native: "export-pdf" },
    },
    { label: t.menuExportHtml, action: { native: "export-html" } },
    "separator",
    ...pandocEntries(t),
  ];
}

/** Format › Highlight's key, fixed as Bold's and Italic's are: the editor
 *  answers it itself (format-shortcut-plugin.ts), and menu/build.rs gives
 *  the macOS item the same. */
const HIGHLIGHT_COMBO = "mod+shift+h";

export function formatEntries(t: Strings, shortcuts: Shortcuts): MenuNode[] {
  const headings = [1, 2, 3, 4, 5, 6].map((level): MenuNode => ({
    label: t.menuHeadingTemplate.replace("{n}", String(level)),
    accel: shortcuts[`setHeading${level}` as HeadingAction] || undefined,
    action: { native: `insert-block:h${level}` },
  }));
  const blocks: [string, string][] = [
    ["bullet-list", t.menuBulletList],
    ["ordered-list", t.menuOrderedList],
    ["blockquote", t.menuBlockquote],
    ["code-block", t.menuCodeBlock],
    ["table", t.menuTable],
    ["footnote", t.menuFootnote],
  ];
  return [
    {
      label: t.toolbarHighlight,
      accel: HIGHLIGHT_COMBO,
      action: { native: "toggle-mark:highlight" },
    },
    // Typora's keys: Control on a Mac too, where Cmd+` is the system's.
    {
      label: t.menuStrikethrough,
      accel: "ctrl+shift+`",
      action: { native: "toggle-mark:strikethrough" },
    },
    {
      label: t.menuInlineCode,
      accel: "ctrl+`",
      action: { native: "toggle-mark:code" },
    },
    {
      label: t.menuInsertLink,
      accel: "mod+k",
      action: { native: "insert-link" },
    },
    "separator",
    ...headings,
    "separator",
    ...blocks.map(([kind, label]): MenuNode => ({
      label,
      action: { native: `insert-block:${kind}` },
    })),
  ];
}
