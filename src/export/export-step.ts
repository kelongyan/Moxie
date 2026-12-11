/** A last step an HTML or PDF export takes. */
export interface ExportPage {
  format: "html" | "pdf";
  /** The document's file; null for a draft. */
  path: string | null;
  /** The page's content: the editor's copy, pictures in place. */
  html: string;
}

/** The page as it goes out. */
export async function finishExportPage(
  page: ExportPage,
): Promise<{ html: string; css: string }> {
  return { html: page.html, css: "" };
}
