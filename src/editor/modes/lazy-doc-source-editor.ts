import { lazyComponent } from "../../lazy/lazy-component";
import { lazyModule } from "../../lazy/lazy-module";

/** A document's source (CodeMirror, with picture paste): not in the
 *  window's startup chunk; preloaded when a source menu row is hovered, or
 *  loaded on first switch to source mode. */
export const DocSourceEditor = lazyComponent(
  lazyModule("doc-source-editor", () => import("./DocSourceEditor")),
  (m) => m.DocSourceEditor,
);
