import { useCallback, useRef, useState } from "react";
import { useSettings } from "../prefs/SettingsContext";
import { canExportWithPandoc } from "../platform/capabilities";
import { ContextMenu, type ContextMenuEntry } from "../ui/ContextMenu";
import {
  ExportIcon,
  ImmersiveIcon,
  MoreIcon,
  SourceCodeIcon,
  SplitViewIcon,
} from "../ui/icons";
import { Tooltip } from "../ui/Tooltip";
import { useCloseOnOutsideClick } from "../utils/hooks/useCloseOnOutsideClick";
import { Presence } from "../ui/usePresence";
import { runMenuAction } from "./menu/app-menu-actions";
import { pandocEntries } from "./menu/app-menu-sections";
import { MoreMenu } from "./menu/MoreMenu";
import type { MenuNode } from "./menu/app-menu-model";
import type { MenuChecks } from "./menu/app-menu-model";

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
 * rest of the app's commands behind the last one.
 */
export function WindowBarActions({
  sourceMode,
  splitView,
  immersive,
  sourceShortcut,
  splitShortcut,
  immersiveShortcut,
  checks,
  onToggleSource,
  onToggleSplit,
  onToggleImmersive,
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
  /** Which view modes are on, for the menu's check marks. */
  checks?: MenuChecks;
  onToggleSource: () => void;
  onToggleSplit: () => void;
  onToggleImmersive: () => void;
}) {
  const { t } = useSettings();
  const [exporting, setExporting] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const close = useCallback(() => setExporting(null), []);
  // What had the focus before the menu took it, to give it back.
  const focusOnClose = useRef<HTMLElement | null>(null);
  const closeMore = useCallback(() => {
    setMore(null);
    focusOnClose.current?.focus();
    focusOnClose.current = null;
  }, []);
  // The button is the anchor: a second press closes it, and its own rows are
  // inside.
  const anchor = useCloseOnOutsideClick<HTMLDivElement>(
    close,
    true,
    exporting !== null,
  );
  const moreAnchor = useCloseOnOutsideClick<HTMLDivElement>(
    closeMore,
    true,
    more !== null,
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
          className="window-bar-action window-bar-immersive"
          aria-pressed={immersive}
          aria-label={immersive ? t.menuImmersiveExit : t.menuImmersive}
          onClick={onToggleImmersive}
        >
          <ImmersiveIcon />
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
          className="window-bar-action window-bar-export"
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
      <div ref={moreAnchor} className="window-bar-more-anchor">
        <Tooltip text={t.moreMenu}>
          <button
            type="button"
            className="window-bar-action window-bar-more"
            aria-haspopup="menu"
            aria-expanded={more !== null}
            aria-label={t.moreMenu}
            onClick={(e) => {
              if (more) return closeMore();
              // The menu takes the focus for its search box; closing it
              // hands the focus straight back, so the caret never moves.
              focusOnClose.current =
                document.activeElement as HTMLElement | null;
              const rect = e.currentTarget.getBoundingClientRect();
              // Its right edge is the button's, so the panel hangs under it
              // rather than past the window's edge; and it starts below the
              // window bar, so its own search box is not under it.
              setMore({ x: rect.right, y: barBottom() });
            }}
          >
            <MoreIcon />
          </button>
        </Tooltip>
        <Presence show={more !== null} exitMs={120}>
          {more && (
            <MoreMenu
              x={more.x}
              y={more.y}
              onClose={closeMore}
              checks={checks}
            />
          )}
        </Presence>
      </div>
    </div>
  );
}

/**
 * Where the window bar's underside is, so the overflow menu starts below it
 * rather than under its own search box.
 */
function barBottom(): number {
  const bar = document.querySelector<HTMLElement>(".window-bar");
  return bar ? bar.getBoundingClientRect().bottom : 0;
}
