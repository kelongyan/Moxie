//! The folder the sidebar is opened on, and the index behind its file-name search.

use crate::ai::project::is_too_broad;
use crate::walk::{walk, Limits, LIMITS};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// One indexed file.
#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(specta::Type))]
pub struct IndexedFile {
    /// Absolute, to open it.
    path: String,
    /// From the indexed folder, `/`-separated, to show where it is.
    rel: String,
}

#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(specta::Type))]
pub struct FolderIndex {
    files: Vec<IndexedFile>,
    /// A limit was hit: there may be more files than `files` holds.
    truncated: bool,
}

/// A document larger than this is left out: no notes file is.
const MAX_DOCUMENT_BYTES: u64 = 4 * 1024 * 1024;
/// The most text `folder_documents` hands over at once.
const MAX_TOTAL_BYTES: u64 = 64 * 1024 * 1024;

fn is_markdown(path: &Path) -> bool {
    matches!(
        crate::extract::extension_of(path).as_str(),
        "md" | "markdown"
    )
}

/// One document and its text.
#[derive(Serialize)]
#[cfg_attr(test, derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDocument {
    path: String,
    /// From the folder, `/`-separated.
    rel: String,
    text: String,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDocuments {
    documents: Vec<WorkspaceDocument>,
    /// The folder holds more than was read: a limit was reached.
    truncated: bool,
}

fn documents_in(root: &Path) -> WorkspaceDocuments {
    let walk = walk(root, &LIMITS, is_markdown);
    let mut truncated = walk.truncated;
    let mut total = 0;
    let mut documents = Vec::new();
    for file in walk.files {
        let size = std::fs::metadata(&file.path).map_or(0, |m| m.len());
        if size > MAX_DOCUMENT_BYTES {
            continue;
        }
        if total + size > MAX_TOTAL_BYTES {
            truncated = true;
            break;
        }
        // Not UTF-8: not a document of ours.
        let Ok(text) = std::fs::read_to_string(&file.path) else {
            continue;
        };
        total += size;
        documents.push(WorkspaceDocument {
            path: file.path.to_string_lossy().to_string(),
            rel: file.rel,
            text,
        });
    }
    WorkspaceDocuments {
        documents,
        truncated,
    }
}

/// Every file under `root`, the way fd finds them (see crate::walk).
fn index(root: &Path, limits: &Limits) -> FolderIndex {
    let walk = walk(root, limits, |_| true);
    FolderIndex {
        files: walk
            .files
            .into_iter()
            .map(|f| IndexedFile {
                path: f.path.to_string_lossy().into_owned(),
                rel: f.rel,
            })
            .collect(),
        truncated: walk.truncated,
    }
}

/// `read` on the folder `root`, off the main thread. Refuses the home folder
/// and a drive root ("TOO_BROAD"): a walk there is everything the user owns.
async fn read_folder<T: Send + 'static>(root: String, read: fn(&Path) -> T) -> Result<T, String> {
    crate::commands::fs::require_non_empty(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(root);
        if is_too_broad(&root) {
            return Err("TOO_BROAD".to_string());
        }
        if !root.is_dir() {
            return Err("NOT_A_FOLDER".to_string());
        }
        Ok(read(&root))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The files under `root`, for the sidebar's file-name search. Refuses the home
/// folder and a drive root ("TOO_BROAD"): a walk there is everything the user owns.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn index_folder(root: String) -> Result<FolderIndex, String> {
    read_folder(root, |root| index(root, &LIMITS)).await
}

/// Every Markdown document under `root` with its text, for the links a rename
/// in the sidebar updates. Refuses what `index_folder` refuses.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn folder_documents(root: String) -> Result<WorkspaceDocuments, String> {
    read_folder(root, documents_in).await
}

/// Reads only the documents that could possibly hold a link affected by
/// `from` becoming `to`, instead of shipping a whole 64 MB vault into the
/// webview. A file qualifies when:
/// - it is itself moved (`from` or inside `from/`), so its relative links
///   may need rebasing even if its text names no old path; or
/// - its text has a `[` (any Markdown/wikilink needs one) and one of its link
///   bracket segments' lower-cased text contains one of `needles` (old file
///   name / stem, URI-encoded forms).
///
/// Over-matching is harmless: the frontend's exact `linkPlanner` still
/// decides each link. Never under-matches a link `link-rewrite.ts` rewrites.
fn link_candidates_in(root: &Path, from: &str, to: &str, needles: &[String]) -> WorkspaceDocuments {
    let slashed_from = from.replace('\\', "/");
    let from_prefix = format!("{}/", slashed_from.trim_end_matches('/'));
    let slashed_to = to.replace('\\', "/");
    let to_prefix = format!("{}/", slashed_to.trim_end_matches('/'));
    let walk = walk(root, &LIMITS, is_markdown);
    let mut total = 0u64;
    let mut documents = Vec::new();
    for file in walk.files {
        let size = std::fs::metadata(&file.path).map_or(0, |m| m.len());
        if size > MAX_DOCUMENT_BYTES || total + size > MAX_TOTAL_BYTES {
            continue;
        }
        let full_slashed = file.path.to_string_lossy().replace('\\', "/");
        let self_moved = full_slashed == slashed_from
            || full_slashed.starts_with(&from_prefix)
            || full_slashed == slashed_to
            || full_slashed.starts_with(&to_prefix);
        let Ok(text) = std::fs::read_to_string(&file.path) else {
            continue;
        };
        if !self_moved {
            // Only check text inside link brackets (`](...)`, `](...)`'s
            // target, `[[...]]` or `[id]: target`), not prose mentioning
            // the old name: keeps candidate IPC tiny on large vaults while
            // never dropping a real link target.
            let bytes = text.as_bytes();
            let mut hit = false;
            let mut cursor = 0;
            while let Some(pos) = text[cursor..].find('[') {
                let start = cursor + pos + 1;
                let end = (start + 192).min(text.len());
                let slice = &text[start..end];
                let cut = slice.find([')', ']', '\n']).unwrap_or(slice.len());
                let segment = slice[..cut].to_lowercase();
                if needles
                    .iter()
                    .any(|n| !n.is_empty() && segment.contains(n.as_str()))
                {
                    hit = true;
                    break;
                }
                cursor = start;
                if cursor >= bytes.len() {
                    break;
                }
            }
            if !hit {
                continue;
            }
        }
        total += size;
        documents.push(WorkspaceDocument {
            path: file.path.to_string_lossy().to_string(),
            rel: file.rel,
            text,
        });
    }
    WorkspaceDocuments {
        documents,
        truncated: walk.truncated,
    }
}

/// Candidate documents for a link update after `from` became `to` (see
/// `link_candidates_in`). Off the main thread; rejects "TOO_BROAD" as
/// `folder_documents` does. Returns only candidates' text, never the whole
/// vault's 64 MB.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn link_update_candidates(
    root: String,
    from: String,
    to: String,
    needles: Vec<String>,
) -> Result<WorkspaceDocuments, String> {
    crate::commands::fs::require_non_empty(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(root);
        if is_too_broad(&root) {
            return Err("TOO_BROAD".to_string());
        }
        if !root.is_dir() {
            return Err("NOT_A_FOLDER".to_string());
        }
        Ok(link_candidates_in(&root, &from, &to, &needles))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// File > Open Folder…: a folder picker. The home folder or a drive root is
/// refused with "TOO_BROAD" for the frontend to explain.
#[cfg(desktop)]
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn pick_open_folder(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        crate::commands::fs::window_file_dialog(&window).blocking_pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?
    .map(|p| p.to_string());
    if picked
        .as_deref()
        .is_some_and(|p| is_too_broad(Path::new(p)))
    {
        return Err("TOO_BROAD".to_string());
    }
    Ok(picked)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn touch(root: &Path, rel: &str) {
        let path = root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, b"x").unwrap();
    }

    fn rels(index: &FolderIndex) -> Vec<&str> {
        index.files.iter().map(|f| f.rel.as_str()).collect()
    }

    // How the walk skips, orders and stops is tested in crate::walk.
    #[test]
    fn indexes_every_file_type_with_absolute_paths() {
        let dir = tempfile::tempdir().unwrap();
        touch(dir.path(), "b.md");
        touch(dir.path(), "photo.png");
        touch(dir.path(), ".hidden.md");
        let index = index(dir.path(), &LIMITS);
        assert_eq!(rels(&index), ["b.md", "photo.png"]);
        assert!(!index.truncated);
        assert_eq!(
            index.files[0].path,
            dir.path().join("b.md").to_string_lossy().into_owned()
        );
    }

    #[test]
    fn says_when_a_limit_was_hit() {
        let dir = tempfile::tempdir().unwrap();
        touch(dir.path(), "a.md");
        touch(dir.path(), "b.md");
        let limits = Limits { files: 1, ..LIMITS };
        assert!(index(dir.path(), &limits).truncated);
    }

    #[test]
    fn refuses_a_root_that_is_too_broad() {
        let err = tauri::async_runtime::block_on(index_folder("/".to_string())).unwrap_err();
        assert_eq!(err, "TOO_BROAD");
        if let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
            let err =
                tauri::async_runtime::block_on(index_folder(home.to_string_lossy().into_owned()))
                    .unwrap_err();
            assert_eq!(err, "TOO_BROAD");
        }
    }

    #[test]
    fn indexes_a_folder_through_the_command() {
        let dir = tempfile::tempdir().unwrap();
        touch(dir.path(), "a.md");
        let index =
            tauri::async_runtime::block_on(index_folder(dir.path().to_string_lossy().into_owned()))
                .unwrap();
        assert_eq!(rels(&index), ["a.md"]);
    }

    /// How long the walk takes on a real folder: `MOXIE_INDEX_BENCH=<dir>
    /// cargo test --release index_benchmark -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn index_benchmark() {
        let Some(dir) = std::env::var_os("MOXIE_INDEX_BENCH") else {
            return;
        };
        let root = PathBuf::from(dir);
        for _ in 0..3 {
            let start = std::time::Instant::now();
            let index = index(&root, &LIMITS);
            println!(
                "{} files, truncated {}, {:?}",
                index.files.len(),
                index.truncated,
                start.elapsed()
            );
        }
    }

    #[test]
    fn link_update_candidates_skips_plain_text_without_links_or_old_names() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("plain.md"),
            "Bravo and plan without brackets",
        )
        .unwrap();
        std::fs::write(
            dir.path().join("linked.md"),
            "See [p](plan.md) and [[plan]]",
        )
        .unwrap();
        std::fs::write(dir.path().join("other.md"), "See [p](other-note.md)").unwrap();
        std::fs::create_dir_all(dir.path().join("moving")).unwrap();
        std::fs::write(dir.path().join("moving/inside.md"), "Local ![i](pic.png)").unwrap();
        let needles = vec!["plan".to_string()];
        let out = link_candidates_in(
            dir.path(),
            &dir.path()
                .join("moving")
                .to_string_lossy()
                .replace('\\', "/"),
            &dir.path()
                .join("moved-to")
                .to_string_lossy()
                .replace('\\', "/"),
            &needles,
        );
        let mut rels: Vec<&str> = out.documents.iter().map(|d| d.rel.as_str()).collect();
        rels.sort();
        assert_eq!(rels, ["linked.md", "moving/inside.md"]);
        // Mentioning the old name in prose only is not a link: left out.
        std::fs::write(dir.path().join("prose.md"), "The plan for tomorrow.").unwrap();
        let out2 = link_candidates_in(
            dir.path(),
            &dir.path()
                .join("moving")
                .to_string_lossy()
                .replace('\\', "/"),
            &dir.path()
                .join("moved-to")
                .to_string_lossy()
                .replace('\\', "/"),
            &needles,
        );
        assert_eq!(out2.documents.len(), 2);
    }
}
