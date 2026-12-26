import { useEffect } from "react";
import { thisWindow } from "../platform/this-window";
import { statMtime, tabIsDirty, type DocTab } from "./doc-tabs";
import { toEditorText } from "./file-format";
import { flushEditor } from "../editor/editor-flush";
import { unlistenAll } from "../platform/events";
import { FILE_WRITTEN_EVENT } from "../utils/events";
import { fileTextFor } from "./tracked-file";
import { fs } from "../platform/ipc";

// On focus, or when something in the window wrote a file, clean tabs whose
// file changed on disk reload; dirty tabs wait for the save-time prompt.
// While the window shows, the documents on screen are also checked every
// moment, so another app writing one shows up without a click back into
// Moxie. Only `tabsRef` (paths and times as they stand) is read until a file's
// time changes: `liveTabs()` would flush every editor, writing out each long
// document just to learn nothing changed.

/** How often the shown documents' times are read while the window shows. */
const WATCH_MS = 1500;

/** The tabs whose documents are on screen: the one in front, or one per
 *  pane of a split. */
function shownTabIds(): Set<string> {
  return new Set(
    [
      ...document.querySelectorAll<HTMLElement>(
        '[data-active-tab="true"], .split-pane[data-tab-id]',
      ),
    ].map((el) => el.dataset.tabId ?? ""),
  );
}

export function useExternalChangeReload(
  tabsRef: { readonly current: DocTab[] },
  updateTab: (id: string, patch: Partial<DocTab>) => void,
): void {
  useEffect(() => {
    let checking = false;
    let again = false;
    const check = (only?: Set<string>) => {
      if (checking) {
        again = true;
        return;
      }
      checking = true;
      void (async () => {
        for (const initial of tabsRef.current) {
          if (!initial.path || (only && !only.has(initial.id))) continue;
          const path = initial.path;
          const mtime = await statMtime(path);
          // Deleted or unreadable: keep the buffer as-is; Save asks before recreating.
          if (mtime === null) continue;
          const known = tabsRef.current.find((t) => t.id === initial.id);
          if (known && known.diskMtime === null) {
            updateTab(initial.id, { diskMtime: mtime });
            continue;
          }
          if (known && mtime === known.diskMtime) continue;
          // A file on disk actually changed: pull in any edit still in this
          // tab's debounce before deciding whether it is dirty.
          flushEditor(initial.id);
          const tab =
            tabsRef.current.find((t) => t.id === initial.id) ?? initial;
          if (!tab.path) continue;
          if (tabIsDirty(tab)) continue; // dirty: defer to the save-time prompt
          const file = await fs.readTextFile(tab.path).catch(() => null);
          if (file === null) continue;
          const content = toEditorText(file.text);
          // Re-check the live tab: the user may have typed during the read.
          const live = tabsRef.current.find((tb) => tb.id === tab.id);
          if (!live || tabIsDirty(live)) continue;
          // Touched but unchanged (iCloud re-stamps files): a remount would
          // only throw away the open AI conversation.
          if (
            content === live.savedContent ||
            content === fileTextFor(tab.path, live.savedContent)
          ) {
            updateTab(tab.id, { diskMtime: mtime });
            continue;
          }
          updateTab(tab.id, {
            content,
            savedContent: content,
            diskMtime: mtime,
            encoding: file.encoding === "Utf8" ? null : file.encoding,
            reloadKey: live.reloadKey + 1,
          });
        }
      })().finally(() => {
        checking = false;
        if (again) {
          again = false;
          check();
        }
      });
    };
    const unlisten = thisWindow().onFocusChanged(({ payload: focused }) => {
      if (focused) check();
    });
    const checkAll = () => check();
    window.addEventListener(FILE_WRITTEN_EVENT, checkAll);
    const stopFocus = unlistenAll(unlisten);
    const watch = setInterval(() => {
      if (document.visibilityState === "visible") check(shownTabIds());
    }, WATCH_MS);
    return () => {
      window.removeEventListener(FILE_WRITTEN_EVENT, checkAll);
      stopFocus();
      clearInterval(watch);
    };
  }, [updateTab, tabsRef]);
}
