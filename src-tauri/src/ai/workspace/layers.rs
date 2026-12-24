//! Where a request's workspace comes from: the project folder found for
//! the document, and the global and project layers loaded over it.

use super::*;

pub(crate) fn global_agent_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|e| e.to_string())
        .map(|config| config.join(GLOBAL_DIR))
}

/// The global layer's folder in the app's config folder: `moxie/`, laid out
/// as a project's `.moxie/` is (agent.md, memory/).
pub(crate) const GLOBAL_DIR: &str = "moxie";

/// Resolves the project folder, the sandbox for the file tools: the folder
/// opened or chosen, else the nearest enclosing folder with `.moxie/`. A
/// lone document's own folder is not one: it may be Downloads or Desktop,
/// so the agent works in the conversation's scratch folder instead.
pub(crate) fn resolve_root(doc_path: Option<&str>, root_override: Option<&str>) -> Option<PathBuf> {
    let picked = root_override
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_dir());
    picked.or_else(|| enclosing_project(document_folder(doc_path)?))
}

pub(crate) fn document_folder(doc_path: Option<&str>) -> Option<&Path> {
    doc_path
        .map(Path::new)
        .and_then(|p| p.parent())
        .filter(|p| !p.as_os_str().is_empty())
}

/// The nearest folder from `folder` upwards that is a project: one holding
/// `.moxie/`, or the folder above `.moxie/` itself (for a file inside it).
/// Stops before the home folder and a drive root, which are never a project.
pub(crate) fn enclosing_project(folder: &Path) -> Option<PathBuf> {
    for dir in folder.ancestors() {
        if dir.file_name().and_then(|n| n.to_str()) == Some(WORKSPACE_DIR_NAME) {
            return dir.parent().map(Path::to_path_buf);
        }
        if crate::ai::project::is_too_broad(dir) {
            return None;
        }
        if project_dir(dir).is_dir() {
            return Some(dir.to_path_buf());
        }
    }
    None
}

/// The project folder the agent may read: the resolved root, unless it is
/// too broad to treat as one (a home folder, a drive root).
pub(crate) fn project_root(doc_path: Option<&str>, root_override: Option<&str>) -> Option<PathBuf> {
    resolve_root(doc_path, root_override).filter(|root| !crate::ai::project::is_too_broad(root))
}

/// A fingerprint of the files `load_layers` reads: their paths, sizes and
/// mtimes. Stat-ing a directory of text files takes under a millisecond,
/// while re-reading and parsing every memory, style and library file takes
/// tens of milliseconds — so a hit skips all the reads and can never serve
/// stale content after an edit.
pub(crate) fn workspace_stamp(global_dir: Option<&Path>, root: Option<&Path>) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    let stamp_dir = |dir: &Path, hasher: &mut std::collections::hash_map::DefaultHasher| {
        dir.hash(hasher);
        if let Ok(entries) = std::fs::read_dir(dir) {
            let mut items: Vec<(PathBuf, u64, u128)> = entries
                .flatten()
                .filter_map(|e| {
                    let meta = e.metadata().ok()?;
                    if meta.is_dir() {
                        return Some((e.path(), u64::MAX, 0));
                    }
                    let mtime = meta
                        .modified()
                        .ok()?
                        .duration_since(std::time::UNIX_EPOCH)
                        .ok()?
                        .as_nanos();
                    Some((e.path(), meta.len(), mtime))
                })
                .collect();
            items.sort_by(|a, b| a.0.cmp(&b.0));
            items.hash(hasher);
        }
    };
    if let Some(g) = global_dir {
        stamp_dir(g, &mut hasher);
        stamp_dir(&g.join("memory"), &mut hasher);
    }
    if let Some(r) = root {
        let moxie = project_dir(r);
        stamp_dir(&moxie, &mut hasher);
        stamp_dir(&moxie.join("library"), &mut hasher);
        stamp_dir(&moxie.join("memory"), &mut hasher);
    }
    hasher.finish()
}

static WORKSPACE_CACHE: std::sync::Mutex<Vec<(String, u64, AgentWorkspace)>> =
    std::sync::Mutex::new(Vec::new());
const WORKSPACE_CACHE_SLOTS: usize = 8;

/// Drops cached workspaces for a root (called when a tool writes into
/// `.moxie/` so the very next read sees the new file even within the same
/// millisecond on coarse-mtime filesystems).
pub(crate) fn invalidate_workspace_cache() {
    if let Ok(mut cache) = WORKSPACE_CACHE.lock() {
        cache.clear();
    }
}

/// Loads the agent workspace for a document: the global config folder, then
/// the project folder's `.moxie/` layer on top. Cached against the files'
/// mtime/size stamp so a burst of tool calls or completions in one document
/// doesn't re-parse the same style, library and memories every turn.
pub fn load(
    app: &AppHandle,
    doc_path: Option<&str>,
    root_override: Option<&str>,
) -> AgentWorkspace {
    let remember = crate::ai::memory::remember_enabled(app);
    let global_dir = global_agent_dir(app).ok();
    let root = resolve_root(doc_path, root_override);
    let key = format!(
        "{:?}|{:?}|{}",
        global_dir, root, remember
    );
    let stamp = workspace_stamp(global_dir.as_deref(), root.as_deref());
    if let Ok(mut cache) = WORKSPACE_CACHE.lock() {
        if let Some(pos) = cache.iter().position(|(k, s, _)| k == &key && *s == stamp) {
            let entry = cache.remove(pos);
            let ws = entry.2.clone();
            cache.push(entry);
            return ws;
        }
    }
    let mut ws = load_layers(global_dir.as_deref(), doc_path, root_override);
    ws.remember = remember;
    if let Ok(mut cache) = WORKSPACE_CACHE.lock() {
        cache.retain(|(k, _, _)| k != &key);
        cache.push((key, stamp, ws.clone()));
        let overflow = cache.len().saturating_sub(WORKSPACE_CACHE_SLOTS);
        if overflow > 0 {
            cache.drain(..overflow);
        }
    }
    ws
}

/// [`load`] with the global layer's folder given directly, for the live eval.
#[cfg(test)]
pub(crate) fn load_from(
    global_dir: Option<&Path>,
    doc_path: Option<&str>,
    root_override: Option<&str>,
) -> AgentWorkspace {
    load_layers(global_dir, doc_path, root_override)
}

pub(crate) fn load_layers(
    global_dir: Option<&Path>,
    doc_path: Option<&str>,
    root_override: Option<&str>,
) -> AgentWorkspace {
    let mut ws = AgentWorkspace::default();

    if let Some(global_dir) = global_dir {
        ws.instructions = read_instructions(global_dir);
    }

    let resolved = resolve_root(doc_path, root_override);
    let chosen = root_override
        .map(str::trim)
        .is_some_and(|p| !p.is_empty() && Path::new(p).is_dir());
    ws.root_source = match &resolved {
        None => RootSource::None,
        Some(root) if crate::ai::project::is_too_broad(root) => RootSource::TooBroad,
        Some(_) if chosen => RootSource::Chosen,
        Some(_) => RootSource::EnclosingProject,
    };
    let root = resolved.filter(|_| ws.root_source != RootSource::TooBroad);
    if let Some(root) = root.as_deref() {
        ws.root = Some(root.to_string_lossy().to_string());
        ws.style = crate::ai::project::read_style(root);
        ws.conventions = crate::ai::project::style_conventions(ws.style.as_deref());
        ws.library = crate::ai::project::read_library(root);
        ws.project_instructions =
            project_file(root, "agent.md").and_then(|path| read_instruction_file(&path));
    }
    ws.memories = crate::ai::memory::MemoryDirs::new(global_dir, root.as_deref()).load();

    ws
}

fn read_instructions(dir: &Path) -> Vec<String> {
    read_instruction_file(&dir.join("agent.md"))
        .into_iter()
        .collect()
}

fn read_instruction_file(path: &Path) -> Option<String> {
    let (raw, cut) = read_capped_chars(path, MAX_INSTRUCTIONS_CHARS)?;
    let mut text = strip_html_comments(&raw).trim().to_string();
    if cut || text.chars().count() > MAX_INSTRUCTIONS_CHARS {
        text = text
            .chars()
            .take(MAX_INSTRUCTIONS_CHARS)
            .collect::<String>()
            .trim_end()
            .to_string();
        text.push_str("\n\n[Writing instructions truncated at 12000 characters.]");
    }
    (!text.is_empty()).then_some(text)
}

/// Guarantees the global config folder exists with its starter agent.md;
/// returns it. `template` is the starter agent.md, written only when there is
/// none: all HTML comments, which never reach the model.
pub(crate) fn ensure_global_layer(app: &AppHandle, template: &str) -> Result<PathBuf, String> {
    let dir = global_agent_dir(app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let agent_md = dir.join("agent.md");
    if !agent_md.exists() {
        crate::atomic::write_sync(&agent_md, template).map_err(|e| e.to_string())?;
    }
    Ok(dir)
}
