import { useCallback, useEffect, useRef, useState } from "react";
import { checkChannel, selfUpdateAllowed } from "../platform/distribution";
import { canAutoUpdate } from "../platform/capabilities";
import {
  checkForUpdate,
  dismissUpdatePrompt,
  shouldShowUpdatePrompt,
  type UpdateInfo,
  type UpdateSource,
} from "../platform/updater";
import type { UpdateChannel } from "../platform/update-channel";
import { currentStrings } from "../i18n/current";
import { explainError } from "../utils/error-explain";

export type UpdateCheckState = "idle" | "checking" | "latest" | "error";

export type UpdateCheckResult =
  | { status: "found"; update: UpdateInfo }
  | { status: "none" }
  | { status: "busy" }
  | { status: "error"; error: unknown }
  | { status: "skipped" };

function canAutoPrompt(): boolean {
  if (typeof document === "undefined") return true;
  if (!document.hasFocus()) return false;
  if (
    document.querySelector(
      '[aria-modal="true"], .settings-panel, [role="listbox"]',
    )
  )
    return false;
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    (active.isContentEditable || active.matches("input, textarea, select"))
  )
    return false;
  return true;
}

/**
 * The window's updater state. Gitee is the default source and GitHub is the
 * automatic fallback; the selected channel is stable or beta. Automatic checks
 * are silent and only open the dialog when the user has not dismissed that
 * version today.
 */
export function useAppUpdate(
  channel: UpdateChannel = "stable",
  source: UpdateSource = "gitee",
) {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkState, setCheckState] = useState<UpdateCheckState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [selfUpdate, setSelfUpdate] = useState(true);
  const requestGeneration = useRef(0);
  const manualInFlight = useRef(false);

  const check = useCallback(
    async (
      manual = false,
      backToStable = false,
    ): Promise<UpdateCheckResult> => {
      if (!canAutoUpdate) return { status: "skipped" };
      if (manual && manualInFlight.current) return { status: "busy" };
      if (!manual && manualInFlight.current) return { status: "busy" };

      const generation = ++requestGeneration.current;
      if (manual) manualInFlight.current = true;
      setChecking(true);
      if (manual) {
        setCheckState("checking");
        setError(null);
      }
      try {
        const allowed = await selfUpdateAllowed();
        if (generation !== requestGeneration.current)
          return { status: "skipped" };
        setSelfUpdate(allowed);
        const found = await checkForUpdate({
          channel: checkChannel(channel, allowed),
          source,
          backToStable,
        });
        if (generation !== requestGeneration.current)
          return { status: "skipped" };
        if (!found) {
          if (manual) setUpdate(null);
          if (manual) setCheckState("latest");
          return { status: "none" };
        }
        setUpdate(found);
        setError(null);
        if (manual) setCheckState("idle");
        if (
          allowed &&
          (manual ||
            (backToStable
              ? true
              : shouldShowUpdatePrompt(found.latestVersion) && canAutoPrompt()))
        )
          setDialogOpen(true);
        return { status: "found", update: found };
      } catch (err) {
        if (generation !== requestGeneration.current)
          return { status: "skipped" };
        if (manual) {
          setCheckState("error");
          setError(explainError(err, currentStrings()));
        }
        return { status: "error", error: err };
      } finally {
        if (manual) manualInFlight.current = false;
        if (generation === requestGeneration.current) setChecking(false);
      }
    },
    [channel, source],
  );
  const checkRef = useRef(check);
  checkRef.current = check;

  useEffect(() => {
    if (!canAutoUpdate) return;
    requestGeneration.current += 1;
    setUpdate(null);
    setDialogOpen(false);
    setChecking(false);
    setCheckState("idle");
    setError(null);
    let cancelled = false;
    const silentCheck = () => {
      if (!cancelled) void checkRef.current(false);
    };
    const first = window.setTimeout(silentCheck, 3000);
    const timer = window.setInterval(silentCheck, 4 * 60 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [channel, source]);

  function openDialog() {
    if (update) setDialogOpen(true);
  }

  function closeDialog() {
    if (update) dismissUpdatePrompt(update.latestVersion);
    setDialogOpen(false);
  }

  return {
    update,
    dialogOpen,
    checking,
    checkState,
    error,
    selfUpdate,
    check,
    openDialog,
    closeDialog,
    dismiss: closeDialog,
  };
}
