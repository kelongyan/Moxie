import { useEffect, useRef } from "react";
import type { Strings } from "../../i18n/strings";
import { canAutoUpdate } from "../../platform/capabilities";
import { DownloadIcon, RefreshIcon } from "../../ui/icons";
import { useAppUpdateContext } from "../update/AppUpdateContext";

/** The manual "Check for Updates" action. It reports "already latest" and
 *  failures explicitly, unlike the silent background check. */
export function UpdateButton({
  t,
  checkOnOpen = false,
}: {
  t: Strings;
  checkOnOpen?: boolean;
}) {
  const { update, checking, checkState, error, selfUpdate, check, openDialog } =
    useAppUpdateContext();
  const checked = useRef(false);
  useEffect(() => {
    if (!checkOnOpen || checked.current) return;
    checked.current = true;
    void check(true);
  }, [checkOnOpen, check]);

  if (!canAutoUpdate) return null;
  const available = !!update && selfUpdate;
  const message =
    checkState === "latest"
      ? t.updateLatest
      : checkState === "error"
        ? `${t.updateFailed} ${error ?? ""}`
        : update && !selfUpdate
          ? `${t.updateAvailable} v${update.latestVersion} ${t.updateViaPackageManager}`
          : "";
  return (
    <>
      <button
        type="button"
        className="text-button settings-inline-button settings-update-button"
        disabled={checking}
        onClick={available ? openDialog : () => void check(true)}
      >
        {available ? <DownloadIcon /> : <RefreshIcon />}
        {available
          ? t.updateViewUpdate.replace("{version}", update.latestVersion)
          : checking
            ? t.updateChecking
            : t.updateCheckButton}
      </button>
      {message && (
        <div
          className={`settings-about-status${checkState === "error" ? " settings-error" : ""}`}
          role="status"
        >
          {message}
        </div>
      )}
    </>
  );
}
