import { cssForStyleTag } from "./standalone-html";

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
  const { default: DOMPurify } = await import("dompurify");
  const clean = DOMPurify.sanitize(page.html, {
    ADD_TAGS: ["foreignObject", "style", "semantics", "annotation"],
    ADD_ATTR: ["xmlns"],
    HTML_INTEGRATION_POINTS: { foreignobject: true },
  });
  const template = document.createElement("template");
  template.innerHTML = clean;
  for (const style of template.content.querySelectorAll("style")) {
    if (
      style.namespaceURI !== "http://www.w3.org/2000/svg" ||
      !style.closest("svg")
    ) {
      style.remove();
      continue;
    }
    style.textContent = cssForStyleTag(style.textContent ?? "");
  }
  return { html: template.innerHTML, css: "" };
}
