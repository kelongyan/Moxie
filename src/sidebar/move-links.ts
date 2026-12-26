import { notesRoot, renameRule } from "../links/link-style";
import { fs } from "../platform/ipc";
import type { Strings } from "../i18n/strings";
import { openDocumentAt } from "../document/open-documents";
import { lazyModule } from "../lazy/lazy-module";
import { showConfirm, showMessage } from "../ui/app-dialog";
import { FILE_WRITTEN_EVENT } from "../utils/events";
import { basename, slashed } from "../utils/path";

const linkRewrite = lazyModule(
  "link-rewrite",
  () => import("../links/link-rewrite"),
);

/** Old target's name spellings a link to it can contain, lower-cased (plus
 *  URI-encoded forms for names with spaces or non-ASCII characters). */
function candidateNeedles(from: string): string[] {
  const clean = slashed(from).replace(/\/+$/, "");
  const name = clean.slice(clean.lastIndexOf("/") + 1).toLowerCase();
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const out = new Set<string>();
  for (const n of [name, stem]) {
    if (!n) continue;
    out.add(n);
    out.add(encodeURI(n).toLowerCase());
  }
  return [...out];
}

/**
 * After the sidebar renamed or moved `from` to `to`: the links to it, and its
 * own relative links, made to lead where they did. In an Obsidian vault that
 * happens at once, as Obsidian does; elsewhere the user is asked first. `base`
 * is the folder the sidebar shows.
 */
export async function updateLinksAfterMove(
  from: string,
  to: string,
  base: string,
  t: Strings,
): Promise<void> {
  const [conventions, linkRoot] = await Promise.all([
    fs.folderConventions(to).catch(() => null),
    fs.documentLinkRoot(to, base).catch(() => null),
  ]);
  const update = renameRule(conventions);
  if (update === "never") return;
  // Links by name are found in the folder of the app that writes them.
  const root = notesRoot(conventions) ?? base;
  let files: string[];
  try {
    // Only path names: also proves the folder isn't too broad before we scan.
    const index = await fs.indexFolder(root);
    files = index.files.map((f) => f.path);
  } catch {
    return; // too broad a folder, or gone: nothing to search
  }
  // Rust pre-filters on its blocking pool to documents whose links could
  // actually point at the old target (plus the moved documents themselves),
  // instead of sending the vault's 64 MB into the webview. Plan precisely
  // with `linkPlanner` first so a rename with no affected links never
  // bothers the user with an empty confirmation dialog.
  let candidates: { path: string; text: string }[];
  try {
    candidates = (
      await fs.linkUpdateCandidates(root, from, to, candidateNeedles(from))
    ).documents;
  } catch {
    return;
  }
  const { linkPlanner } = await linkRewrite.load();
  const planner = linkPlanner(files, { root, from, to, linkRoot });
  // What is typed in a tab counts, not the copy on disk. Open tabs are few,
  // so check their live text directly as well (unsaved links included).
  const tab = (path: string) => openDocumentAt(path);
  const seen = new Set<string>();
  const current: { path: string; text: string }[] = [];
  for (const d of candidates) {
    current.push({ path: d.path, text: tab(d.path)?.text() ?? d.text });
    seen.add(d.path);
  }
  for (const path of files) {
    if (seen.has(path)) continue;
    const open = tab(path);
    if (open) current.push({ path, text: open.text() });
  }
  const updates = current.flatMap((doc) => planner(doc) ?? []);
  if (updates.length === 0) return;
  const automatic = update === "always";
  if (
    !automatic &&
    !(await showConfirm(
      t.treeUpdateLinksConfirm.replace("{name}", basename(to)),
      { okLabel: t.treeUpdateLinks, cancelLabel: t.treeKeepLinks },
    ))
  )
    return;
  const failed: string[] = [];
  for (const { path } of updates) {
    // Planned again on the text as it is now: it may have changed meanwhile.
    const again = (text: string) => planner({ path, text })?.text ?? text;
    try {
      const open = tab(path);
      if (open) {
        if (!open.replaceText(again(open.text()), open.revision()))
          failed.push(path);
        continue;
      }
      const { text, encoding } = await fs.readTextFile(path);
      const next = again(text);
      if (next === text) continue;
      await fs.writeTextFile(path, next, encoding);
      window.dispatchEvent(
        new CustomEvent(FILE_WRITTEN_EVENT, { detail: path }),
      );
    } catch {
      failed.push(path);
    }
  }
  if (failed.length)
    await showMessage(
      t.treeUpdateLinksFailed.replace(
        "{names}",
        failed.map(basename).join(", "),
      ),
      { tone: "error" },
    );
}
