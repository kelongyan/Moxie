use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use tokio::fs;

mod pictures;
pub(crate) use pictures::*;

/// A text file as read: its text and the encoding it was in, so the save
/// puts the file back the way it was.
#[derive(Serialize)]
#[cfg_attr(test, derive(specta::Type))]
pub struct TextFile {
    text: String,
    encoding: crate::text_encoding::TextEncoding,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(specta::Type))]
pub struct DirEntryInfo {
    name: String,
    path: String,
    is_dir: bool,
    /// Last modified, in ms since the epoch, for the tree's sort by date;
    /// None where the system doesn't say.
    modified_ms: Option<f64>,
    /// Hidden: a name starting with a dot, or on Windows a file marked hidden or
    /// system (desktop.ini).
    hidden: bool,
    /// Left out by a `.gitignore` or as build output, as the file search
    /// leaves it out; the tree shows it dimmed.
    ignored: bool,
}

/// Whether Windows marks `meta` hidden or system; never elsewhere.
#[cfg(windows)]
fn marked_hidden(meta: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const HIDDEN: u32 = 0x2;
    const SYSTEM: u32 = 0x4;
    meta.file_attributes() & (HIDDEN | SYSTEM) != 0
}

#[cfg(not(windows))]
fn marked_hidden(_meta: &std::fs::Metadata) -> bool {
    false
}

/// A native file dialog owned by the window that asked for it. Unowned, a
/// Windows dialog can open behind the app, and a macOS sheet can land on a hidden window.
pub(crate) fn window_file_dialog(
    window: &tauri::WebviewWindow,
) -> tauri_plugin_dialog::FileDialogBuilder<tauri::Wry> {
    use tauri_plugin_dialog::DialogExt;
    let dialog = window.dialog().file();
    // set_parent is desktop-only API; iOS presents the picker modally over
    // its single window anyway.
    #[cfg(desktop)]
    let dialog = dialog.set_parent(window);
    dialog
}

/// The file types File > Open offers: Markdown first, then text, Word and any
/// file. None on macOS, where NSOpenPanel has no type menu, so no filter means
/// "All files".
fn open_document_filters(
    text: &str,
    word: &str,
    all: &str,
) -> Vec<(String, &'static [&'static str])> {
    if cfg!(any(target_os = "macos", target_os = "ios")) {
        return Vec::new();
    }
    vec![
        ("Markdown".to_string(), &["md", "markdown"]),
        (text.to_string(), &["txt", "text"]),
        (word.to_string(), &["docx"]),
        // rfd writes it out as the any-file pattern each dialog takes.
        (all.to_string(), &["*"]),
    ]
}

/// Opens a native file picker for the document to open: a Markdown file by
/// default, any file once the user switches the type.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn open_file_dialog(
    window: tauri::WebviewWindow,
    text_filter: Option<String>,
    word_filter: Option<String>,
    all_filter: Option<String>,
) -> Option<String> {
    let filters = open_document_filters(
        text_filter.as_deref().unwrap_or("Text files"),
        word_filter.as_deref().unwrap_or("Word documents"),
        all_filter.as_deref().unwrap_or("All files"),
    );
    tauri::async_runtime::spawn_blocking(move || {
        filters
            .iter()
            .fold(window_file_dialog(&window), |dialog, (name, exts)| {
                dialog.add_filter(name, exts)
            })
            .blocking_pick_file()
            .map(|p| p.to_string())
    })
    .await
    .ok()
    .flatten()
}

/// Opens a native file picker for a CSS theme file.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn open_css_file_dialog(window: tauri::WebviewWindow) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        window_file_dialog(&window)
            .add_filter("CSS", &["css"])
            .blocking_pick_file()
            .map(|p| p.to_string())
    })
    .await
    .ok()
    .flatten()
}

/// Picks a settings file to import (Settings › General).
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn open_settings_file_dialog(window: tauri::WebviewWindow) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        window_file_dialog(&window)
            .add_filter("JSON", &["json"])
            .blocking_pick_file()
            .map(|p| p.to_string())
    })
    .await
    .ok()
    .flatten()
}

/// Asks where to export the settings to, as `default_name`.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn save_settings_file_dialog(
    window: tauri::WebviewWindow,
    default_name: String,
) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        window_file_dialog(&window)
            .set_file_name(default_name)
            .add_filter("JSON", &["json"])
            .blocking_save_file()
            .map(|p| with_default_extension(p.to_string(), "json"))
    })
    .await
    .ok()
    .flatten()
}

/// Opens a native file picker for one image, for a missing image's card. The
/// frontend names the filter and lists the image types.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn open_image_file_dialog(
    window: tauri::WebviewWindow,
    filter_name: String,
    extensions: Vec<String>,
) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let exts: Vec<&str> = extensions.iter().map(String::as_str).collect();
        window_file_dialog(&window)
            .add_filter(&filter_name, &exts)
            .blocking_pick_file()
            .map(|p| p.to_string())
    })
    .await
    .ok()
    .flatten()
}

/// Opens a native "Save As" dialog for a never-saved document, in `default_dir`
/// when given (beside the Word file it came from).
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn save_file_dialog(
    window: tauri::WebviewWindow,
    default_name: String,
    default_dir: Option<String>,
) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let default_name = if default_name.trim().is_empty() {
            "Untitled.md"
        } else {
            default_name.trim()
        };
        let dialog = window_file_dialog(&window);
        let dialog = match default_dir.filter(|dir| Path::new(dir).is_dir()) {
            Some(dir) => dialog.set_directory(dir),
            None => dialog,
        };
        dialog
            .set_file_name(default_name)
            .add_filter("Markdown", &["md"])
            .blocking_save_file()
            .map(|p| with_default_extension(p.to_string(), "md"))
    })
    .await
    .ok()
    .flatten()
}

/// GTK and the desktop portal return the name as typed ("notes"), where Windows
/// and macOS append the filter's extension; a name with no extension gets the default.
pub(crate) fn with_default_extension(path: String, ext: &str) -> String {
    if Path::new(&path).extension().is_some() {
        path
    } else {
        format!("{path}.{ext}")
    }
}

pub(crate) fn require_non_empty(path: &str) -> Result<(), String> {
    if path.trim().is_empty() {
        return Err("empty path".to_string());
    }
    Ok(())
}

/// Lists the immediate children of a directory; the frontend asks again per
/// expanded folder. Async so a slow network mount doesn't stall the app.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn list_dir(path: String) -> Result<Vec<DirEntryInfo>, String> {
    require_non_empty(&path)?;
    let dir = PathBuf::from(&path);
    // One blocking task (no tokio task hop per entry) and one directory
    // enumeration that reads metadata inline, matched against the walk's
    // ignored set (computed once via the `ignore` crate).
    tauri::async_runtime::spawn_blocking(move || {
        let ignored = crate::walk::ignored_children(&dir);
        let mut items: Vec<DirEntryInfo> = Vec::new();
        let reader = std::fs::read_dir(&dir).map_err(|e| e.to_string())?;
        for entry in reader.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let file_type = entry.file_type().ok();
            let meta = entry.metadata().ok();
            let modified_ms = meta
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as f64);
            let entry_path = entry.path();
            items.push(DirEntryInfo {
                hidden: name.starts_with('.') || meta.as_ref().is_some_and(marked_hidden),
                ignored: ignored.contains(&entry_path),
                path: entry_path.to_string_lossy().to_string(),
                is_dir: file_type.is_some_and(|t| t.is_dir()),
                name,
                modified_ms,
            });
        }
        items.sort_by(|a, b| match (a.is_dir, b.is_dir) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
        });
        Ok(items)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Millisecond mtime of a file, or None if it doesn't exist; the frontend
/// compares it to detect external modifications.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn file_mtime_ms(path: String) -> Result<Option<f64>, String> {
    require_non_empty(&path)?;
    match fs::metadata(&path).await {
        Ok(meta) => {
            let modified = meta.modified().map_err(|e| e.to_string())?;
            let ms = modified
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|e| e.to_string())?
                .as_millis() as f64;
            Ok(Some(ms))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn read_text_file(path: String) -> Result<TextFile, String> {
    require_non_empty(&path)?;
    // GBK, GB18030, UTF-16 and UTF-8 with a BOM decode here too; the
    // encoding travels back with the save through `write_text_file`.
    let bytes = fs::read(&path).await.map_err(|e| e.to_string())?;
    crate::text_encoding::decode(&bytes)
        .map(|decoded| TextFile {
            text: decoded.text,
            encoding: decoded.encoding,
        })
        .ok_or_else(|| "not a readable text file".to_string())
}

/// Reads a file as base64, to inline a CSS theme's local `url(...)` assets: a
/// runtime `<style>` tag has no base to resolve relative paths against.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn read_binary_file_base64(path: String) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    require_non_empty(&path)?;
    let bytes = fs::read(&path).await.map_err(|e| e.to_string())?;
    Ok(STANDARD.encode(bytes))
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn write_text_file(
    path: String,
    contents: String,
    encoding: Option<crate::text_encoding::TextEncoding>,
) -> Result<(), String> {
    require_non_empty(&path)?;
    if let Some(parent) = Path::new(&path).parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .await
                .map_err(|e| e.to_string())?;
        }
    }
    let bytes = match encoding {
        Some(encoding) => {
            crate::text_encoding::encode(&contents, encoding).map_err(|e| e.to_string())?
        }
        None => contents.into_bytes(),
    };
    crate::atomic::write(Path::new(&path), bytes)
        .await
        .map_err(|e| e.to_string())
}

/// Moves a picture that an accepted AI picture replaced to the Trash, once the
/// user said so; never deletes it.
#[cfg(desktop)]
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn move_picture_to_trash(
    app: tauri::AppHandle,
    doc_path: Option<String>,
    path: String,
) -> Result<(), String> {
    let assets = draft_assets_dir(&app).ok();
    let file = may_trash_picture(
        assets.as_deref(),
        doc_path.as_deref().map(Path::new),
        Path::new(&path),
    )?;
    trash::delete(&file).map_err(|e| format!("Couldn't move the old picture to the Trash: {e}"))
}

#[cfg(test)]
mod tests;
