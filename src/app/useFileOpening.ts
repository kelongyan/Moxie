import { useCallback, useEffect } from "react";
import {
  listenToThisWebview,
  listenToThisWindow,
  unlistenAll,
} from "../platform/events";
import {
  CHAT_TO_EDITOR,
  onWindowEvent,
  type OpenDocumentMessage,
} from "../ai/chat/window/chat-bridge";
import {
  makeBlankTab,
  readDocFromDisk,
  tabIsUntouchedDraft,
  windowIsUntouched,
  type DocTab,
} from "../document/doc-tabs";
import { exportDoc, fs, session, windowIpc } from "../platform/ipc";
import { useWindowEvent } from "../utils/hooks/useWindowEvent";
import {
  DROP_IMAGE_FILES_EVENT,
  OPEN_FILE_IN_TAB_EVENT,
  type OpenFileInTab,
} from "../utils/events";
import { setTabJump } from "../editor/tab-jump";
import { lastViewMode } from "../editor/modes/view-mode";
import { isIOSApp } from "../platform/capabilities";
import { isWindowsPlatform } from "../platform/os";
import { dropPointInPage, sortDroppedPaths } from "./dropped-files";
import { isWordDocument, wordDocumentTab } from "../document/word-import";
import { showConfirm, showMessage } from "../ui/app-dialog";
import { basename } from "../utils/path";
import { useLatest } from "../utils/hooks/useLatest";
import { openBeside } from "./split/split-layout";
import type { Strings } from "../i18n/strings";
import type { TabState } from "./tabs/useTabState";
import { splitForDrop, type DropTarget } from "./split/split-drop";
import { explainError } from "../utils/error-explain";
import { restoreSessionTabs } from "./restore-session-tabs";
import { openingJump } from "../document/file-opening-jump";

/** How a document opens, beyond which file. */
export interface OpenOptions {
  /** A followed link's `#heading`, scrolled to once the tab shows. */
  anchor?: string;
  /** Reopening it (last session, Open Recent): at its last caret. */
  restoreCaret?: boolean;
  /** Beside the tab in front, in a split. */
  where?: "beside";
  /** Dropped over the documents: opens on that side. */
  drop?: DropTarget;
  /** A single click to look: in the preview tab (DocTab.preview). */
  preview?: boolean;
}

/**
 * Every way a file on disk becomes an open document in this window: a new
 * tab, or the tab it is in already.
 */
export function useFileOpening(opts: {
  tabState: TabState;
  /** File > Open's file-type names besides Markdown, in the UI language. */
  dialogFilters: { textFilter: string; wordFilter: string; allFilter: string };
  /** Whether reopening a document goes to its last caret. */
  restoreCarets: boolean;
  t: Strings;
  /** A Word document was opened as a new document. */
  onWordDocumentOpened: (path: string) => void;
}) {
  const { tabState, dialogFilters, restoreCarets, t, onWordDocumentOpened } =
    opts;
  const { tabsRef, liveTabs, setTabs, activeTabId, setActiveTabId, updateTab } =
    tabState;

  // What a tab holds once `path` is opened. A Word document becomes a new,
  // unsaved document; null when that failed (already reported).
  const readDocument = useCallback(
    async (path: string): Promise<Partial<DocTab> | null> => {
      if (isWordDocument(path)) {
        try {
          const doc = await wordDocumentTab(path);
          onWordDocumentOpened(path);
          return doc;
        } catch (err) {
          void showMessage(
            `${t.wordImportFailed.replace("{name}", basename(path))}\n${explainError(err, t)}`,
            { tone: "error" },
          );
          return null;
        }
      }
      const disk = await readDocFromDisk(path);
      const { content, diskMtime, encoding } = disk;
      void session.addRecentFile(path);
      return {
        path,
        content,
        savedContent: content,
        diskMtime,
        encoding,
        importedFrom: undefined,
      };
    },
    [t, onWordDocumentOpened],
  );

  const activeIdRef = useLatest(activeTabId);
  const restoreRemaining = useCallback(
    (paths: string[]) =>
      restoreSessionTabs({
        paths,
        liveTabs,
        activeTabId: () => activeIdRef.current,
        readDocument,
        restoreCarets,
        setTabs,
        setActiveTabId,
      }),
    [
      liveTabs,
      readDocument,
      restoreCarets,
      setTabs,
      setActiveTabId,
      activeIdRef,
    ],
  );
  const openPathInTab = useCallback(
    async (path: string, open: OpenOptions = {}) => {
      // Beside the tab in front: once the tab is among the window's.
      const from = activeIdRef.current;
      const show = (id: string) => {
        setActiveTabId(id);
        const { drop } = open;
        if (open.where === "beside")
          requestAnimationFrame(() => openBeside(id, from));
        else if (drop)
          requestAnimationFrame(() =>
            splitForDrop(
              id,
              drop,
              tabsRef.current.map((tab) => tab.id),
            ),
          );
      };
      const existing = tabsRef.current.find(
        (tab) => tab.path === path || tab.importedFrom === path,
      );
      if (existing) {
        // Opened on purpose (not a look): the preview tab stays.
        if (existing.preview && !open.preview)
          setTabs((prev) =>
            prev.map((tab) =>
              tab.id === existing.id ? { ...tab, preview: false } : tab,
            ),
          );
        // Source Mode has no headings to scroll to: the tab just comes up.
        if (open.anchor && !existing.sourceMode)
          setTabJump(
            existing.id,
            { kind: "heading", anchor: open.anchor },
            true,
          );
        show(existing.id);
        return;
      }
      const doc = await readDocument(path);
      if (!doc) return;
      const newTab: DocTab = {
        ...makeBlankTab(),
        ...lastViewMode(),
        ...doc,
        ...(open.preview ? { preview: true } : {}),
      };
      const jump =
        newTab.path && openingJump(open, path, newTab.diskMtime, restoreCarets);
      if (jump) setTabJump(newTab.id, jump);
      setTabs((prev) => [...prev, newTab]);
      show(newTab.id);
    },
    [
      tabsRef,
      activeIdRef,
      setTabs,
      setActiveTabId,
      restoreCarets,
      readDocument,
    ],
  );

  // Window mode's replace step, shared by the clean path and the save
  // prompt's resolution.
  const replaceTabWithFile = useCallback(
    async (tabId: string, path: string, open: OpenOptions = {}) => {
      const before = liveTabs().find((tab) => tab.id === tabId);
      const doc = await readDocument(path);
      if (!doc) return;
      // Taken by the editor the new reloadKey mounts.
      const jump =
        doc.path &&
        openingJump(open, path, doc.diskMtime ?? null, restoreCarets);
      const tabs = liveTabs();
      const current = tabs.find((tab) => tab.id === tabId);
      if (before && current === before) {
        if (jump) setTabJump(tabId, jump);
        updateTab(tabId, {
          ...doc,
          reloadKey: current.reloadKey + 1,
          preview: !!open.preview,
          start: false,
        });
        setActiveTabId(tabId);
        return;
      }
      // The target gained an edit or another document while the read was in
      // flight. Keep it intact and open the new file in a tab of its own.
      const existing = tabs.find(
        (tab) => tab.path === path || tab.importedFrom === path,
      );
      if (existing) {
        if (existing.preview && !open.preview)
          setTabs((prev) =>
            prev.map((tab) =>
              tab.id === existing.id ? { ...tab, preview: false } : tab,
            ),
          );
        if (jump) setTabJump(existing.id, jump, true);
        setActiveTabId(existing.id);
        return;
      }
      const newTab: DocTab = {
        ...makeBlankTab(),
        ...lastViewMode(),
        ...doc,
        ...(open.preview ? { preview: true } : {}),
      };
      if (jump) setTabJump(newTab.id, jump);
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    },
    [liveTabs, updateTab, restoreCarets, readDocument, setActiveTabId, setTabs],
  );

  // One rule in the window: a file open already comes to the front, an
  // untouched draft in front gives way to it, a look (preview) takes the
  // preview tab while nothing is written in it, anything else gets a tab of
  // its own; nothing written is replaced. (The setting only says where files
  // from outside go: startup-restore and the native side.)
  const openFile = useCallback(
    async (path: string, open: OpenOptions = {}) => {
      // Live: an edit still being debounced is no longer untouched.
      const tabs = liveTabs();
      const front = tabs.find((tab) => tab.id === activeTabId);
      const alreadyOpen = tabs.some(
        (tab) => tab.path === path || tab.importedFrom === path,
      );
      const spare =
        open.preview &&
        !alreadyOpen &&
        tabs.find((tab) => tab.preview && tab.content === tab.savedContent);
      if (spare) {
        await replaceTabWithFile(spare.id, path, open);
        return;
      }
      if (
        front &&
        tabIsUntouchedDraft(front) &&
        !alreadyOpen &&
        !open.where &&
        !open.drop
      )
        await replaceTabWithFile(activeTabId, path, open);
      else await openPathInTab(path, open);
    },
    [activeTabId, openPathInTab, replaceTabWithFile, liveTabs],
  );

  // Project-bar entries and followed links always open in a new tab, never
  // replacing the document being written.
  useWindowEvent(OPEN_FILE_IN_TAB_EVENT, (e) => {
    const detail = (e as CustomEvent<string | OpenFileInTab>).detail;
    const { path, anchor, linked } =
      typeof detail === "string" ? { path: detail } : detail;
    if (typeof path !== "string" || !path) return;
    if (linked) void openLinkedFile(path);
    else void openPathInTab(path, { anchor });
  });

  // A linked file: in a tab when Moxie reads it; else, once the user agrees,
  // in the system's app (a document's link shouldn't open things unseen).
  const openLinkedFile = async (path: string) => {
    try {
      await openPathInTab(path);
      return;
    } catch {
      // Not text: ask before handing it to the system's app.
    }
    const open = await showConfirm(
      t.linkOpenFileConfirm.replace("{name}", basename(path)),
      { okLabel: t.linkOpenFileOk, cancelLabel: t.closePromptCancel },
    );
    if (open) await exportDoc.openLinkedFile(path);
  };
  // The detached chat window reopened a past conversation.
  useEffect(
    () =>
      unlistenAll(
        onWindowEvent<OpenDocumentMessage>(
          CHAT_TO_EDITOR.openDocument,
          ({ path }) => void openPathInTab(path),
        ),
      ),
    [openPathInTab],
  );

  const openFileDialog = useCallback(async () => {
    const picked = await fs.openFileDialog(dialogFilters);
    if (picked) await openFile(picked);
  }, [openFile, dialogFilters]);

  // File > Open Recent: an untouched window takes the file as File > Open
  // would; otherwise it opens as a file from outside does.
  const openRecentFile = useCallback(
    async (path: string) => {
      if (windowIsUntouched(liveTabs()))
        await openFile(path, { restoreCaret: true });
      else await windowIpc.openPaths([path]);
    },
    [liveTabs, openFile],
  );

  return {
    restoreRemaining,
    openPathInTab,
    replaceTabWithFile,
    openFile,
    openFileDialog,
    openRecentFile,
  };
}

/**
 * OS opens on an already-running instance in tab mode, pushed to exactly
 * this window; a catch-all listener would open it in every window.
 */
export function useOpenPathsPush(
  openPathInTab: (path: string, open?: OpenOptions) => Promise<void>,
): void {
  useEffect(() => {
    const unlisten = listenToThisWindow<string[]>(
      "open-paths-as-tabs",
      async (event) => {
        // Open Recent from a non-empty window arrives this way too.
        for (const p of event.payload)
          await openPathInTab(p, { restoreCaret: true });
      },
    );
    return unlistenAll(unlisten);
  }, [openPathInTab]);
}

/**
 * Files dropped on this window from a file manager. Each document gets its
 * own tab, never replacing the one being read; only an untouched Untitled
 * tab gives way. Images go to the editor at the drop point, and a folder
 * opens in the sidebar, as Open Folder does.
 */
export function useFileDrop(
  openFile: (path: string) => Promise<void>,
  openPathInTab: (path: string) => Promise<void>,
  openFolder: (path: string) => void,
): void {
  useEffect(() => {
    if (isIOSApp) return;
    const unlisten = listenToThisWebview<{
      paths: string[];
      position: { x: number; y: number };
    }>("tauri://drag-drop", async (event) => {
      const { documents, images } = sortDroppedPaths(event.payload.paths);
      if (images.length > 0)
        window.dispatchEvent(
          new CustomEvent(DROP_IMAGE_FILES_EVENT, {
            detail: {
              paths: images,
              point: dropPointInPage(
                event.payload.position,
                isWindowsPlatform(),
                window.devicePixelRatio,
              ),
            },
          }),
        );
      // What can't be read as text is a folder, opened in the sidebar, or a
      // file that opens nothing, as in File > Open. Only the first may take
      // an untouched draft's place.
      for (const [i, path] of documents.entries())
        await (i === 0 ? openFile : openPathInTab)(path).catch(async () => {
          if (await isFolder(path)) openFolder(path);
        });
    });
    return unlistenAll(unlisten);
  }, [openFile, openPathInTab, openFolder]);
}

/** Whether `path` is a folder: only a folder lists. */
function isFolder(path: string): Promise<boolean> {
  return fs.listDir(path).then(
    () => true,
    () => false,
  );
}
