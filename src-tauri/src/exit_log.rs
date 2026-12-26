//! A panic's record, on disk where the settings live: the one trace a crash
//! leaves behind, since a window is gone before anything can be asked. The
//! hook is installed before any window exists and never panics itself.

use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::SystemTime;
use tauri::Manager;

/// Written at most this often: a panic loop must not fill the disk.
const MIN_WRITE_SECS: u64 = 2;
static LAST_WRITE: AtomicUsize = AtomicUsize::new(0);

/// Where `exit.log` goes: the settings' config folder, set from the app
/// handle at startup.
static LOG_PATH: std::sync::Mutex<Option<PathBuf>> = std::sync::Mutex::new(None);

/// Remembers where the log goes. `app_config_dir` is the folder the
/// settings already use, so support finds it the same way.
pub fn init(app: &tauri::AppHandle) {
    if let Ok(dir) = app.path().app_config_dir() {
        *LOG_PATH.lock().unwrap() = Some(dir.join("exit.log"));
    }
}

/// The stamp a panic line starts with: local date and time.
fn stamp() -> String {
    // No chrono here: seconds since the epoch, split by the civil-from-days
    // algorithm, is enough for a support file.
    let secs = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let days = secs / 86_400;
    // Howard Hinnant's civil_from_days.
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    let (h, min, s) = ((secs % 86_400) / 3600, (secs % 3600) / 60, secs % 60);
    format!("{y:04}-{m:02}-{d:02} {h:02}:{min:02}:{s:02}")
}

/// The line `info` makes of a panic message and its place.
fn line(info: &std::panic::PanicHookInfo) -> String {
    let place = info
        .location()
        .map(|l| format!("{}:{}", l.file(), l.line()))
        .unwrap_or_else(|| "unknown".to_string());
    let thread = std::thread::current();
    let name = thread.name().unwrap_or("<unnamed>");
    let message = if let Some(s) = info.payload().downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = info.payload().downcast_ref::<String>() {
        s.clone()
    } else {
        "unknown panic payload".to_string()
    };
    format!(
        "{} panic in thread {name:?} at {place}: {message}\n",
        stamp()
    )
}

/// Appends the panic to `exit.log`, best effort: a locked or full disk is
/// not made worse by panicking about it. Writes at most one line per
/// `MIN_WRITE_SECS`, so a panic loop stays a small file.
pub fn install() {
    std::panic::set_hook(Box::new(|info| {
        let text = line(info);
        eprint!("{text}");
        let Some(path) = LOG_PATH.lock().unwrap().clone() else {
            return;
        };
        let now = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let last = LAST_WRITE.load(Ordering::Relaxed) as u64;
        if now.saturating_sub(last) < MIN_WRITE_SECS {
            return;
        }
        LAST_WRITE.store(now as usize, Ordering::Relaxed);
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
        {
            let _ = file.write_all(text.as_bytes());
        }
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_stamp_looks_like_a_date() {
        let s = stamp();
        let parts: Vec<&str> = s.split(['-', ' ', ':']).collect();
        assert_eq!(parts.len(), 6, "{s}");
        assert!(parts[0].len() == 4 && parts[1].len() == 2, "{s}");
    }
}
