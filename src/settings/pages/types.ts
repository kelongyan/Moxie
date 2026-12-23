import type { Strings } from "../../i18n/strings";
import type { FixedShortcutGroup } from "../../app/fixed-shortcuts";
import type { Settings, useSettings } from "../../prefs/SettingsContext";

export interface SettingsPageProps {
  t: Strings;
  settings: Settings;
  setSettings: ReturnType<typeof useSettings>["setSettings"];
  /** The iPhone's layout. */
  phone: boolean;
  /** "125 %" in French, "125%" in English. */
  percent: Intl.NumberFormat;
  /** Whether the window has room for the AI's margin. */
  marginAvailable: boolean;
  /** The desktop without that room: the margin's rows say so. */
  noMargin: boolean;
  /** Opens a document in the editor. */
  onOpenFile: (path: string) => void;
  /** Closes Settings (a page whose action opens something behind it). */
  onClose: () => void;
  /** The document in front, for what its project sets. */
  docPath?: string | null;
  /** The shortcuts that can't be changed. */
  fixedShortcuts: FixedShortcutGroup[];
  /** Opened from Check for Updates… in the app menu: run the check once. */
  checkNow?: boolean;
  /** Rendered for the settings search to read, not to be shown. */
  indexing?: boolean;
}
