//! One settings file and its copy in memory: read once, patched in place,
//! written back debounced and atomically; a damaged file is moved aside.

use super::*;

/// Written into every file as `schemaVersion`. Bump it only for a change an
/// older reader would misread; new fields never need it.
pub const SCHEMA_VERSION: u64 = 1;

/// How long a change waits before it's written, so a burst (dragging the
/// zoom, typing custom CSS) costs one write instead of dozens.
pub(crate) const FLUSH_DELAY: Duration = Duration::from_millis(250);

/// Debug builds get their own files: a dev build shares the installed app's
/// config directory and must not rewrite the real settings.
pub(crate) fn file_name(stem: &str) -> String {
    if cfg!(debug_assertions) {
        format!("{stem}.dev.json")
    } else {
        format!("{stem}.json")
    }
}

/// One file: `{"schemaVersion": n, "<key>": payload}`, where the payload is
/// an object (settings, UI state) or an array (histories).
pub struct Store {
    pub(crate) path: PathBuf,
    pub(crate) key: &'static str,
    /// Pretty-printed for the small hand-readable files; the histories can
    /// run to megabytes and are written compact.
    pub(crate) pretty: bool,
    pub(crate) inner: Mutex<Inner>,
    /// Serialises disk writes and discard/rename/delete on this store, so a
    /// slow fsync never holds `inner` and never blocks a `patch` in memory.
    /// Lock order is always `io_lock` first, then `inner` (never the reverse).
    pub(crate) io_lock: Mutex<()>,
    pub(crate) flush_scheduled: AtomicBool,
    /// Whether the file was absent when loaded; for settings.json, that makes this
    /// a new profile.
    pub(crate) missing_at_load: bool,
    /// The file exists but couldn't be read: it probably holds the user's data, so
    /// nothing is written this session and changes stay in memory.
    pub(crate) unreadable: bool,
}

pub(crate) struct Inner {
    pub(crate) payload: Value,
    pub(crate) rev: u64,
    /// Kept as read, so a file written by a newer build keeps its marker
    /// when an older one writes a field back into it.
    pub(crate) schema: u64,
    pub(crate) dirty: bool,
    /// Set by `discard`: nothing may write this store's file again until
    /// new in-memory content arrives through `update` (a delete or move of
    /// the file on disk must never be undone by a late flush).
    pub(crate) discarded: bool,
}

impl Store {
    /// Loads `path`, or starts from `empty` when it's missing. An unparseable file
    /// is renamed aside for hand recovery, and the app starts from defaults.
    pub fn load(path: PathBuf, key: &'static str, empty: Value, pretty: bool) -> Self {
        let mut missing = false;
        let mut unreadable = false;
        let (payload, schema) = match std::fs::read_to_string(&path) {
            Ok(raw) => match parse(&raw, key, &empty) {
                Some(parsed) => parsed,
                None => {
                    move_aside(&path);
                    (empty, SCHEMA_VERSION)
                }
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                missing = true;
                (empty, SCHEMA_VERSION)
            }
            // Not UTF-8: as corrupt as a file that doesn't parse.
            Err(e) if e.kind() == std::io::ErrorKind::InvalidData => {
                move_aside(&path);
                (empty, SCHEMA_VERSION)
            }
            // Unreadable for another reason: start empty, but neither treat it as a new
            // profile nor write it (see `unreadable`).
            Err(e) => {
                eprintln!(
                    "moxie: cannot read {}: {e}; using defaults for this session and leaving the file alone",
                    path.display()
                );
                unreadable = true;
                (empty, SCHEMA_VERSION)
            }
        };
        Self::new(path, key, pretty, payload, schema, missing, unreadable)
    }

    pub(crate) fn new(
        path: PathBuf,
        key: &'static str,
        pretty: bool,
        payload: Value,
        schema: u64,
        missing_at_load: bool,
        unreadable: bool,
    ) -> Self {
        Self {
            path,
            key,
            pretty,
            inner: Mutex::new(Inner {
                payload,
                rev: 1,
                schema,
                dirty: false,
                discarded: false,
            }),
            io_lock: Mutex::new(()),
            flush_scheduled: AtomicBool::new(false),
            missing_at_load,
            unreadable,
        }
    }

    pub fn missing_at_load(&self) -> bool {
        self.missing_at_load
    }

    pub fn snapshot(&self) -> (Value, u64) {
        let inner = self.inner.lock().unwrap();
        (inner.payload.clone(), inner.rev)
    }

    /// One top-level field's value, cloned without cloning the whole payload.
    pub fn get(&self, key: &str) -> Option<Value> {
        self.inner.lock().unwrap().payload.get(key).cloned()
    }

    /// Reads the payload under `inner`'s lock without deep-cloning it, for
    /// read-only scans (e.g. searching a conversation's turns).
    pub fn with_payload<R>(&self, f: impl FnOnce(&Value) -> R) -> R {
        let inner = self.inner.lock().unwrap();
        f(&inner.payload)
    }

    /// Changes the payload under the lock, bumps the revision, and schedules
    /// a write. Returns the new revision alongside the closure's result.
    pub(crate) fn update<T>(self: &Arc<Self>, change: impl FnOnce(&mut Value) -> T) -> (T, u64) {
        let (result, rev) = {
            let mut inner = self.inner.lock().unwrap();
            let result = change(&mut inner.payload);
            inner.rev += 1;
            inner.dirty = true;
            inner.discarded = false;
            (result, inner.rev)
        };
        self.schedule_flush();
        (result, rev)
    }

    pub(crate) fn schedule_flush(self: &Arc<Self>) {
        if self.unreadable || self.flush_scheduled.swap(true, Ordering::AcqRel) {
            return;
        }
        let store = Arc::clone(self);
        // On the app's async runtime: sleep without an OS thread per burst,
        // then write on the blocking pool. Outside a runtime (unit tests that
        // don't run Tokio) fall back to a plain thread.
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                tokio::time::sleep(FLUSH_DELAY).await;
                store.flush_scheduled.store(false, Ordering::Release);
                let io_store = Arc::clone(&store);
                let result = tauri::async_runtime::spawn_blocking(move || {
                    io_store.flush()
                })
                .await;
                if let Ok(Err(e)) = result {
                    eprintln!("moxie: cannot write {}: {e}", store.path.display());
                }
            });
        } else {
            std::thread::spawn(move || {
                std::thread::sleep(FLUSH_DELAY);
                store.flush_scheduled.store(false, Ordering::Release);
                if let Err(e) = store.flush() {
                    eprintln!("moxie: cannot write {}: {e}", store.path.display());
                }
            });
        }
    }

    /// Writes the file now if anything changed, never over an `unreadable` file.
    pub fn flush(&self) -> std::io::Result<()> {
        let path = &self.path;
        let key = self.key;
        let pretty = self.pretty;
        self.flush_with(&move |schema, payload| {
            write_file(path, schema, key, payload, pretty)
        })
    }

    /// The body of `flush`, with the write step replaceable for tests. Holds
    /// `io_lock` for the whole write (serialising flushes and `discard`),
    /// clones the payload under a short `inner` lock and releases `inner`
    /// before serialising or fsyncing.
    fn flush_with(
        &self,
        write: &dyn Fn(u64, &Value) -> std::io::Result<()>,
    ) -> std::io::Result<()> {
        let _io = self.io_lock.lock().unwrap();
        let (schema, snapshot) = {
            let mut inner = self.inner.lock().unwrap();
            if !inner.dirty || self.unreadable || inner.discarded {
                return Ok(());
            }
            inner.dirty = false;
            (inner.schema, inner.payload.clone())
        };
        if let Err(e) = write(schema, &snapshot) {
            // Keep the change dirty so the next flush retries it.
            let mut inner = self.inner.lock().unwrap();
            inner.dirty = true;
            return Err(e);
        }
        Ok(())
    }

    /// Drops a change still waiting on its debounce and marks the store
    /// discarded; holding the returned guard holds `io_lock`, so no in-flight
    /// flush is still writing the file and none can start until after the
    /// caller moves or deletes it. New in-memory updates clear the flag.
    pub(crate) fn discard(&self) -> DiscardGuard<'_> {
        let io = self.io_lock.lock().unwrap();
        let mut inner = self.inner.lock().unwrap();
        inner.dirty = false;
        inner.discarded = true;
        DiscardGuard { _io: io }
    }

    #[cfg(test)]
    pub(crate) fn flush_hooked(
        &self,
        write: &dyn Fn(u64, &Value) -> std::io::Result<()>,
    ) -> std::io::Result<()> {
        self.flush_with(write)
    }

    /// Merges top-level fields only: each field in `patch` replaces that field
    /// whole (null removes it), so two windows can change different settings at once.
    pub fn patch(self: &Arc<Self>, patch: &Map<String, Value>) -> u64 {
        self.update(|payload| merge_top_level(payload, patch)).1
    }

    /// Sets the fields of `defaults` that are absent. Returns what was added and
    /// the new revision, or `None` when nothing was missing.
    pub fn fill_missing(
        self: &Arc<Self>,
        defaults: &Map<String, Value>,
    ) -> Option<(Map<String, Value>, u64)> {
        let (added, rev) = {
            let mut inner = self.inner.lock().unwrap();
            let missing: Map<String, Value> = defaults
                .iter()
                .filter(|(key, value)| {
                    !value.is_null() && inner.payload.get(key.as_str()).is_none()
                })
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect();
            if missing.is_empty() {
                return None;
            }
            merge_top_level(&mut inner.payload, &missing);
            inner.rev += 1;
            inner.dirty = true;
            inner.discarded = false;
            (missing, inner.rev)
        };
        self.schedule_flush();
        Some((added, rev))
    }

    pub fn upsert(self: &Arc<Self>, kind: HistoryKind, entry: Value) -> u64 {
        self.update(|payload| {
            let list = as_list(payload);
            let key = kind.key_of(&entry).map(str::to_owned);
            list.retain(|e| kind.key_of(e) != key.as_deref());
            list.insert(0, entry);
            kind.tidy(list);
        })
        .1
    }

    pub fn remove(self: &Arc<Self>, kind: HistoryKind, key: &str) -> u64 {
        self.update(|payload| as_list(payload).retain(|e| kind.key_of(e) != Some(key)))
            .1
    }

    pub fn clear(self: &Arc<Self>) -> u64 {
        self.update(|payload| as_list(payload).clear()).1
    }
}

pub(crate) struct DiscardGuard<'a> {
    _io: std::sync::MutexGuard<'a, ()>,
}

/// Writes `{"schemaVersion": schema, "<key>": payload}` to `path` with the
/// atomic writer, creating its folder if need be.
pub(crate) fn write_file(
    path: &Path,
    schema: u64,
    key: &str,
    payload: &Value,
    pretty: bool,
) -> std::io::Result<()> {
    let mut file = Map::new();
    file.insert("schemaVersion".into(), json!(schema));
    file.insert(key.into(), payload.clone());
    let file = Value::Object(file);
    let text = if pretty {
        serde_json::to_string_pretty(&file)
    } else {
        serde_json::to_string(&file)
    }
    .map_err(std::io::Error::other)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    crate::atomic::write_sync(path, text)
}

pub(crate) fn parse(raw: &str, key: &str, empty: &Value) -> Option<(Value, u64)> {
    let Value::Object(mut file) = serde_json::from_str::<Value>(raw).ok()? else {
        return None;
    };
    let payload = file.remove(key)?;
    let same_shape =
        payload.is_object() == empty.is_object() && payload.is_array() == empty.is_array();
    if !same_shape {
        return None;
    }
    // A file without a marker was written by hand; read it as the current version.
    let schema = file
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .unwrap_or(SCHEMA_VERSION);
    Some((payload, schema))
}

pub(crate) fn move_aside(path: &Path) {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("settings.json");
    let aside = path.with_file_name(format!("{name}.corrupt-{stamp}"));
    match std::fs::rename(path, &aside) {
        Ok(()) => eprintln!(
            "moxie: {} was unreadable; moved to {} and starting from defaults",
            path.display(),
            aside.display()
        ),
        Err(e) => eprintln!("moxie: cannot move aside {}: {e}", path.display()),
    }
}

pub(crate) fn merge_top_level(payload: &mut Value, patch: &Map<String, Value>) {
    if !payload.is_object() {
        *payload = Value::Object(Map::new());
    }
    let Value::Object(object) = payload else {
        unreachable!()
    };
    for (key, value) in patch {
        if value.is_null() {
            object.remove(key);
        } else {
            object.insert(key.clone(), value.clone());
        }
    }
}

pub(crate) fn as_list(payload: &mut Value) -> &mut Vec<Value> {
    if !payload.is_array() {
        *payload = Value::Array(Vec::new());
    }
    match payload {
        Value::Array(list) => list,
        _ => unreachable!(),
    }
}
