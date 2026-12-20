import { prepareList, rankList } from "../../utils/list-filter";
import { basename } from "../../utils/path";

/** A tablet's sheet has no room for the model: it is picked in Settings
 *  there, as on a phone. */
export function mobileChrome() {
  return document.documentElement.dataset.windowChrome === "mobile";
}

/** The project's files `query` finds by the shared list filter: by name
 *  first, then anywhere in the path. */
export function matchFiles(paths: string[], query: string): string[] {
  const list = prepareList(
    paths.map((path) => ({ label: basename(path), keywords: path, path })),
  );
  return rankList(list, query, Infinity).map((entry) => entry.path);
}
