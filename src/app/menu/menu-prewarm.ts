import { warmLazyModule } from "../../lazy/lazy-module";
import type { MenuEntry } from "./app-menu-model";

/**
 * Preloads a heavy pane when the pointer reaches the menu row that opens it:
 * the hand's travel from hover to click covers the download, without
 * downloading and evaluating half a megabyte of CodeMirror right after every
 * launch and competing with the reader's first keystrokes.
 */
export function prewarmForMenuEntry(item: MenuEntry): void {
  if (!("action" in item) || !item.action || !("native" in item.action)) return;
  const id = item.action.native;
  if (id === "toggle-source-mode" || id === "toggle-split-view")
    void warmLazyModule("doc-source-editor").catch(() => {});
  else if (id === "settings") void warmLazyModule("settings").catch(() => {});
}
