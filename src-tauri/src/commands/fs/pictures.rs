//! Pictures on disk: where a pasted one is saved, a name that takes no other
//! file's place, moving a draft's pictures, and which may go to the Trash.

use super::*;

/// Where a saved document's images go (Settings > Images > Folder), worked out
/// for one document. Keep in step with image-folder.ts, which previews the rules.
#[derive(Debug, PartialEq)]
pub(crate) struct ImageFolder {
    pub(crate) dir: PathBuf,
    /// The folder as the markdown names it: relative to the document, with
    /// forward slashes on every platform; "" for the document's own folder.
    pub(crate) src_prefix: String,
}

impl ImageFolder {
    /// The setting is "./" or a subfolder of it; never "..", nothing absolute, so
    /// links travel with the document. An empty segment ("img//x") is refused.
    pub(crate) fn resolve(doc_path: &Path, setting: &str) -> Result<Self, String> {
        let invalid = || format!("invalid image folder: {setting:?}");
        let doc_dir = doc_path.parent().ok_or_else(invalid)?;
        let setting = setting.trim();
        // A Windows drive ("C:\img", or "C:img", relative to that drive's current
        // folder) is a root too.
        if setting.is_empty()
            || Path::new(setting)
                .components()
                .any(|c| matches!(c, Component::Prefix(_) | Component::RootDir))
        {
            return Err(invalid());
        }
        let segments: Vec<&str> = setting.split(['/', '\\']).collect();
        let mut parts: Vec<&str> = Vec::new();
        for (i, segment) in segments.iter().enumerate() {
            match *segment {
                // A trailing slash: "./", "img/".
                "" if i > 0 && i == segments.len() - 1 => {}
                "" | ".." => return Err(invalid()),
                "." => {}
                name => parts.push(name),
            }
        }
        Ok(Self {
            dir: parts
                .iter()
                .fold(doc_dir.to_path_buf(), |dir, p| dir.join(p)),
            src_prefix: parts.join("/"),
        })
    }

    /// The src the markdown gets for the file `name` in this folder.
    pub(crate) fn src(&self, name: &str) -> String {
        if self.src_prefix.is_empty() {
            name.to_string()
        } else {
            format!("{}/{name}", self.src_prefix)
        }
    }
}

#[derive(Serialize)]
#[cfg_attr(test, derive(specta::Type))]
pub struct SavedImage {
    /// What goes into the markdown: a path relative to the document, or an
    /// absolute path for a draft that has no folder yet.
    pub(crate) src: String,
    /// In an Obsidian vault that writes wiki links: the `![[…]]` to insert
    /// instead of a Markdown image.
    pub(crate) embed: Option<String>,
}

/// Where the images of a document with no file yet are kept. They move into
/// its image folder when it is first saved.
pub(crate) fn draft_assets_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("assets"))
        .map_err(|e| e.to_string())
}

/// `name` with "-n" before its extension: "a.png", "a-1.png", "a-2.png"...
pub(crate) fn numbered_name(name: &str, n: usize) -> String {
    if n == 0 {
        return name.to_string();
    }
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => format!("{stem}-{n}.{ext}"),
        _ => format!("{name}-{n}"),
    }
}

/// Writes `bytes` into `dir` as `name`, or the first free `numbered_name`, and
/// returns the name used. The name is claimed with create_new first, so two
/// simultaneous saves can't take the same name. With `reuse`, an identical file is taken.
pub(crate) async fn write_new_file(
    dir: &Path,
    name: &str,
    bytes: &[u8],
    reuse: bool,
) -> std::io::Result<String> {
    let (dir, name, bytes) = (dir.to_path_buf(), name.to_string(), bytes.to_vec());
    tokio::task::spawn_blocking(move || write_new_file_sync(&dir, &name, &bytes, reuse))
        .await
        .map_err(std::io::Error::other)?
}

/// `write_new_file` for a caller already off the async runtime.
pub(crate) fn write_new_file_sync(
    dir: &Path,
    name: &str,
    bytes: &[u8],
    reuse: bool,
) -> std::io::Result<String> {
    for n in 0..10_000 {
        let candidate = numbered_name(name, n);
        let path = dir.join(&candidate);
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(claimed) => {
                drop(claimed);
                // Through a temp file: a crash mid-write must not leave a
                // truncated image that the document already links to.
                if let Err(e) = crate::atomic::write_sync(&path, bytes) {
                    let _ = std::fs::remove_file(&path);
                    return Err(e);
                }
                return Ok(candidate);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                if reuse && std::fs::read(&path).is_ok_and(|held| held == bytes) {
                    return Ok(candidate);
                }
            }
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::other(format!("no free name for {name}")))
}

#[derive(Serialize)]
#[cfg_attr(test, derive(specta::Type))]
pub struct ImageMigration {
    pub(crate) old: String,
    /// New src (relative to the document) on success; None if this image failed
    /// to move or copy (it stays at its old path).
    pub(crate) new: Option<String>,
}

/// The picture formats Save As carries along with a document. A relative link
/// to any other kind of file is left as written.
pub(crate) fn is_image_file(path: &Path) -> bool {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" | "tif" | "tiff"
    )
}

/// Copies `from` into `dest_dir` under its own name (numbered when another
/// picture has it) and returns the name used.
pub(crate) async fn copy_image(from: &Path, dest_dir: &Path) -> Option<String> {
    let name = from.file_name()?.to_string_lossy().to_string();
    let bytes = fs::read(from).await.ok()?;
    fs::create_dir_all(dest_dir).await.ok()?;
    write_new_file(dest_dir, &name, &bytes, true).await.ok()
}

/// The extensions a picture moved to the Trash may have.
#[cfg(desktop)]
pub(crate) const PICTURE_EXTENSIONS: [&str; 8] =
    ["png", "jpg", "jpeg", "webp", "gif", "svg", "avif", "bmp"];

/// Whether `path`, a picture an accepted AI picture replaced, may go to the
/// Trash: a picture file in or under the document's folder, or among the drafts' images.
#[cfg(desktop)]
pub(crate) fn may_trash_picture(
    app_assets: Option<&Path>,
    doc_path: Option<&Path>,
    path: &Path,
) -> Result<PathBuf, String> {
    let is_picture = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| PICTURE_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()));
    if !is_picture {
        return Err("Only a picture file goes to the Trash this way.".into());
    }
    let file =
        std::fs::canonicalize(path).map_err(|e| format!("The old picture isn't there: {e}"))?;
    if !file.is_file() {
        return Err("The old picture isn't a file.".into());
    }
    let within = |dir: &Path| {
        std::fs::canonicalize(dir)
            .map(|dir| file.starts_with(dir))
            .unwrap_or(false)
    };
    let in_doc_folder = doc_path.and_then(Path::parent).is_some_and(within);
    let in_drafts = app_assets.is_some_and(within);
    if !in_doc_folder && !in_drafts {
        return Err(
            "The old picture is outside the document's folder; it was left where it is.".into(),
        );
    }
    Ok(file)
}

/// Persists an image pasted into the editor. Saved documents get it in their
/// image folder with a relative src; unsaved drafts use the app's assets folder, absolute.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn save_pasted_image(
    app: tauri::AppHandle,
    doc_path: Option<String>,
    data_base64: String,
    ext: String,
    folder: String,
) -> Result<SavedImage, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};

    if !ext.chars().all(|c| c.is_ascii_alphanumeric()) || ext.is_empty() {
        return Err("invalid extension".to_string());
    }
    let bytes = STANDARD.decode(&data_base64).map_err(|e| e.to_string())?;

    let (folder, conventions) = match doc_path.as_deref() {
        Some(doc) => match crate::conventions::attachment_folder(Path::new(doc)) {
            Some((folder, conventions)) => (Some(folder), Some(conventions)),
            None => (Some(ImageFolder::resolve(Path::new(doc), &folder)?), None),
        },
        None => (None, None),
    };
    let dir = match &folder {
        Some(folder) => folder.dir.clone(),
        None => draft_assets_dir(&app)?,
    };
    fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_millis();
    let name = write_new_file(&dir, &format!("image-{stamp}.{ext}"), &bytes, false)
        .await
        .map_err(|e| e.to_string())?;

    let embed = conventions.as_ref().and_then(|c| {
        crate::conventions::wiki_embed(c, Path::new(doc_path.as_deref()?), &dir.join(&name))
    });
    let src = match folder {
        Some(folder) => folder.src(&name),
        None => dir.join(&name).to_string_lossy().to_string(),
    };
    Ok(SavedImage { src, embed })
}

/// Brings a document's images into the image folder of the file it was just
/// saved as, rewriting each `src`: a draft's pasted images are moved, and on Save
/// As images relative to the old document are copied. Anything else is left alone.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn migrate_draft_images(
    app: tauri::AppHandle,
    doc_path: String,
    srcs: Vec<String>,
    folder: String,
    source_doc_path: Option<String>,
) -> Result<Vec<ImageMigration>, String> {
    require_non_empty(&doc_path)?;
    let draft_assets_dir = draft_assets_dir(&app)?;
    migrate_images(
        Path::new(&doc_path),
        srcs,
        &folder,
        source_doc_path.as_deref().map(Path::new),
        &draft_assets_dir,
    )
    .await
}

pub(crate) async fn migrate_images(
    doc_path: &Path,
    srcs: Vec<String>,
    folder: &str,
    source_doc_path: Option<&Path>,
    draft_assets_dir: &Path,
) -> Result<Vec<ImageMigration>, String> {
    let folder = ImageFolder::resolve(doc_path, folder)?;
    // Saved into the folder it was in: its relative links all still hold.
    let source_dir = source_doc_path
        .and_then(Path::parent)
        .filter(|dir| Some(*dir) != doc_path.parent());

    let mut results = Vec::with_capacity(srcs.len());
    for old in srcs {
        let path = Path::new(&old);
        let new = if path.is_absolute() || path.has_root() {
            // Not a draft-origin image: skipped, not a failure. `new: None` is only for
            // an image found here that failed to move.
            if path.parent() != Some(draft_assets_dir) {
                continue;
            }
            // Keep the draft's original until the rewritten Markdown has
            // reached disk. A failed second write must not break the draft.
            copy_image(path, &folder.dir).await
        } else {
            let Some(from) = source_dir.map(|dir| dir.join(path)) else {
                continue;
            };
            if !is_image_file(&from) || !fs::metadata(&from).await.is_ok_and(|m| m.is_file()) {
                continue;
            }
            copy_image(&from, &folder.dir).await
        };
        results.push(ImageMigration {
            old,
            new: new.map(|name| folder.src(&name)),
        });
    }
    Ok(results)
}

pub(crate) async fn discard_draft_images_in(dir: &Path, paths: Vec<String>) -> Result<(), String> {
    for path in paths {
        let path = Path::new(&path);
        if path.parent() != Some(dir) {
            continue;
        }
        match fs::remove_file(path).await {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(())
}

/// Removes the draft-assets originals after the saved Markdown has been
/// rewritten to its new relative image paths.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn discard_draft_images(app: tauri::AppHandle, paths: Vec<String>) -> Result<(), String> {
    discard_draft_images_in(&draft_assets_dir(&app)?, paths).await
}
