import {
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSettings } from "../prefs/SettingsContext";
import { useMarginAvailable } from "../ai/margin/margin-room";
import { usePhoneLayout } from "../ui/usePhoneLayout";
import { localeOf } from "../i18n/strings";
import type { FixedShortcutGroup } from "../app/fixed-shortcuts";
import { ChevronIcon, CloseIcon } from "../ui/icons";
import {
  revealEntry,
  SettingsSearchField,
  SettingsSearchIndex,
  SettingsSearchResults,
  type SearchablePage,
} from "./SettingsSearch";
import {
  findEntryElement,
  matchEntries,
  type SearchEntry,
  type SearchMatch,
} from "./settings-search";
import { comboFromEvent } from "../utils/shortcuts";
import { useWindowEvent } from "../utils/hooks/useWindowEvent";
import { TOGGLE_FIND_REPLACE_EVENT } from "../utils/events";
import "./SettingsPanel.css";
import { settingsPage, settingsPages } from "./settings-pages";
import type { SettingsPageProps } from "./pages/types";
import { useModalDialog } from "../ui/useModalDialog";
import { usePresenceProps } from "../ui/usePresence";
import { SettingsIndexingContext } from "./indexing";

// The settings dialog shell: navigation, search and subpages, for every
// platform. On a phone the same panel fills the screen as iOS's Settings
// does: a list of the categories, each pushing its page.

export interface SettingsPanelProps {
  onClose: () => void;
  /** Opens a document in the editor, for the agent.md "edit" button. */
  onOpenFile: (path: string) => void;
  /** The document in front, for what its project sets. */
  docPath?: string | null;
  /** The shortcuts that can't be changed, listed under the ones that can. */
  fixedShortcuts?: FixedShortcutGroup[];
  /** The page to open at; General when left out. */
  initialCategory?: string;
}

type Category = string;

export function SettingsPanel({
  onClose,
  onOpenFile,
  docPath = null,
  fixedShortcuts = [],
  initialCategory = "general",
}: SettingsPanelProps) {
  const { settings, setSettings, t } = useSettings();
  // A phone never has a margin, so there is nothing to explain there.
  const marginAvailable = useMarginAvailable();
  const phone = usePhoneLayout();
  const noMargin = !phone && !marginAvailable;
  // "125 %" in French, "125%" in English.
  const percent = new Intl.NumberFormat(localeOf(settings.language), {
    style: "percent",
  });
  // Closing Settings on a phone leaves the keyboard down: the user is
  // going back to the page, not necessarily to typing.
  const modal = useModalDialog(onClose, true, undefined, false);
  // Rendered inside a Presence: it goes the way it came.
  const presence = usePresenceProps<HTMLDivElement>();
  const nav = useSettingsNav(initialCategory);
  const { category, content, setJump } = nav;
  // A phone opened at General starts on the list instead.
  const atHome = phone && nav.home;
  const search = useSettingsSearch();
  const { query, setQuery, searching, setEntries, active, setActive } = search;
  const { matches, searchInput, listId } = search;

  const categories = settingsPages().map((page) => ({
    id: page.id,
    label: page.label(t),
  }));

  const pageProps: SettingsPageProps = {
    t,
    settings,
    setSettings,
    phone,
    percent,
    marginAvailable,
    noMargin,
    onOpenFile,
    docPath,
    onClose,
    fixedShortcuts,
    checkNow: initialCategory === "updates",
  };
  const renderCategory = (c: Category, indexing = false) => {
    const page = settingsPage(c);
    return page ? (
      <SettingsIndexingContext.Provider value={indexing}>
        <page.Page {...pageProps} indexing={indexing} />
      </SettingsIndexingContext.Provider>
    ) : null;
  };
  // Each category is a page the search reads.
  const searchPages: SearchablePage[] = categories.map((c) => ({
    key: c.id,
    name: c.label,
    render: () => renderCategory(c.id, true),
  }));
  const resultGroups = searchPages
    .map((page) => ({
      key: page.key,
      name: page.name,
      matches: matches.filter((m) => m.entry.page === page.key),
    }))
    .filter((group) => group.matches.length > 0);
  const flatMatches = resultGroups.flatMap((group) => group.matches);
  const activeIndex = Math.min(active, Math.max(flatMatches.length - 1, 0));
  const optionId = (index: number) => `${listId}-option-${index}`;

  const pick = (match: SearchMatch | undefined) => {
    if (!match) return;
    setQuery("");
    nav.open(match.entry.page);
    setJump(match.entry);
  };
  const categoryLabel = categories.find((c) => c.id === category)?.label;
  // On a phone the bar names the page and goes back; Done stays.
  const pushed = phone && !atHome && !searching;
  const backLabel = t.settingsTitle;
  // The phone's list leads to pages; it has no current one.
  const current = (id: Category) => !phone && !searching && category === id;

  return (
    <div {...presence} className="settings-backdrop" onClick={onClose}>
      <div
        {...modal}
        role="dialog"
        aria-modal="true"
        aria-label={t.settingsTitle}
        className="settings-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="settings-header">
          {pushed && (
            <button
              type="button"
              className="icon-button settings-bar-back"
              aria-label={backLabel}
              onClick={nav.back}
            >
              <ChevronIcon className="settings-back-chevron" />
            </button>
          )}
          <span>{pushed ? categoryLabel : t.settingsTitle}</span>
          <button
            className="icon-button settings-close-button"
            aria-label={t.windowClose}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>

        <div className="settings-layout" data-nav={nav.direction ?? undefined}>
          {!pushed && (
            <div className="settings-sidebar" key={atHome ? "home" : "side"}>
              <SettingsSearchField
                t={t}
                inputRef={searchInput}
                query={query}
                listId={listId}
                activeId={
                  flatMatches.length ? optionId(activeIndex) : undefined
                }
                onQueryChange={(next) => {
                  setQuery(next);
                  setActive(0);
                }}
                onMove={(step) =>
                  flatMatches.length &&
                  setActive(
                    (activeIndex + step + flatMatches.length) %
                      flatMatches.length,
                  )
                }
                onPick={() => pick(flatMatches[activeIndex])}
              />
              {(!phone || !searching) && (
                <nav className="settings-nav">
                  {categories.map((c) => (
                    <button
                      key={c.id}
                      aria-current={current(c.id) ? "page" : undefined}
                      data-label={c.label}
                      className={`settings-nav-item ${current(c.id) ? "settings-nav-item-active" : ""}`}
                      onClick={() => {
                        setQuery("");
                        nav.open(c.id);
                      }}
                    >
                      {c.label}
                      {phone && (
                        <ChevronIcon className="settings-nav-chevron" />
                      )}
                    </button>
                  ))}
                </nav>
              )}
            </div>
          )}

          {searching ? (
            <div
              className="settings-content"
              key="search"
              role="region"
              aria-label={t.settingsSearchResults}
            >
              <SettingsSearchResults
                t={t}
                groups={resultGroups}
                listId={listId}
                optionId={optionId}
                active={activeIndex}
                onPick={pick}
              />
            </div>
          ) : atHome ? null : (
            <div
              ref={content}
              className="settings-content"
              key={category}
              role="region"
              aria-label={categoryLabel}
            >
              <h1 className="settings-category-title">{categoryLabel}</h1>
              {renderCategory(category)}
            </div>
          )}
          {searching && (
            <SettingsSearchIndex pages={searchPages} onEntries={setEntries} />
          )}
        </div>
      </div>
    </div>
  );
}

/** Which page Settings shows: a category. A picked search result sets
 *  `jump` to go to its row. `home` is the phone's list of categories, which
 *  General is opened from; `direction` says whether the last move went in
 *  or back. */
function useSettingsNav(initialCategory: Category) {
  // "updates" is the standalone About page.
  const updates = initialCategory === "updates";
  const [category, setCategory] = useState<Category>(
    updates ? "about" : initialCategory,
  );
  const [jump, setJump] = useState<SearchEntry | null>(null);
  const [home, setHome] = useState(initialCategory === "general");
  const [direction, setDirection] = useState<"push" | "pop" | null>(null);
  const content = useRef<HTMLDivElement>(null);

  // Once the row's page is on screen, go to the row. A row that waits on
  // the backend (a status, a list) can come a few frames late.
  useEffect(() => {
    if (!jump) return;
    let frame = 0;
    let tries = 0;
    const go = () => {
      const el = content.current && findEntryElement(content.current, jump);
      if (el) revealEntry(el);
      else if (++tries < 30) {
        frame = requestAnimationFrame(go);
        return;
      }
      setJump(null);
    };
    go();
    return () => cancelAnimationFrame(frame);
  }, [jump]);

  const open = (id: Category) => {
    setCategory(id);
    setHome(false);
    setDirection("push");
  };
  const back = () => {
    setHome(true);
    setDirection("pop");
  };

  return {
    category,
    content,
    setJump,
    home,
    direction,
    open,
    back,
  };
}

/** The search box: while it holds a query its results stand in for the page,
 *  and picking one goes to the row. */
function useSettingsSearch() {
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const deferredQuery = useDeferredValue(query);
  const [entries, setEntries] = useState<SearchEntry[]>([]);
  const [active, setActive] = useState(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const listId = useId();
  const matches = useMemo(
    () => matchEntries(entries, deferredQuery),
    [entries, deferredQuery],
  );

  const focusSearch = useCallback(() => {
    searchInput.current?.focus();
    searchInput.current?.select();
  }, []);
  // Ctrl/⌘+F finds in Settings while it is open, not in the document behind
  // it; on a Mac the Edit › Find menu takes the keys first.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (comboFromEvent(e) !== "mod+f") return;
      // A shortcut being recorded takes the keys as they are.
      if (
        e.target instanceof Element &&
        e.target.closest(".shortcut-capture-active")
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      focusSearch();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [focusSearch]);
  useWindowEvent(TOGGLE_FIND_REPLACE_EVENT, focusSearch);

  return {
    query,
    setQuery,
    searching,
    setEntries,
    active,
    setActive,
    matches,
    searchInput,
    listId,
  };
}
