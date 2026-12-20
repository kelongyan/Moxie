import { useEffect, useRef, useState } from "react";
import { tabIsDirty, type DocTab } from "./doc-tabs";
import { createTabIdleTimers } from "./tab-idle-timers";
import { drafts } from "../platform/ipc";

const DEBOUNCE_MS = 3000;
const MAX_WAIT_MS = 30000;

type DraftFlusher = () => Promise<boolean>;
const draftFlushers = new Set<DraftFlusher>();

/** Immediately saves every dirty tab in this window. Returns false when
 *  draft recovery is disabled and something still needs saving. */
export async function flushDraftSnapshots(): Promise<boolean> {
  let ok = true;
  for (const flush of [...draftFlushers]) {
    try {
      if (!(await flush())) ok = false;
    } catch {
      ok = false;
    }
  }
  return ok;
}

interface Snapshot {
  content: string;
  path: string | null;
}

/**
 * Crash recovery: every dirty tab is snapshotted a few seconds after typing
 * settles, or every 30s during a long burst; the snapshot is cleared when the
 * tab is saved or leaves. `enabled` off schedules no new snapshots. Returns a
 * cancel for window teardown, where a late timer would resurrect a
 * discarded document.
 */
export function useDraftAutosave(tabs: DocTab[], enabled: boolean): () => void {
  const [timers] = useState(() =>
    createTabIdleTimers<Snapshot>({
      idleMs: DEBOUNCE_MS,
      maxWaitMs: MAX_WAIT_MS,
      same: (a, b) => a.content === b.content && a.path === b.path,
    }),
  );
  const knownIdsRef = useRef<Set<string>>(new Set());
  const cancel = timers.cancelAll;
  const latest = useRef({ tabs, enabled });
  latest.current = { tabs, enabled };

  useEffect(() => cancel, [cancel]);

  useEffect(() => {
    const flush: DraftFlusher = async () => {
      const dirty = latest.current.tabs.filter(tabIsDirty);
      if (dirty.length === 0) return true;
      if (!latest.current.enabled) return false;
      await Promise.all(
        dirty.map((tab) =>
          drafts.saveDraftSnapshot(tab.id, tab.path, tab.content),
        ),
      );
      return true;
    };
    draftFlushers.add(flush);
    return () => {
      draftFlushers.delete(flush);
    };
  }, []);

  useEffect(() => {
    const seenIds = new Set(tabs.map((tab) => tab.id));

    for (const id of knownIdsRef.current) {
      if (seenIds.has(id)) continue;
      timers.cancel(id);
      void drafts.clearDraftSnapshot(id);
    }
    knownIdsRef.current = seenIds;

    if (!enabled) {
      cancel();
      return;
    }

    for (const tab of tabs) {
      if (!tabIsDirty(tab)) {
        if (timers.cancel(tab.id)) void drafts.clearDraftSnapshot(tab.id);
        continue;
      }
      timers.schedule(
        tab.id,
        { content: tab.content, path: tab.path },
        ({ content, path }) =>
          void drafts.saveDraftSnapshot(tab.id, path, content),
      );
    }
  }, [tabs, enabled, cancel, timers]);

  return cancel;
}
