import type { ComponentProps, ReactNode } from "react";
import { useSettings } from "../prefs/SettingsContext";
import { WindowCaptionButtons } from "../ui/WindowCaptionButtons";
import type { MenuChecks } from "./menu/app-menu-model";
import { AppMenuButton } from "./WindowControls";
import { WindowBarActions } from "./WindowBarActions";
import { MenuBar } from "./menu/MenuBar";
import { appDrawsWindowFrame } from "../platform/window-chrome";
import { Tooltip } from "../ui/Tooltip";
import { MoxieAiButton } from "../ai/MoxieAiSwitch";
import { isIOSApp } from "../platform/capabilities";
import { LockIcon, SidebarToggleIcon } from "../ui/icons";
import { useFullscreenMark } from "./useFullscreenMark";
import { useTitleRoom } from "./useTitleRoom";
import { usePhoneLayout } from "../ui/usePhoneLayout";
import { PageSwitch } from "../mobile/PageSwitch";
import { usePageSwipe } from "../mobile/usePageSwipe";

/**
 * The window's one top strip, laid out the way Blue Editor's is: what opens
 * and changes the document on the left, the readouts, the window's buttons
 * and the caption on the right, and the empty stretch between them for
 * dragging the window.
 *
 * It is a real layout row (an overlay title bar hides the native drag area).
 * Where the OS draws no frame it is also the caption and the app menu, and
 * while the window shows one column of documents its tabs live here too
 * (`tabs`), so the page starts right underneath them.
 */
export function WindowBar({
  menuChecks,
  title,
  dirty,
  largeDoc,
  words,
  sidebarOpen,
  sidebarShortcut,
  onToggleSidebar,
  showAgentToggle,
  agentOpen,
  agentShortcut,
  onToggleAgent,
  onToggleReadOnly,
  tabs,
  view,
}: {
  menuChecks: MenuChecks;
  title: string;
  dirty: boolean;
  largeDoc: boolean;
  words: number;
  sidebarOpen: boolean;
  /** The sidebar's shortcut, as shown in the button's tooltip. */
  sidebarShortcut: string;
  onToggleSidebar: () => void;
  /** The AI panel can be opened: Moxie AI is on, and so is its chat. */
  showAgentToggle: boolean;
  agentOpen: boolean;
  /** The AI panel's shortcut, as shown in the button's tooltip. */
  agentShortcut: string;
  onToggleAgent: () => void;
  /** The padlock beside a read-only document's title turns it off. */
  onToggleReadOnly: () => void;
  /** The window's tabs, in the row rather than in a bar of their own below
   *  it. Left out while a pane split gives every pane its bar, and on a
   *  phone. */
  tabs?: ReactNode;
  /** The split, immersive, source, export and settings buttons; null where
   *  the row has no room for them. */
  view?: ComponentProps<typeof WindowBarActions> | null;
}) {
  const { t, settings } = useSettings();
  useFullscreenMark();
  const menuBar = appDrawsWindowFrame && settings.menuBarShown;
  // A phone switches between the document and Moxie AI as two pages: the
  // capsule takes the AI button's place, and the word count goes into the
  // menu to leave the row to the title.
  const phone = usePhoneLayout();
  const pages = phone && settings.moxieAi && showAgentToggle;
  // An iPad keeps the docked panel, with the same edge swipes.
  usePageSwipe(
    isIOSApp && settings.moxieAi && showAgentToggle,
    agentOpen,
    onToggleAgent,
  );
  const { titleRef, statusRef } = useTitleRoom();
  // The padlock that turns reading mode off: beside the title where there is
  // one, and at the head of the status where the tabs took it.
  const lock = menuChecks.readOnly && (
    <Tooltip text={t.readOnlyLock}>
      <button
        type="button"
        className="window-bar-lock"
        aria-label={t.readOnlyLock}
        onClick={onToggleReadOnly}
      >
        <LockIcon />
      </button>
    </Tooltip>
  );
  return (
    <>
      {/* The frosted bar's glass, layered under it: see window-bar.css. */}
      <div className="window-bar-glass" aria-hidden>
        <i />
        <i />
        <i />
      </div>
      <header className="window-bar" data-tauri-drag-region>
        <div className="window-bar-lead" data-tauri-drag-region>
          {menuBar ? (
            <>
              <MenuBar checks={menuChecks} />
              {/* For a window too narrow for the titles. */}
              <span className="window-menu-fallback">
                <AppMenuButton checks={menuChecks} />
              </span>
            </>
          ) : (
            <AppMenuButton
              checks={pages ? { ...menuChecks, words } : menuChecks}
            />
          )}
          {/* The iPhone and the iPad open the sidebar from their own bar. */}
          {!isIOSApp && !menuBar && (
            <Tooltip text={`${t.menuToggleSidebar} (${sidebarShortcut})`}>
              <button
                type="button"
                className="window-bar-sidebar-toggle"
                aria-pressed={sidebarOpen}
                aria-label={t.menuToggleSidebar}
                onClick={onToggleSidebar}
              >
                <SidebarToggleIcon />
              </button>
            </Tooltip>
          )}
          {/* The tabs name the document in front, so the centred title stands
             down while they fill the row. The unsaved dot leads it, as a
             native edited title does. */}
          {tabs ?? (
            <span className="window-bar-title" ref={titleRef}>
              {dirty && (
                <Tooltip text={t.unsavedIndicator}>
                  <span
                    className="unsaved-dot"
                    role="img"
                    aria-label={t.unsavedIndicator}
                  />
                </Tooltip>
              )}
              <span className="window-bar-title-text">{title}</span>
              {lock}
            </span>
          )}
        </div>
        <div className="window-bar-trail" data-tauri-drag-region="">
          {tabs ? lock : null}
          <div className="window-bar-status" ref={statusRef}>
            {largeDoc && (
              <span className="large-doc-badge" title={t.largeDocHint}>
                {t.largeDocBadge}
              </span>
            )}
            {!pages && (
              <span className="word-count">
                {words > 0 &&
                  `${words} ${words === 1 ? t.wordUnit : t.wordsUnit}`}
              </span>
            )}
            {/* Struck through while Moxie AI is off; right-click pauses or
            turns it off. */}
            {pages ? (
              <PageSwitch
                ai={agentOpen}
                onChange={(ai) => {
                  if (ai !== agentOpen) onToggleAgent();
                }}
              />
            ) : (
              <MoxieAiButton
                className="window-bar-toggle"
                panelOpen={agentOpen}
                showPanel={showAgentToggle}
                shortcut={agentShortcut}
                onTogglePanel={onToggleAgent}
              />
            )}
          </div>
          {view && <WindowBarActions {...view} />}
          <WindowCaptionButtons />
        </div>
      </header>
    </>
  );
}
