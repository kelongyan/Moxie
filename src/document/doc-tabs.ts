import type { Strings } from "../i18n/strings";
import type { TextEncoding } from "../platform/bindings/files";
import { openedText } from "./tracked-file";
import { basename } from "../utils/path";
import { fs } from "../platform/ipc";
import { detectFormat, toEditorText, toFileText } from "./file-format";

// The document-tab data model.

export interface DocTab {
  id: string;
  path: string | null;
  content: string;
  // What's on disk ("" for a fresh draft); dirtiness is divergence from it.
  savedContent: string;
  // Disk mtime (ms) at the last read or write; null for drafts and unknown.
  // A mismatch means an external change: clean tabs reload, dirty tabs get
  // an overwrite prompt on save.
  diskMtime: number | null;
  // The encoding the file was read in (a GBK file stays GBK through edits);
  // null is UTF-8, what a new file is written as.
  encoding?: TextEncoding | null;
  sourceMode: boolean;
  /** Source mode with a rendered preview beside it; only meaningful while
   *  sourceMode is on. */
  splitView?: boolean;
  reloadKey: number;
  /** The Word document this one was made from, until first saved. The Word
   *  file is never written. */
  importedFrom?: string;
  /** A pathless draft's own name instead of "Untitled". */
  draftTitle?: string;
  /** View › Read Only: nothing may change it. Kept by path
   *  (document/read-only.ts). */
  readOnly?: boolean;
  /** The start page, shown until something opens in this tab. */
  start?: boolean;
  /** Opened by a single click, to look: the next such click shows its file
   *  here instead. Kept once edited or double-clicked. */
  preview?: boolean;
}

// The document part of a tab in flight between windows.
export interface DetachedTabDoc {
  path: string | null;
  content: string;
  savedContent: string;
  diskMtime: number | null;
  importedFrom?: string;
}

// A tab's display name everywhere one is shown.
export function tabTitle(tab: DocTab, t: Strings): string {
  if (tab.path) return basename(tab.path);
  if (showsStartPage(tab)) return t.startPageTab;
  if (tab.importedFrom)
    return basename(tab.importedFrom).replace(/\.docx$/i, "");
  if (tab.draftTitle) return tab.draftTitle;
  return t.untitledTab;
}

/** A tab showing the start page: opening anything here takes its place. */
export function makeStartTab(): DocTab {
  return { ...makeBlankTab(), start: true };
}

/** Whether `tab` still shows the start page: nothing has opened in it. */
export function showsStartPage(tab: DocTab): boolean {
  return !!tab.start && tabIsUntouchedDraft(tab);
}

export function makeBlankTab(): DocTab {
  return {
    id: crypto.randomUUID(),
    path: null,
    content: "",
    savedContent: "",
    diskMtime: null,
    sourceMode: false,
    reloadKey: 0,
  };
}

export function tabIsDirty(tab: DocTab): boolean {
  return tab.content !== tab.savedContent;
}

/** A new Untitled tab nobody has written in, so opening something here
 *  loses nothing. */
export function tabIsUntouchedDraft(tab: DocTab): boolean {
  return !tab.path && tab.content === "" && !tabIsDirty(tab);
}

/** A window holding only untouched drafts - what a fresh window shows. Pass
 *  liveTabs(), so an edit still being debounced counts. */
export function windowIsUntouched(tabs: DocTab[]): boolean {
  return tabs.every(tabIsUntouchedDraft);
}

/** The tab `step` places from the active one, wrapping at either end; null
 *  when there is no other tab. */
export function adjacentTabId(
  tabs: readonly Pick<DocTab, "id">[],
  activeId: string,
  step: 1 | -1,
): string | null {
  if (tabs.length < 2) return null;
  const index = tabs.findIndex((tab) => tab.id === activeId);
  if (index < 0) return tabs[0].id;
  return tabs[(index + step + tabs.length) % tabs.length].id;
}

// Shared by both drag flows, so they can't drift apart on which fields
// travel with the document.
export function floatingDragArgs(
  tab: DocTab,
  t: Strings,
  destroySource: boolean,
) {
  return {
    tab: {
      path: tab.path,
      content: tab.content,
      savedContent: tab.savedContent,
      diskMtime: tab.diskMtime,
      importedFrom: tab.importedFrom ?? null,
    },
    title: tabTitle(tab, t),
    dirty: tabIsDirty(tab),
    destroySource,
  };
}

// Errors count as "no mtime", so change detection degrades instead of
// blocking opens and saves.
export async function statMtime(path: string): Promise<number | null> {
  try {
    return await fs.fileMtimeMs(path);
  } catch {
    return null;
  }
}

export async function readDocFromDisk(path: string): Promise<{
  content: string;
  diskMtime: number | null;
  encoding: TextEncoding | null;
}> {
  const file = await fs.readTextFile(path);
  const content = await openedText(path, toEditorText(file.text));
  return {
    content,
    diskMtime: await statMtime(path),
    encoding: file.encoding === "Utf8" ? null : file.encoding,
  };
}

/** Writes a document in the line endings and BOM the file has on disk,
 *  read at save time so it holds however the tab got here, in the encoding
 *  it was read in (a GBK file stays GBK; a new file is UTF-8). */
export async function writeDocFile(
  path: string,
  content: string,
  encoding: TextEncoding | null = null,
): Promise<void> {
  const existing = await fs.readTextFile(path).catch(() => null);
  const format =
    existing === null
      ? { crlf: false, bom: false }
      : detectFormat(existing.text);
  await fs.writeTextFile(path, toFileText(content, format), encoding);
}
