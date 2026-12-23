import { createContext, useContext } from "react";

/** True while a settings page is mounted only for the search index. */
export const SettingsIndexingContext = createContext(false);

export function useSettingsIndexing(): boolean {
  return useContext(SettingsIndexingContext);
}
