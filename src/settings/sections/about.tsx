import { useEffect, useState } from "react";
import { appVersion } from "../../platform/app-info";
import { canAutoUpdate } from "../../platform/capabilities";
import type { Strings } from "../../i18n/strings";
import { links } from "../../platform/ipc";
import {
  UpdateButton,
  UpdateChannelRow,
  UpdateSourceRow,
} from "./update-controls";
import { LinkRow } from "./controls";
import { SettingsGroup } from "../pages/SettingsGroup";
import appIcon from "../../../src-tauri/icons/128x128@2x.png";

/** Settings › General › About Moxie: the app, its version and updates,
 *  its code, where to talk with us, and who made it. */
export function AboutSection({
  t,
  checkNow = false,
}: {
  t: Strings;
  /** Opened from Check for Updates…: check at once. */
  checkNow?: boolean;
}) {
  const [version, setVersion] = useState("");

  useEffect(() => {
    appVersion()
      .then(setVersion)
      .catch(() => setVersion(""));
  }, []);

  return (
    <>
      <div className="settings-about">
        <img className="settings-about-icon" src={appIcon} alt="" />
        <div className="settings-about-name">Moxie</div>
        <div className="settings-about-version">
          {version ? t.aboutVersion.replace("{version}", version) : " "}
        </div>
        <div className="settings-about-credit">{t.aboutMadeBy}</div>
      </div>

      {canAutoUpdate && (
        <SettingsGroup title={t.aboutUpdatesLabel}>
          <div className="settings-about-update-row">
            <UpdateButton t={t} checkOnOpen={checkNow} />
          </div>
          <UpdateSourceRow t={t} />
          <UpdateChannelRow t={t} />
        </SettingsGroup>
      )}

      <SettingsGroup title={t.aboutLinksLabel}>
        <LinkRow
          label="GitHub"
          onOpen={() => void links.openAboutLink("github")}
        />
        <LinkRow
          label={t.aboutGitee}
          onOpen={() => void links.openAboutLink("gitee")}
        />
        <LinkRow
          label="Discord"
          onOpen={() => void links.openAboutLink("discord")}
        />
        <LinkRow
          label={t.aboutQq}
          onOpen={() => void links.openAboutLink("qq")}
        />
      </SettingsGroup>
    </>
  );
}
