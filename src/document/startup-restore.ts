import { useEffect } from "react";
import { useLatest } from "../utils/hooks/useLatest";
import { drafts, windowIpc } from "../platform/ipc";
import { canUseWindows, isIOSApp } from "../platform/capabilities";
import { lastIOSDocument } from "./ios-recents";
import {
  makeBlankTab,
  readDocFromDisk,
  tabIsUntouchedDraft,
  type DocTab,
} from "./doc-tabs";
import type { NewDocumentMode } from "../prefs/SettingsContext";
import { setTabJump } from "../editor/tab-jump";
import { lastCaret } from "./last-carets";
import { isWordDocument } from "./word-import";
import { keptTabsRestored, readKeptTabs, type KeptTab } from "./reload-tabs";
import { showStartupDocument } from "./startup-state";
import { markStartup } from "../platform/startup";
import { basename } from "../utils/path";

// Module-scoped, not a ref: StrictMode runs mount effects twice, and this
// drain is a destructive pull from shared queues. Each window is its own
// webview, so each still drains exactly once.
let drained = false;

export interface StartupRestoreOptions {
  activeTabId: string;
  enableDraftRecovery: boolean;
  newDocumentMode: NewDocumentMode;
  setTabs: (updater: (prev: DocTab[]) => DocTab[]) => void;
  setDraftsRestoredCount: (n: number) => void;
  openPathInTab: (
    path: string,
    open?: { restoreCaret?: boolean },
  ) => Promise<void>;
  openFile: (path: string, open?: { restoreCaret?: boolean }) => Promise<void>;
  /** Adds remaining session tabs together without mounting each in turn. */
  restoreRemaining?: (paths: string[]) => Promise<void>;
  /** Opens `path` in tab `tabId`, in place of what it holds. */
  replaceTabWithFile: (tabId: string, path: string) => Promise<void>;
  /** Reopened documents come back at the caret they were left at. */
  restoreCarets: boolean;
  /** Nothing to open: the start page instead of a blank document. */
  launchStartPage: boolean;
}

/** A kept tab as it was, its text read again from disk unless it had
 *  unsaved text of its own; null once its file is gone. */
async function keptTab(kept: KeptTab): Promise<Partial<DocTab> | null> {
  const shape = {
    path: kept.path,
    draftTitle: kept.draftTitle,
    sourceMode: kept.sourceMode ?? false,
  };
  if (kept.text) return { ...shape, ...kept.text };
  if (!kept.path) return null;
  try {
    const { content, diskMtime, encoding } = await readDocFromDisk(kept.path);
    return { ...shape, content, savedContent: content, diskMtime, encoding };
  } catch {
    return null;
  }
}

/**
 * Everything that can claim this window's initial blank tab at launch, in
 * priority order. Runs once per window: later option changes must not
 * trigger a second drain.
 */
export function useStartupRestore(options: StartupRestoreOptions): void {
  const latest = useLatest(options);
  useEffect(() => {
    if (drained) return;
    drained = true;
    const opts = latest.current;
    // The blank tab's editor may already have mounted and read its content
    // once; moving reloadKey remounts it on the new document, or it would
    // show (and save) the empty one.
    const loadIntoInitialTab = (doc: Partial<DocTab>) =>
      opts.setTabs((prev) =>
        prev.map((tab) =>
          tab.id === opts.activeTabId
            ? { ...tab, ...doc, reloadKey: tab.reloadKey + 1 }
            : tab,
        ),
      );
    // At its last caret, taken by the editor its reloadKey remounts.
    const restoreCaret = (path: string, diskMtime: number | null) => {
      const at = opts.restoreCarets ? lastCaret(path, diskMtime) : null;
      if (at) setTabJump(opts.activeTabId, { kind: "caret", at });
    };
    void (async () => {
      // The page reloaded: the window gets back what it had. Everything
      // below was handed out at its first start.
      const kept = readKeptTabs();
      if (kept) {
        const docs = await Promise.all(kept.tabs.map((tab) => keptTab(tab)));
        const active = docs[kept.active];
        if (active?.path) restoreCaret(active.path, active.diskMtime ?? null);
        opts.setTabs((prev) => {
          const initial = prev.find((tab) => tab.id === opts.activeTabId);
          if (!initial) return prev;
          return docs.flatMap((doc, i) => {
            if (i === kept.active)
              return [
                {
                  ...initial,
                  ...(doc ?? {}),
                  reloadKey: initial.reloadKey + 1,
                },
              ];
            return doc ? [{ ...makeBlankTab(), ...doc }] : [];
          });
        });
        return;
      }
      // A tab dragged out of another window. Checked first: the draft drain
      // below would otherwise re-add it, since its source window clears its
      // snapshot asynchronously.
      const detached = canUseWindows ? await windowIpc.takeDetachedTab() : null;
      if (detached) {
        loadIntoInitialTab(detached);
        return;
      }
      // Recovered drafts from a crash or forced quit, added as extra tabs
      // without stealing focus. Skipped while the privacy toggle is off.
      const draftSnapshots = opts.enableDraftRecovery
        ? ((await drafts.takeDraftSnapshots()) ?? [])
        : [];
      const restored: DocTab[] = [];
      if (draftSnapshots.length > 0) {
        for (const draft of draftSnapshots) {
          if (!draft.path) {
            restored.push({
              ...makeBlankTab(),
              content: draft.content,
              savedContent: "",
            });
            continue;
          }
          try {
            const {
              content: diskContent,
              diskMtime,
              encoding,
            } = await readDocFromDisk(draft.path);
            if (diskContent === draft.content) continue; // disk already matches - nothing to recover
            restored.push({
              ...makeBlankTab(),
              path: draft.path,
              content: draft.content,
              savedContent: diskContent,
              diskMtime,
              encoding,
            });
          } catch {
            // Keep the writing even when its original file can't be checked.
            restored.push({
              ...makeBlankTab(),
              content: draft.content,
              savedContent: "",
              draftTitle: basename(draft.path),
            });
          }
        }
        if (restored.length > 0) {
          opts.setTabs((prev) => [...prev, ...restored]);
          opts.setDraftsRestoredCount(restored.length);
        }
        // The text is now in tabs. A failure to acknowledge leaves the
        // snapshot for the next launch rather than risking its loss.
        await Promise.allSettled(
          draftSnapshots.map((draft) => drafts.clearDraftSnapshot(draft.tabId)),
        );
      }
      // A document with recovered edits opens once, with those edits.
      const recoveredFor = (path: string) =>
        restored.find((tab) => tab.path === path);
      const loadRecoveredIntoInitialTab = (recovered: DocTab) => {
        loadIntoInitialTab({
          path: recovered.path,
          content: recovered.content,
          savedContent: recovered.savedContent,
          diskMtime: recovered.diskMtime,
          draftTitle: recovered.draftTitle,
        });
        opts.setTabs((prev) => prev.filter((tab) => tab.id !== recovered.id));
      };
      if (opts.newDocumentMode === "tab") {
        const paths = await windowIpc.takePendingOpenPaths();
        if (paths.length > 0) {
          const [first, ...rest] = paths;
          try {
            const recovered = recoveredFor(first);
            if (recovered) {
              loadRecoveredIntoInitialTab(recovered);
            } else if (isWordDocument(first)) {
              // Converted into the initial tab.
              await opts.replaceTabWithFile(opts.activeTabId, first);
            } else {
              const {
                content: text,
                diskMtime,
                encoding,
              } = await readDocFromDisk(first);
              restoreCaret(first, diskMtime);
              loadIntoInitialTab({
                path: first,
                content: text,
                savedContent: text,
                diskMtime,
                encoding,
              });
            }
          } catch (error) {
            console.error("[startup-restore]", error);
          }
          showStartupDocument();
          const remaining = rest.filter((path) => !recoveredFor(path));
          if (opts.restoreRemaining) await opts.restoreRemaining(remaining);
          else
            for (const path of remaining)
              await opts.openPathInTab(path, { restoreCaret: true });
          return;
        }
      } else {
        // This window's documents: one opened from outside, or the tabs it
        // had last session.
        const [pending, ...rest] = await windowIpc.takePendingWindowPaths();
        if (pending) {
          try {
            const recovered = recoveredFor(pending);
            if (recovered) loadRecoveredIntoInitialTab(recovered);
            else await opts.openFile(pending, { restoreCaret: true });
          } catch (error) {
            console.error("[startup-restore]", error);
          }
          showStartupDocument();
          const remaining = rest.filter((path) => !recoveredFor(path));
          if (opts.restoreRemaining) await opts.restoreRemaining(remaining);
          else
            for (const path of remaining)
              await opts.openPathInTab(path, { restoreCaret: true });
          return;
        }
      }
      // iOS: the document that was open last time.
      const last = isIOSApp ? await lastIOSDocument() : null;
      // Its recovered tab takes the initial one's place, so it doesn't open
      // twice.
      const recovered = last ? recoveredFor(last) : undefined;
      if (recovered) {
        loadRecoveredIntoInitialTab(recovered);
        return;
      }
      if (last) {
        try {
          const {
            content: text,
            diskMtime,
            encoding,
          } = await readDocFromDisk(last);
          restoreCaret(last, diskMtime);
          loadIntoInitialTab({
            path: last,
            content: text,
            savedContent: text,
            diskMtime,
            encoding,
          });
          return;
        } catch {
          // Moved or deleted since: start blank.
        }
      }
      // Only recovered drafts: the first takes the blank tab instead of an
      // empty "Untitled" beside them.
      if (restored.length > 0) {
        loadRecoveredIntoInitialTab(restored[0]);
        return;
      }
      // Nothing claimed the blank tab: the start page, where that is on.
      if (opts.launchStartPage && canUseWindows) {
        opts.setTabs((prev) =>
          prev.map((tab) =>
            tab.id === opts.activeTabId && tabIsUntouchedDraft(tab)
              ? { ...tab, start: true }
              : tab,
          ),
        );
      }
    })()
      .catch((error) => console.error("[startup-restore]", error))
      .finally(() => {
        keptTabsRestored();
        markStartup("restored");
      });
  }, [latest]);
}
