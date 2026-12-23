import { LanguageWelcome } from "../onboarding/LanguageWelcome";
import type { Settings } from "../prefs/SettingsContext";
import { Presence } from "../ui/usePresence";

/** The first-run language welcome, over the window until a language is
 *  chosen. */
export function OnboardingLayers({
  settings,
  setSettings,
}: {
  settings: Settings;
  setSettings: (patch: Partial<Settings>) => void;
}) {
  return (
    <Presence show={!settings.languageChosen} exitMs={200}>
      {!settings.languageChosen && (
        <LanguageWelcome
          language={settings.language}
          onLanguage={(language) => setSettings({ language })}
          onContinue={() => setSettings({ languageChosen: true })}
        />
      )}
    </Presence>
  );
}
