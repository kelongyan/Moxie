import type { Settings } from "../prefs/SettingsContext";

/** What Moxie AI may do now: the master switch over each feature's own
 *  setting. Always read this, never a feature's setting alone. */
export function aiFeatures(
  settings: Pick<
    Settings,
    "moxieAi" | "enableCompletion" | "enableGrammarCheck" | "enableAskAi"
  >,
) {
  const on = settings.moxieAi;
  return {
    on,
    completion: on && settings.enableCompletion,
    grammar: on && settings.enableGrammarCheck,
    chat: on && settings.enableAskAi,
  };
}
