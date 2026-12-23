import { tabIsDirty, type DocTab } from "../document/doc-tabs";
import { isWithin } from "../sidebar/tree-root";

/**
 * What Close Folder does to the tabs: the saved documents inside `folder`
 * close, ones with unsaved changes stay for the user to decide. `blank`:
 * the start page first, so closing them doesn't close the window.
 */
export function folderTabsToClose(
  tabs: DocTab[],
  folder: string,
): { close: string[]; blank: boolean } {
  const close = tabs
    .filter((tab) => tab.path && isWithin(tab.path, folder) && !tabIsDirty(tab))
    .map((tab) => tab.id);
  return { close, blank: close.length > 0 && close.length === tabs.length };
}

/** The tab that should be in front after a folder closes: the active tab if
 *  it survives, else its right-hand neighbour or the last tab left. */
export function activeAfterClosingFolder(
  tabs: readonly DocTab[],
  close: readonly string[],
  activeId: string,
): string | null {
  if (!close.includes(activeId)) return activeId;
  const remaining = tabs.filter((tab) => !close.includes(tab.id));
  if (remaining.length === 0) return null;
  const activeIndex = tabs.findIndex((tab) => tab.id === activeId);
  const right = remaining.find(
    (tab) =>
      tabs.findIndex((candidate) => candidate.id === tab.id) > activeIndex,
  );
  return (right ?? remaining[remaining.length - 1]).id;
}
