import { useEffect } from "react";
import { flushDraftSnapshots } from "../document/draft-autosave";
import { listenToThisWindow, unlistenAll } from "../platform/events";
import { acknowledgeUpdatePrepare } from "../platform/updater";
import { flushPendingWrites } from "../storage/pending-writes";

const UPDATE_PREPARE_EVENT = "moxie-update-prepare";

/** Answers the updater's pre-install request by preserving this window's
 *  dirty documents before the installer closes every window. */
export function useUpdatePreparation(): void {
  useEffect(() => {
    const unlisten = listenToThisWindow<number>(
      UPDATE_PREPARE_EVENT,
      async ({ payload }) => {
        let ok: boolean;
        try {
          ok = await flushDraftSnapshots();
          if (ok) await flushPendingWrites();
        } catch {
          ok = false;
        }
        try {
          await acknowledgeUpdatePrepare(payload, ok);
        } catch {
          // The backend times out and reports a retryable install failure.
        }
      },
    );
    return unlistenAll(unlisten);
  }, []);
}
