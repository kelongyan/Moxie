use serde::Serialize;
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

mod frontmatter;
pub(crate) use frontmatter::*;
mod layers;
pub(crate) use layers::*;

#[cfg(test)]
mod tests;

/// The project's settings folder. The project folder is the document's own
/// unless the user chose another; the global config folder applies to every
/// document.
pub const WORKSPACE_DIR_NAME: &str = ".moxie";

/// Most characters read from one standing instruction file. A huge
/// agent.md must not turn every request into a multi-megabyte prompt.
pub(crate) const MAX_INSTRUCTIONS_CHARS: usize = 12_000;

/// Reads at most `max_chars` of a text file without loading the rest into
/// memory. The boolean is true when the file held more text than the cap.
pub(crate) fn read_capped_chars(path: &Path, max_chars: usize) -> Option<(String, bool)> {
    let file = std::fs::File::open(path).ok()?;
    let mut bytes = Vec::new();
    file.take((max_chars as u64).saturating_mul(4).saturating_add(4))
        .read_to_end(&mut bytes)
        .ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let over = text.chars().count() > max_chars;
    let kept: String = text.chars().take(max_chars).collect();
    Some((kept, over))
}

/// Where a project's settings live: `<project folder>/.moxie/`.
pub fn project_dir(root: &Path) -> PathBuf {
    root.join(WORKSPACE_DIR_NAME)
}

/// A project-managed path that stays inside the canonical project root. The
/// nearest existing ancestor is canonicalised, so a linked `.moxie`, library
/// folder or file cannot escape the project.
pub fn project_path(root: &Path, rel: &str) -> Result<PathBuf, String> {
    use std::path::Component;

    let rel = rel.trim_start_matches(['/', '\\']);
    let rel_path = Path::new(rel);
    if rel.is_empty()
        || rel_path
            .components()
            .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err("Invalid project file name.".to_string());
    }
    let root = std::fs::canonicalize(root).map_err(|e| e.to_string())?;
    let path = root.join(WORKSPACE_DIR_NAME).join(rel_path);
    let mut ancestor = path.as_path();
    let mut missing = Vec::new();
    loop {
        if std::fs::symlink_metadata(ancestor).is_ok() {
            let real = std::fs::canonicalize(ancestor).map_err(|e| e.to_string())?;
            if !real.starts_with(&root) {
                return Err("Project path leaves the project folder.".to_string());
            }
            let mut result = real;
            for part in missing.iter().rev() {
                result.push(part);
            }
            return Ok(result);
        }
        let Some(name) = ancestor.file_name() else {
            return Err("Project path leaves the project folder.".to_string());
        };
        missing.push(name.to_os_string());
        ancestor = ancestor
            .parent()
            .ok_or_else(|| "Project path leaves the project folder.".to_string())?;
    }
}

/// One project file, when it exists inside the project: `.moxie/<rel>`.
pub fn project_file(root: &Path, rel: &str) -> Option<PathBuf> {
    project_path(root, rel).ok().filter(|path| path.is_file())
}

/// Removes HTML comments from instructions and library text. An unterminated
/// comment runs to the end.
pub(crate) fn strip_html_comments(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find("<!--") {
        out.push_str(&rest[..start]);
        match rest[start + 4..].find("-->") {
            Some(end) => rest = &rest[start + 4 + end + 3..],
            None => {
                rest = "";
                break;
            }
        }
    }
    out.push_str(rest);
    out
}

const WINDOWS_RESERVED_NAMES: &[&str] = &[
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
    "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

/// A file stem from text someone else chose: letters, digits, `-` and `_` kept,
/// all else `-`, capped at `max_bytes` (filesystems count bytes, CJK takes 3).
/// `fallback` stands in for an empty stem, and is appended to a name Windows refuses.
pub(crate) fn safe_file_stem(name: &str, fallback: &str, max_bytes: usize) -> String {
    let mut stem = String::new();
    for c in name.chars() {
        let c = if c.is_alphanumeric() || c == '-' || c == '_' {
            c
        } else {
            '-'
        };
        if stem.len() + c.len_utf8() > max_bytes {
            break;
        }
        stem.push(c);
    }
    let stem = stem.trim_matches('-');
    if stem.is_empty() {
        fallback.to_string()
    } else if WINDOWS_RESERVED_NAMES.contains(&stem.to_lowercase().as_str()) {
        format!("{stem}-{fallback}")
    } else {
        stem.to_string()
    }
}

#[derive(Serialize, Clone, Default)]
#[cfg_attr(test, derive(specta::Type))]
pub struct AgentWorkspace {
    /// The global writing instructions (the global config folder's
    /// agent.md, comments stripped), in prompt order.
    pub instructions: Vec<String>,
    /// The project's writing instructions (`.moxie/agent.md`), sent after
    /// the global ones and winning where the two conflict.
    pub project_instructions: Option<String>,
    /// The project folder, the sandbox root for the agent's file tools. None for
    /// an unsaved draft, and for a folder too broad to expose.
    pub root: Option<String>,
    /// `.moxie/style.md` - the author's style profile.
    pub style: Option<String>,
    /// `.moxie/library/*.md` - the project's people, places and terms.
    pub library: Vec<crate::ai::project::LibraryEntry>,
    /// Where `root` came from, or why there is none, so the agent can tell the
    /// user which folder it reads and how to change that.
    pub root_source: RootSource,
    /// The writing conventions the style profile's front matter sets.
    pub conventions: crate::ai::rules::ProjectConventions,
    /// What Moxie AI remembered by itself, with which of them fit in the prompt.
    pub memories: crate::ai::memory::Memories,
    /// Whether Moxie AI may remember things by itself.
    pub remember: bool,
    /// Whether this request's conversation has files attached (ai::scratch).
    #[serde(skip)]
    pub attached: bool,
}

/// Why the workspace root (the project folder, to the user) is the one it
/// is, or why there is none.
#[derive(Serialize, Clone, Copy, Default, PartialEq, Debug)]
#[cfg_attr(test, derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum RootSource {
    /// No folder opened or chosen, and none above the document with
    /// `.moxie/`.
    #[default]
    None,
    /// The nearest folder above the document that has a `.moxie/` folder.
    EnclosingProject,
    /// The folder the user chose (the project menu, or Settings > Moxie AI).
    Chosen,
    /// The folder would be the home folder or a drive root, never opened to the
    /// agent.
    TooBroad,
}

/// The workspace as the frontend needs it: the resolved project folder,
/// style profile, library and memories. Loaded fresh each time so edits show.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn load_agent_workspace(
    app: AppHandle,
    doc_path: Option<String>,
    root_override: Option<String>,
) -> AgentWorkspace {
    tauri::async_runtime::spawn_blocking(move || {
        load(&app, doc_path.as_deref(), root_override.as_deref())
    })
    .await
    .unwrap_or_default()
}

/// Folder picker behind "Choose project folder…". Desktop only: the dialog
/// plugin has no folder picker on iOS.
#[cfg(desktop)]
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn pick_workspace_root(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        crate::commands::fs::window_file_dialog(&window).blocking_pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;
    let picked = picked.map(|p| p.to_string());
    // The home directory or a drive root would hand the agent everything the user
    // owns: refuse it here, with a reason the panel can show.
    if picked
        .as_deref()
        .is_some_and(|p| crate::ai::project::is_too_broad(Path::new(p)))
    {
        return Err("TOO_BROAD".to_string());
    }
    Ok(picked)
}

/// Creates the global config folder (with a starter agent.md) and reveals it
/// in the file manager. Desktop only: iOS has no file manager.
#[cfg(desktop)]
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn open_global_agent_dir(app: AppHandle, template: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;

    let dir = ensure_global_layer(&app, &template)?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// Creates the global config folder if needed and returns the agent.md path,
/// which the frontend opens in the editor itself.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub fn ensure_global_agent_md(app: AppHandle, template: String) -> Result<String, String> {
    Ok(ensure_global_layer(&app, &template)?
        .join("agent.md")
        .to_string_lossy()
        .to_string())
}
