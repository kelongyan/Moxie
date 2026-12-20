import type { ComponentType } from "react";
import type { Strings } from "../i18n/strings";
import { hasMoxieAi, isIOSApp } from "../platform/capabilities";
import { AiPage } from "./pages/AiPage";
import { EditorPage } from "./pages/EditorPage";
import { GeneralPage } from "./pages/GeneralPage";
import { ShortcutsPage } from "./pages/ShortcutsPage";
import type { SettingsPageProps } from "./pages/types";
import { AboutSection } from "./sections/about";
import { PrivacySection } from "./sections/privacy";

/** A Settings page: its id, its name in the navigation, whether this
 *  platform shows it, and its component. */
export interface SettingsPageDef {
  id: string;
  label: (t: Strings) => string;
  /** Left out where it means nothing (Shortcuts on a phone). */
  available?: () => boolean;
  Page: ComponentType<SettingsPageProps>;
}

const BUILT_IN: SettingsPageDef[] = [
  { id: "general", label: (t) => t.navGeneral, Page: GeneralPage },
  { id: "editor", label: (t) => t.navEditor, Page: EditorPage },
  {
    id: "ai",
    label: (t) => t.navAi,
    available: () => hasMoxieAi,
    Page: AiPage,
  },
  {
    id: "shortcuts",
    label: (t) => t.navShortcuts,
    // A phone has no keyboard to bind shortcuts on.
    available: () => !isIOSApp,
    Page: ShortcutsPage,
  },
  {
    id: "privacy",
    label: (t) => t.navPrivacy,
    Page: ({ t }) => <PrivacySection t={t} />,
  },
  {
    id: "about",
    label: (t) => t.navAbout,
    Page: ({ t, checkNow, indexing }) => (
      <AboutSection t={t} checkNow={!indexing && checkNow} />
    ),
  },
];

export function settingsPages(): SettingsPageDef[] {
  return BUILT_IN.filter((p) => p.available?.() ?? true);
}

export function settingsPage(id: string): SettingsPageDef | undefined {
  return settingsPages().find((p) => p.id === id);
}
