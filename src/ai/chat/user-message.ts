/**
 * Writes and parses the tagged chat message: the typed prose plus selection
 * and attachments. The tagged string is what the model sees and history
 * replays; the transcript parses it back to prose and chips.
 */

import { escapeHtml } from "../../utils/html";

/** Wraps the selection the message rode out with. */
export function selectedTextBlock(markdown: string): string {
  return `<selected-text>\n${markdown}\n</selected-text>`;
}

/** Marks where the cursor is when nothing is selected: the text just
 *  before and after it, with ⟦cursor⟧ at the spot - what "write a
 *  transition here" refers to (and where insert_at_cursor writes). */
export function cursorBlock(before: string, after: string): string {
  return `<cursor>\n${before}⟦cursor⟧${after}\n</cursor>`;
}

/** Wraps one attachment's extracted text. */
export function attachedFileBlock(
  name: string,
  content: string,
  path?: string,
): string {
  // The path is where read_file finds the whole file.
  const where = path && path !== name ? ` path="${escapeHtml(path)}"` : "";
  return `<attached-file name="${name}"${where}>\n${content}\n</attached-file>`;
}

/** The message with every context block stripped and nothing parsed out -
 *  for callers that only want the prose, like the history list's title. */
export function userMessageBody(text: string): string {
  return parseUserMessage(text).body;
}

export interface ParsedUserMessage {
  /** What the user actually typed, with the context blocks removed. */
  body: string;
  /** The <selected-text> block's content, if the message carried one. */
  selection: string | null;
  /** File names from any <attached-file name="..."> blocks, in order. */
  attachments: string[];
}

const SELECTED_TEXT = /<selected-text>\n?([\s\S]*?)\n?<\/selected-text>\n*/;
const CURSOR = /<cursor>\n?[\s\S]*?\n?<\/cursor>\n*/;
const ATTACHED_FILE =
  /<attached-file name="([^"]*)"(?: path="[^"]*")?>\n?[\s\S]*?\n?<\/attached-file>\n*/g;
export function parseUserMessage(text: string): ParsedUserMessage {
  const attachments: string[] = [];
  let body = text.replace(ATTACHED_FILE, (_full, name: string) => {
    attachments.push(name);
    return "";
  });

  body = body.replace(CURSOR, "");

  let selection: string | null = null;
  const selectionMatch = SELECTED_TEXT.exec(body);
  if (selectionMatch) {
    selection = selectionMatch[1];
    body = body.replace(SELECTED_TEXT, "");
  }

  return { body: body.trim(), selection, attachments };
}
