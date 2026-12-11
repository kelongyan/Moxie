/** A document open with unsaved changes, by its path, so the app can read
 *  or rewrite what the editor holds rather than the copy on disk. */
export interface OpenDocumentAccess {
  text(): string;
  /** Names its version: changes whenever its text does. */
  revision(): string;
  /** Replaces its text, as one undo step, if it is still at `revision`;
   *  false otherwise. */
  replaceText(text: string, revision: string): boolean;
}

const open = new Map<string, OpenDocumentAccess>();

export function setOpenDocument(
  path: string,
  access: OpenDocumentAccess | null,
  owner?: OpenDocumentAccess,
): void {
  if (access === null) {
    if (!owner || open.get(path) === owner) open.delete(path);
    return;
  }
  open.set(path, access);
}

export function openDocumentAt(path: string): OpenDocumentAccess | null {
  return open.get(path) ?? null;
}
