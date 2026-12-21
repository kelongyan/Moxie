import type { SettingsPageProps } from "./types";
import { SettingsGroup } from "./SettingsGroup";
import {
  type HeadingAction,
  type ShortcutAction,
} from "../../prefs/SettingsContext";
import {
  ShortcutRow,
  FixedShortcutList,
  headingLabels,
  plain,
} from "../sections/shortcut-rows";

/** Shortcuts: the ones that can be changed, by group, then the fixed ones. */
export function ShortcutsPage({
  t,
  settings,
  setSettings,
  fixedShortcuts,
}: SettingsPageProps) {
  return (
    <>
      {/* Most used first: finding, moving between tabs, the window's panels
            and modes, then the AI's keys. */}
      {(
        [
          [
            t.shortcutEditorGroupLabel,
            [
              ["commandPalette", t.shortcutCommandPalette],
              ["findReplace", plain(t.menuFindReplace)],
              ["searchFiles", t.shortcutSearchFiles],
              ["nextTab", t.shortcutNextTab],
              ["previousTab", t.shortcutPreviousTab],
            ],
          ],
          [
            t.settingsViewGroup,
            [
              ["toggleSidebar", t.menuToggleSidebar],
              ["toggleAgentPanel", t.menuToggleAgentPanel],
              ["toggleSplitView", t.menuToggleSplitView],
              ["toggleSourceMode", t.menuViewSource],
              ["toggleTypewriterMode", t.menuViewTypewriter],
              ["toggleZenMode", t.menuToggleZenMode],
              ["toggleImmersive", t.menuImmersive],
              ["splitEditor", t.shortcutSplitEditor],
            ],
          ],
          [
            t.shortcutAiGroupLabel,
            [
              ["toggleMoxieAi", t.shortcutToggleMoxieAi],
              ["triggerCompletion", t.shortcutTriggerCompletion],
              ["triggerGrammarCheck", t.shortcutTriggerGrammarCheck],
              ["toggleFloatingChat", t.shortcutToggleFloatingChat],
            ],
          ],
        ] satisfies [string, [ShortcutAction, string][]][]
      ).map(([title, rows]) => (
        <SettingsGroup key={title} title={title}>
          {rows.map(([action, label]) => (
            <ShortcutRow
              key={action}
              label={label}
              action={action}
              shortcuts={settings.shortcuts}
              setSettings={setSettings}
              t={t}
              fixed={fixedShortcuts}
            />
          ))}
        </SettingsGroup>
      ))}
      <SettingsGroup title={t.shortcutHeadingsGroupLabel}>
        {Object.entries(headingLabels(t)).map(([action, label]) => (
          <ShortcutRow
            key={action}
            label={label}
            action={action as HeadingAction}
            shortcuts={settings.shortcuts}
            setSettings={setSettings}
            t={t}
            fixed={fixedShortcuts}
          />
        ))}
      </SettingsGroup>
      {fixedShortcuts.length > 0 && (
        <SettingsGroup title={t.shortcutFixedGroupLabel}>
          <FixedShortcutList groups={fixedShortcuts} />
        </SettingsGroup>
      )}
    </>
  );
}
