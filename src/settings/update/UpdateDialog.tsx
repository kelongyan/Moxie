import { useId, useState } from "react";
import { useSettings } from "../../prefs/SettingsContext";
import { currentStrings } from "../../i18n/current";
import { explainError } from "../../utils/error-explain";
import { flushPendingWrites } from "../../storage/pending-writes";
import { flushDraftSnapshots } from "../../document/draft-autosave";
import { useModalDialog } from "../../ui/useModalDialog";
import { usePresence } from "../../ui/usePresence";
import { CloseIcon, DownloadIcon, ExternalLinkIcon } from "../../ui/icons";
import {
  downloadUpdate,
  launchInstallerAndExit,
  openUpdateDownloadPage,
  prepareUpdateForInstall,
  type DownloadEvent,
  type UpdateInfo,
} from "../../platform/updater";
import { useAppUpdateContext } from "./AppUpdateContext";
import { ReleaseNotes } from "./ReleaseNotes";
import { useUpdateDialogController } from "./useUpdateDialogController";
import "./update-dialog.css";

type Phase =
  | "available"
  | "connecting"
  | "downloading"
  | "verifying"
  | "cancelling"
  | "cancelled"
  | "ready"
  | "launching"
  | "downloadFailed"
  | "installFailed";

interface State {
  phase: Phase;
  downloadedBytes?: number;
  totalBytes?: number;
  speedBps?: number;
  installerPath?: string;
  verified?: boolean;
  message?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${Math.floor(bytes)} B`;
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  return `${(bytes / 1024 ** index).toFixed(1)} ${units[index]}`;
}

const PHASE_LABEL: Record<Phase, keyof ReturnType<typeof currentStrings>> = {
  available: "updatePhaseAvailable",
  connecting: "updatePhaseConnecting",
  downloading: "updatePhaseDownloading",
  verifying: "updatePhaseVerifying",
  cancelling: "updatePhaseCancelling",
  cancelled: "updatePhaseCancelled",
  ready: "updatePhaseReady",
  launching: "updatePhaseLaunching",
  downloadFailed: "updatePhaseDownloadFailed",
  installFailed: "updatePhaseInstallFailed",
};

/** Mounted once per window. The update state lives in AppUpdateContext. */
export function UpdateDialogHost() {
  const { update, dialogOpen, closeDialog } = useAppUpdateContext();
  if (!update) return null;
  return (
    <UpdateDialog
      key={update.latestVersion}
      open={dialogOpen}
      updateInfo={update}
      onClose={closeDialog}
    />
  );
}

function UpdateDialog({
  open,
  updateInfo,
  onClose,
}: {
  open: boolean;
  updateInfo: UpdateInfo;
  onClose: () => void;
}) {
  const { t } = useSettings();
  const [state, setState] = useState<State>({ phase: "available" });
  const [browserError, setBrowserError] = useState<string | null>(null);
  const titleId = useId();
  const phase = state.phase;
  const transferring =
    phase === "connecting" || phase === "downloading" || phase === "verifying";
  const downloading = transferring || phase === "cancelling";
  const installing = phase === "launching";
  const canClose = !downloading && !installing;
  const canInstall = phase === "ready" || phase === "installFailed";
  const failed = phase === "downloadFailed" || phase === "installFailed";
  const percentage =
    phase === "downloading" && (state.totalBytes ?? 0) > 0
      ? Math.min(100, ((state.downloadedBytes ?? 0) / state.totalBytes!) * 100)
      : undefined;
  const presence = usePresence(open, { exitMs: 160 });
  const modal = useModalDialog(
    () => {
      if (canClose) onClose();
    },
    open,
    ".update-dialog-primary",
  );
  const { operation, cancelRef, primaryRef } = useUpdateDialogController(
    open,
    downloading && phase !== "cancelling"
      ? "cancel"
      : installing || phase === "cancelling"
        ? "dialog"
        : "primary",
    modal.ref,
  );

  async function startDownload() {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setState({ phase: "connecting" });
    try {
      const expectedSha256 = updateInfo.sha256;
      if (!expectedSha256) {
        setState({
          phase: "downloadFailed",
          message: t.updateDetailReadyUnverified,
        });
        return;
      }
      const result = await downloadUpdate(
        updateInfo.downloadUrl,
        expectedSha256,
        controller.signal,
        (event: DownloadEvent) => {
          if (event.phase === "connecting") setState({ phase: "connecting" });
          else if (event.phase === "downloading")
            setState({
              phase: "downloading",
              downloadedBytes: event.downloadedBytes,
              totalBytes: event.totalBytes,
              speedBps: event.speedBps,
            });
          else setState({ phase: "verifying" });
        },
      );
      setState(
        result.status === "ready"
          ? {
              phase: "ready",
              installerPath: result.installerPath,
              verified: result.verified,
            }
          : { phase: "cancelled" },
      );
    } catch (error) {
      setState({
        phase: "downloadFailed",
        message: explainError(error, currentStrings()),
      });
    } finally {
      operation.current = null;
    }
  }

  function cancelDownload() {
    if (
      !(operation.current instanceof AbortController) ||
      operation.current.signal.aborted
    )
      return;
    setState((previous) => ({ ...previous, phase: "cancelling" }));
    operation.current.abort();
  }

  async function installUpdate() {
    if (operation.current || (!state.installerPath && !canInstall)) return;
    const installerPath = state.installerPath;
    if (!installerPath) return;
    operation.current = "install";
    setState((previous) => ({
      ...previous,
      phase: "launching",
      message: undefined,
    }));
    try {
      if (!(await flushDraftSnapshots())) {
        throw new Error(t.updateSaveBeforeInstall);
      }
      await flushPendingWrites();
      await prepareUpdateForInstall();
      await launchInstallerAndExit(installerPath);
      setState((previous) => ({ ...previous, phase: "ready" }));
      onClose();
    } catch (error) {
      setState((previous) => ({
        ...previous,
        phase: "installFailed",
        message: explainError(error, currentStrings()),
      }));
    } finally {
      operation.current = null;
    }
  }

  async function openInBrowser() {
    setBrowserError(null);
    try {
      await openUpdateDownloadPage(updateInfo.downloadUrl);
    } catch (error) {
      setBrowserError(explainError(error, currentStrings()));
    }
  }

  const label = String(t[PHASE_LABEL[phase]]);
  const detail =
    phase === "available"
      ? t.updateDetailAvailable
      : phase === "cancelled"
        ? t.updateDetailCancelled
        : phase === "ready"
          ? state.verified === false
            ? t.updateDetailReadyUnverified
            : t.updateDetailReady
          : phase === "launching"
            ? t.updateDetailLaunching
            : phase === "downloadFailed"
              ? t.updateDetailDownloadFailed
              : phase === "installFailed"
                ? t.updateDetailInstallFailed
                : "";

  if (!presence.mounted) return null;

  return (
    <div className="update-dialog-layer">
      <div
        ref={presence.ref}
        data-state={presence.state}
        inert={presence.state === "closing" || undefined}
        className="update-dialog-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && canClose) onClose();
        }}
      >
        <div
          ref={modal.ref}
          tabIndex={modal.tabIndex}
          onKeyDown={modal.onKeyDown}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="update-dialog"
        >
          <header className="update-dialog-header">
            <div>
              <h2 id={titleId}>{t.updateDialogTitle}</h2>
              <div
                className="update-dialog-version"
                aria-label={t.updateVersionLine
                  .replace("{current}", updateInfo.currentVersion)
                  .replace("{latest}", updateInfo.latestVersion)}
              >
                <span>v{updateInfo.currentVersion}</span>
                <span aria-hidden="true">→</span>
                <strong>v{updateInfo.latestVersion}</strong>
              </div>
            </div>
            <button
              type="button"
              className="update-dialog-close"
              aria-label={t.windowClose}
              disabled={!canClose}
              onClick={onClose}
            >
              <CloseIcon />
            </button>
          </header>

          <div className="update-dialog-body">
            <div className="update-dialog-status">
              <div className="update-dialog-state">
                <span
                  className={`update-dialog-state-dot is-${phase}`}
                  aria-hidden="true"
                />
                <span role="status">{label}</span>
                {percentage !== undefined && (
                  <span className="update-dialog-percent" aria-hidden="true">
                    {Math.floor(percentage)}%
                  </span>
                )}
              </div>
              {transferring && (
                <div
                  className="update-dialog-progress"
                  role="progressbar"
                  aria-label={t.updateProgress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={
                    phase === "verifying"
                      ? 100
                      : percentage === undefined
                        ? undefined
                        : Math.floor(percentage)
                  }
                >
                  <div
                    className="update-dialog-progress-fill"
                    data-indeterminate={
                      phase !== "verifying" && percentage === undefined
                    }
                    style={{
                      transform:
                        phase === "verifying"
                          ? "scaleX(1)"
                          : percentage === undefined
                            ? undefined
                            : `scaleX(${percentage / 100})`,
                    }}
                  />
                </div>
              )}
              {phase === "downloading" && (
                <div className="update-dialog-transfer">
                  <span>
                    {state.totalBytes
                      ? `${formatBytes(state.downloadedBytes ?? 0)} / ${formatBytes(state.totalBytes)}`
                      : formatBytes(state.downloadedBytes ?? 0)}
                  </span>
                  {!!state.speedBps && (
                    <span>{formatBytes(state.speedBps)}/s</span>
                  )}
                </div>
              )}
              {detail && <p className="update-dialog-detail">{detail}</p>}
              {phase === "ready" && state.verified === true && (
                <p className="update-dialog-verified">{t.updateVerified}</p>
              )}
              {failed && state.message && (
                <details className="update-dialog-details">
                  <summary>{t.updateViewReason}</summary>
                  <p>{state.message}</p>
                </details>
              )}
              {browserError && (
                <details className="update-dialog-details">
                  <summary>{t.updateBrowserFailed}</summary>
                  <p>{browserError}</p>
                </details>
              )}
            </div>

            {updateInfo.notes && (
              <details className="update-dialog-notes" open>
                <summary>{t.updateReleaseNotes}</summary>
                <ReleaseNotes markdown={updateInfo.notes} />
              </details>
            )}
          </div>

          <footer className="update-dialog-footer">
            <button
              type="button"
              className="update-dialog-link"
              disabled={downloading || installing}
              onClick={() => void openInBrowser()}
            >
              <ExternalLinkIcon />
              {t.updateBrowserDownload}
            </button>
            <div className="update-dialog-actions">
              {downloading ? (
                <button
                  ref={cancelRef}
                  type="button"
                  className="update-dialog-button"
                  disabled={phase === "cancelling"}
                  onClick={cancelDownload}
                >
                  {t.updateCancelDownload}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="update-dialog-button"
                    disabled={!canClose}
                    onClick={onClose}
                  >
                    {t.updateLater}
                  </button>
                  <button
                    ref={primaryRef}
                    type="button"
                    className="update-dialog-button update-dialog-primary"
                    disabled={installing}
                    onClick={
                      canInstall
                        ? () => void installUpdate()
                        : () => void startDownload()
                    }
                  >
                    {!canInstall && !installing && <DownloadIcon />}
                    {phase === "installFailed"
                      ? t.updateRetryInstall
                      : canInstall || installing
                        ? t.updateInstallNow
                        : phase === "downloadFailed"
                          ? t.updateRetryDownload
                          : t.updateDownload}
                  </button>
                </>
              )}
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
