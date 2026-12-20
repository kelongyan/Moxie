import { useEffect, useRef, useState } from "react";
import { appVersion } from "../../platform/app-info";
import type { Strings } from "../../i18n/strings";
import { canAutoUpdate } from "../../platform/capabilities";
import type {
  UpdateChannel,
  UpdateSource,
} from "../../platform/update-channel";
import { useSettings } from "../../prefs/SettingsContext";
import { useAppUpdateContext } from "../update/AppUpdateContext";
import { Select } from "../../ui/Select";
import { explainError } from "../../utils/error-explain";
import { SettingRow } from "./controls";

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
  const message = available
    ? `${t.updateAvailable} v${update.latestVersion}`
    : checkState === "latest"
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
        className="text-button settings-about-link"
        disabled={checking}
        onClick={available ? openDialog : () => void check(true)}
      >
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

/** The release mirror preference. Gitee is the default; the other mirror is
 *  always tried automatically if the first fails or lags behind. */
export function UpdateSourceRow({ t }: { t: Strings }) {
  const { settings, setSettings } = useSettings();
  const { selfUpdate } = useAppUpdateContext();
  if (!canAutoUpdate || !selfUpdate) return null;
  return (
    <SettingRow label={t.updateSourceLabel} hint={t.updateSourceHint}>
      <Select
        className="settings-select"
        aria-label={t.updateSourceLabel}
        value={settings.updateSource}
        onChange={(event) =>
          setSettings({ updateSource: event.target.value as UpdateSource })
        }
      >
        <option value="gitee">{t.updateSourceGitee}</option>
        <option value="github">{t.updateSourceGitHub}</option>
      </Select>
    </SettingRow>
  );
}

/** Stable or Beta. Beta also gets release candidates. Hidden where this build
 *  cannot install its own Windows update. */
export function UpdateChannelRow({ t }: { t: Strings }) {
  const { settings, setSettings } = useSettings();
  const { selfUpdate } = useAppUpdateContext();
  if (!canAutoUpdate || !selfUpdate) return null;
  return (
    <>
      <SettingRow label={t.updateChannelLabel}>
        <Select
          className="settings-select"
          aria-label={t.updateChannelLabel}
          value={settings.updateChannel}
          onChange={(event) =>
            setSettings({
              updateChannel: event.target.value as UpdateChannel,
            })
          }
        >
          <option value="stable">{t.updateChannelStable}</option>
          <option value="beta">{t.updateChannelBeta}</option>
        </Select>
      </SettingRow>
      {settings.updateChannel === "stable" && <BackToStable t={t} />}
    </>
  );
}

function BackToStable({ t }: { t: Strings }) {
  const { check } = useAppUpdateContext();
  const [version, setVersion] = useState("");
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    void appVersion()
      .then((value) => setVersion(value ?? ""))
      .catch(() => {});
  }, []);
  if (!version.includes("-")) return null;

  async function goBack() {
    setWorking(true);
    setMessage("");
    try {
      const outcome = await check(true, true);
      if (outcome.status === "none") setMessage(t.backToStableNone);
      else if (outcome.status === "busy") setMessage(t.updateChecking);
      else if (outcome.status === "error")
        setMessage(`${t.updateFailed} ${explainError(outcome.error, t)}`);
    } finally {
      setWorking(false);
    }
  }

  return (
    <SettingRow
      label={t.backToStableLabel}
      hint={t.backToStableHint.replace("{version}", version)}
    >
      <button
        type="button"
        className="text-button settings-inline-button"
        disabled={working}
        onClick={() => void goBack()}
      >
        {t.backToStableButton}
      </button>
      {message && (
        <div className="settings-about-status" role="status">
          {message}
        </div>
      )}
    </SettingRow>
  );
}
