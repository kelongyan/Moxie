//! The running app's side of `textus`: a listener started in setup that
//! hands commands, themes and export to a window, which answers with
//! `cli_respond`.

use super::ipc::{self, Answer, Request};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

/// How long a window may take.
const WINDOW_ANSWERS_WITHIN: Duration = Duration::from_secs(600);
/// How long a window has to open and start listening.
const WINDOW_READY_WITHIN: Duration = Duration::from_secs(30);

/// How long the export has to reach its save dialog.
const EXPORT_STARTS_WITHIN: Duration = Duration::from_secs(30);

/// `--to` formats and their files' extensions: PDF, HTML and the pandoc
/// writers of src/export/exporters.ts.
const EXPORT_FORMATS: &[(&str, &str)] = &[
    ("pdf", "pdf"),
    ("html", "html"),
    ("docx", "docx"),
    ("odt", "odt"),
    ("rtf", "rtf"),
    ("epub", "epub"),
    ("latex", "tex"),
    ("mediawiki", "wiki"),
    ("rst", "rst"),
    ("textile", "textile"),
    ("opml", "opml"),
];

#[derive(Default)]
pub struct CliBridge {
    /// Windows whose frontend takes requests, by label.
    listening: Mutex<Vec<String>>,
    waiting: Mutex<HashMap<String, oneshot::Sender<Answer>>>,
}

/// A request for a window. Shape shared with src/app/cli-requests.ts.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CliRequestEvent {
    id: String,
    command: String,
    args: Vec<String>,
    cwd: String,
    json: bool,
}

/// A window's frontend starts (`on`) or stops taking requests.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub fn cli_listening(app: AppHandle, window: tauri::Window, on: bool) {
    let bridge = app.state::<CliBridge>();
    let mut listening = bridge.listening.lock().unwrap_or_else(|e| e.into_inner());
    listening.retain(|label| label != window.label());
    if on {
        listening.push(window.label().to_string());
    }
}

/// A window's answer to request `id`.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub fn cli_respond(app: AppHandle, id: String, out: String, err: String, exit: i32) {
    let bridge = app.state::<CliBridge>();
    let sender = bridge
        .waiting
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id);
    if let Some(sender) = sender {
        let _ = sender.send(Answer { out, err, exit });
    }
}

pub fn start(app: &AppHandle) {
    tauri::async_runtime::spawn(listen(app.clone()));
}

#[cfg(unix)]
async fn listen(app: AppHandle) {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let Some(path) = ipc::endpoint() else { return };
    // Another Moxie (a dev build beside an installed one) answers already.
    if std::os::unix::net::UnixStream::connect(&path).is_ok() {
        return;
    }
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
        let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
    }
    let _ = std::fs::remove_file(&path);
    let Ok(listener) = tokio::net::UnixListener::bind(&path) else {
        return;
    };
    let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    let Ok(owner) = std::fs::metadata(&path).map(|m| m.uid()) else {
        return;
    };
    loop {
        let Ok((stream, _)) = listener.accept().await else {
            continue;
        };
        if stream.peer_cred().ok().map(|c| c.uid()) != Some(owner) {
            continue;
        }
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = ipc::serve(stream, |request| handle(app, request)).await;
        });
    }
}

#[cfg(windows)]
async fn listen(app: AppHandle) {
    use tokio::net::windows::named_pipe::ServerOptions;
    let Some(name) = ipc::endpoint() else { return };
    let create = |first: bool| {
        ServerOptions::new()
            .first_pipe_instance(first)
            .reject_remote_clients(true)
            .create(&name)
    };
    // Fails when another Moxie has the pipe already.
    let Ok(mut server) = create(true) else { return };
    loop {
        if server.connect().await.is_err() {
            let Ok(next) = create(false) else { return };
            server = next;
            continue;
        }
        let Ok(next) = create(false) else { return };
        let connected = std::mem::replace(&mut server, next);
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = ipc::serve(connected, |request| handle(app, request)).await;
        });
    }
}

async fn handle(app: AppHandle, request: Request) -> Answer {
    match request.command.as_str() {
        "export" => export(&app, request).await,
        "commands" | "theme" => in_window(&app, request).await,
        other => Answer::fail(format!("'{other}' is not a textus command."), 2),
    }
}

static CALLS: AtomicU64 = AtomicU64::new(0);

/// Hands the request to a window and waits for its answer.
async fn in_window(app: &AppHandle, request: Request) -> Answer {
    let Some(window) = listening_window(app).await else {
        return Answer::fail("No Moxie window could take the command.", 1);
    };
    let id = format!("cli-{}", CALLS.fetch_add(1, Ordering::Relaxed));
    let (send, answer) = oneshot::channel();
    let bridge = app.state::<CliBridge>();
    let waiting = || bridge.waiting.lock().unwrap_or_else(|e| e.into_inner());
    waiting().insert(id.clone(), send);
    let event = CliRequestEvent {
        id: id.clone(),
        command: request.command,
        args: request.args,
        cwd: request.cwd,
        json: request.json,
    };
    if app.emit_to(&window, "cli-request", event).is_err() {
        waiting().remove(&id);
        return Answer::fail("The Moxie window closed.", 1);
    }
    match tokio::time::timeout(WINDOW_ANSWERS_WITHIN, answer).await {
        Ok(Ok(answer)) => answer,
        _ => {
            waiting().remove(&id);
            Answer::fail("Moxie didn't answer in time.", 1)
        }
    }
}

/// The focused window that takes requests, else any; with none open (macOS
/// keeps running windowless) a new one, once it listens.
async fn listening_window(app: &AppHandle) -> Option<String> {
    let deadline = Instant::now() + WINDOW_READY_WITHIN;
    let mut opened = false;
    loop {
        let windows = app.webview_windows();
        let listening: Vec<String> = app
            .state::<CliBridge>()
            .listening
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .filter(|label| windows.contains_key(*label))
            .cloned()
            .collect();
        let focused = crate::menu::focused_editor_window(app).filter(|l| listening.contains(l));
        if let Some(label) = focused.or_else(|| listening.first().cloned()) {
            return Some(label);
        }
        let any_editor = windows
            .keys()
            .any(|label| crate::commands::chat_window::is_editor_window(label));
        if !opened && !any_editor {
            let _ = crate::editor_windows::open_new_window(app);
            opened = true;
        }
        if Instant::now() > deadline {
            return None;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Opens the document in a window and runs its export there; the export's
/// save dialog takes the target without asking (commands/export.rs).
async fn export(app: &AppHandle, request: Request) -> Answer {
    let job = match export_job(&request) {
        Ok(job) => job,
        Err(why) => return Answer::fail(why, 2),
    };
    let pandoc = !matches!(job.format, "pdf" | "html");
    if pandoc && crate::commands::export::detect_pandoc().await.is_none() {
        return Answer::fail(
            format!(
                "Exporting to {} needs pandoc: https://pandoc.org/installing.html",
                job.format
            ),
            1,
        );
    }
    let target = job.out.to_string_lossy().into_owned();
    crate::commands::export::set_cli_export_target(Some(target.clone()));
    let opened = in_window(
        app,
        Request {
            command: "export".into(),
            args: vec![job.file.to_string_lossy().into_owned(), job.format.into()],
            ..request
        },
    )
    .await;
    let answer = if opened.exit != 0 {
        opened
    } else if written(&job.out).await {
        Answer::ok(target)
    } else {
        Answer::fail("The export didn't finish; Moxie says why in its window.", 1)
    };
    crate::commands::export::set_cli_export_target(None);
    answer
}

#[derive(Debug)]
pub(super) struct ExportJob {
    file: PathBuf,
    format: &'static str,
    pub(super) out: PathBuf,
}

/// `export <file> --to <format> [--out <file>]`, checked.
pub(super) fn export_job(request: &Request) -> Result<ExportJob, String> {
    let mut args = request.args.clone();
    let to = super::take_option(&mut args, "--to")?;
    let out = super::take_option(&mut args, "--out")?;
    let [file] = args.as_slice() else {
        return Err("Usage: textus export <file> --to <format> [--out <file>]".into());
    };
    let cwd = Path::new(&request.cwd);
    let file = cwd.join(file);
    if !file.is_file() {
        return Err(format!("{} isn't a file.", file.display()));
    }
    let to = to.ok_or("Say which format with --to (pdf, html, docx, ...).")?;
    let &(format, ext) = EXPORT_FORMATS
        .iter()
        .find(|(name, _)| *name == to)
        .ok_or_else(|| format!("Moxie doesn't export to '{to}'. See 'textus help export'."))?;
    let out = match out {
        Some(out) => cwd.join(out),
        None => file.with_extension(ext),
    };
    if out.exists() {
        return Err(format!(
            "{} is already there; choose another with --out.",
            out.display()
        ));
    }
    Ok(ExportJob { file, format, out })
}

/// Whether the export wrote `out`: there, and the same size twice in a row.
/// An export that never asked where to save failed before it began.
async fn written(out: &Path) -> bool {
    let started = Instant::now();
    let mut last = None;
    while started.elapsed() < WINDOW_ANSWERS_WITHIN {
        if started.elapsed() > EXPORT_STARTS_WITHIN && !crate::commands::export::cli_export_taken()
        {
            return false;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
        let size = std::fs::metadata(out)
            .ok()
            .map(|m| m.len())
            .filter(|&n| n > 0);
        if size.is_some() && size == last {
            return true;
        }
        last = size;
    }
    false
}
