import type { Strings, TextKey } from "../../i18n/strings";
import type { PanelMode } from "../../prefs/SettingsContext";
import { MODES } from "../modes";
import { ModeIcon } from "./mode-icons";

/** Prompts that open a blank document: each fills the composer for the
 *  writer to finish, rather than being sent as it is. */
const STARTERS: TextKey[] = [
  "writingStarterOutline",
  "writingStarterOpening",
  "writingStarterContinue",
  "writingStarterRewrite",
];

/**
 * The empty chat's opening: what the mode does, how a blank document's first
 * text lands, and prompts that fill the composer. When no provider is
 * connected it offers the way to Settings instead.
 */
export function WritingStarter({
  t,
  mode,
  emptyDocument = false,
  connected,
  onDraft,
  onOpenSettings,
}: {
  t: Strings;
  mode: PanelMode;
  /** There is nothing in the document to review yet. */
  emptyDocument?: boolean;
  /** Null until the connection check has answered. */
  connected: boolean | null;
  onDraft: (prompt: string) => void;
  onOpenSettings: () => void;
}) {
  return (
    <div className="agent-panel-empty">
      <span className="agent-panel-empty-mark" aria-hidden="true">
        <ModeIcon key={mode} mode={mode} />
      </span>
      <p className="agent-panel-empty-text" key={mode}>
        {mode === "review" && emptyDocument
          ? t.agentPanelEmptyReviewBlank
          : t[MODES[mode].empty]}
      </p>
      {mode === "write" && (
        <>
          <p className="agent-panel-empty-hint">{t.writingStarterHint}</p>
          {connected === false ? (
            <div className="agent-panel-empty-connect">
              <p>{t.writingStarterConnect}</p>
              <button
                type="button"
                className="inline-chat-action"
                onClick={onOpenSettings}
              >
                {t.writingStarterConnectAction}
              </button>
            </div>
          ) : (
            <div className="agent-panel-empty-starters">
              {STARTERS.map((key) => (
                <button
                  key={key}
                  type="button"
                  className="agent-panel-empty-starter"
                  onClick={() => onDraft(`${t[key]}: `)}
                >
                  {t[key]}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
