import { useCallback, useState } from "react";
import { useSettings } from "../prefs/SettingsContext";
import { canExportWithPandoc } from "../platform/capabilities";
import { ContextMenu, type ContextMenuEntry } from "../ui/ContextMenu";
import {
  ExportIcon,
  ImmersiveIcon,
  SettingsIcon,
  SourceCodeIcon,
  SplitViewIcon,
} from "../ui/icons";
import { Tooltip } from "../ui/Tooltip";
import { useCloseOnOutsideClick } from "../utils/hooks/useCloseOnOutsideClick";
import { Presence } from "../ui/usePresence";
import { runMenuAction } from "./menu/app-menu-actions";
import { pandocEntries } from "./menu/app-menu-sections";
import type { MenuNode } from "./menu/app-menu-model";

/** A row of the app-drawn menu, as a context-menu row: the same action,
 *  fired the same way. */
function contextItem(node: MenuNode) {
  if (node === "separator") return "separator" as const;
  const { label, action } = node;
  return {
    label,
    onSelect: () => {
      if (action) runMenuAction(action);
    },
  };
}

/**
 * The window bar's own way to change what is on screen, in the order the row
 * reads: split the page against its source, take the whole screen and step
 * the chrome back, edit the markup itself, send the document out, and the
 * settings behind them all.
 */
export function WindowBarActions({
  sourceMode,
  splitView,
  immersive,
  sourceShortcut,
  splitShortcut,
  immersiveShortcut,
  settingsShortcut,
  onToggleSource,
  onToggleSplit,
  onToggleImmersive,
  onOpenSettings,
}: {
  /** The document on screen is in source mode, without its preview beside
   *  it. */
  sourceMode: boolean;
  splitView: boolean;
  immersive: boolean;
  /** The keys, as each tooltip shows them. */
  sourceShortcut: string;
  splitShortcut: string;
  immersiveShortcut: string;
  settingsShortcut: string;
  onToggleSource: () => void;
  onToggleSplit: () => void;
  onToggleImmersive: () => void;
  onOpenSettings: () => void;
}) {
  const { t } = useSettings();
  const [exporting, setExporting] = useState<{ x: number; y: number } | null>(
    null,
  );
  const close = useCallback(() => setExporting(null), []);
  // The button is the anchor: a second press closes it, and its own rows are
  // inside.
  const anchor = useCloseOnOutsideClick<HTMLDivElement>(
    close,
    true,
    exporting !== null,
  );

  const items: ContextMenuEntry[] = [
    {
      label: t.menuExportPdf,
      onSelect: () => runMenuAction({ native: "export-pdf" }),
    },
    {
      label: t.menuExportHtml,
      onSelect: () => runMenuAction({ native: "export-html" }),
    },
    ...(canExportWithPandoc
      ? [
          "separator" as const,
          {
            label: t.menuExportMore,
            items: pandocEntries(t).map(contextItem),
          },
        ]
      : []),
  ];

  return (
    <div ref={anchor} className="window-bar-actions">
      <Tooltip text={`${t.menuToggleSplitView} (${splitShortcut})`}>
        <button
          type="button"
          className="window-bar-action window-bar-split"
          aria-pressed={splitView}
          aria-label={t.menuToggleSplitView}
          onClick={onToggleSplit}
        >
          <SplitViewIcon />
        </button>
      </Tooltip>
      <Tooltip
        text={`${immersive ? t.menuImmersiveExit : t.menuImmersive} (${immersiveShortcut})`}
      >
        <button
          type="button"
          className="window-bar-pill window-bar-immersive"
          aria-pressed={immersive}
          data-on={immersive || undefined}
          onClick={onToggleImmersive}
        >
          <ImmersiveIcon />
          <span>{immersive ? t.menuImmersiveExit : t.menuImmersive}</span>
        </button>
      </Tooltip>
      <Tooltip text={`${t.menuToggleSourceMode} (${sourceShortcut})`}>
        <button
          type="button"
          className="window-bar-action window-bar-source"
          aria-pressed={sourceMode}
          aria-label={t.menuToggleSourceMode}
          onClick={onToggleSource}
        >
          <SourceCodeIcon />
        </button>
      </Tooltip>
      <Tooltip text={t.menuExport}>
        <button
          type="button"
          className="window-bar-pill window-bar-export"
          aria-haspopup="menu"
          aria-expanded={exporting !== null}
          aria-label={t.menuExport}
          onClick={(e) => {
            if (exporting) return close();
            const rect = e.currentTarget.getBoundingClientRect();
            setExporting({ x: rect.right, y: rect.bottom + 2 });
          }}
        >
          <ExportIcon />
          <span>{t.menuExport}</span>
        </button>
      </Tooltip>
      <Presence show={exporting !== null} exitMs={120}>
        {exporting && (
          <ContextMenu
            x={exporting.x}
            y={exporting.y}
            alignEnd
            items={items}
            heading={t.menuExport}
            onClose={close}
          />
        )}
      </Presence>
      <Tooltip text={`${t.menuSettings} (${settingsShortcut})`}>
        <button
          type="button"
          className="window-bar-action window-bar-settings"
          aria-label={t.menuSettings}
          onClick={onOpenSettings}
        >
          <SettingsIcon />
        </button>
      </Tooltip>
    </div>
  );
}
