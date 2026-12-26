//! Every store the app keeps (settings, UI state, the chat history).

use super::lazy_store::LazyStore;
use super::*;

/// The chat history's kind tag. The clipboard history it once shared the
/// commands with left with the plugin system; a stored file's `"chat"` value
/// is read, anything else as `"chat"` too.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[cfg_attr(test, derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum HistoryKind {
    Chat,
}

impl HistoryKind {
    pub(crate) fn stem(self) -> &'static str {
        match self {
            Self::Chat => "chat-history",
        }
    }

    pub(crate) fn max(self) -> usize {
        match self {
            Self::Chat => chat_history::MAX_CONVERSATIONS,
        }
    }

    /// What makes two entries the same: a conversation's id.
    pub(crate) fn key_of(self, entry: &Value) -> Option<&str> {
        let field = match self {
            Self::Chat => "id",
        };
        entry.get(field)?.as_str()
    }

    pub(crate) fn valid(self, entry: &Value) -> bool {
        let Some(key) = self.key_of(entry) else {
            return false;
        };
        match self {
            // The id names the conversation's file.
            Self::Chat => {
                chat_history::safe_id(key)
                    && entry.get("updatedAt").is_some_and(Value::is_number)
                    && entry.get("turns").is_some_and(Value::is_array)
            }
        }
    }

    /// Order and cap: conversations most recently active first (stable, so an
    /// upserted entry leads ties). Returns the overflow.
    pub(crate) fn tidy(self, list: &mut Vec<Value>) -> Vec<Value> {
        if self == Self::Chat {
            let updated = |e: &Value| e.get("updatedAt").and_then(Value::as_f64).unwrap_or(0.0);
            list.sort_by(|a, b| updated(b).total_cmp(&updated(a)));
        }
        list.split_off(list.len().min(self.max()))
    }
}

pub struct Stores {
    pub settings: Arc<Store>,
    pub ui_state: Arc<Store>,
    pub chat: LazyStore<ChatHistory>,
}

impl Stores {
    pub fn load(config_dir: &Path, data_dir: &Path) -> Self {
        let settings = Store::load(
            config_dir.join(file_name("settings")),
            "settings",
            json!({}),
            true,
        );
        Self {
            settings: Arc::new(settings),
            ui_state: Arc::new(Store::load(
                data_dir.join(file_name("ui-state")),
                "state",
                json!({}),
                true,
            )),
            chat: LazyStore::new(data_dir.to_path_buf(), ChatHistory::load),
        }
    }

    pub fn patch_settings(&self, patch: &Map<String, Value>) -> u64 {
        self.settings.patch(patch)
    }

    /// Adds the fields of `defaults` the settings lack, under one lock, so it never
    /// overwrites a value. A window with an empty boot snapshot writes defaults
    /// through this, so a later reload can't undo the user's changes.
    pub fn fill_missing_settings(
        &self,
        defaults: &Map<String, Value>,
    ) -> Option<(Map<String, Value>, u64)> {
        self.settings.fill_missing(defaults)
    }

    pub fn flush_all(&self) {
        for store in [&self.settings, &self.ui_state] {
            if let Err(e) = store.flush() {
                eprintln!("moxie: cannot write {}: {e}", store.path.display());
            }
        }
        if let Some(chat) = self.chat.loaded() {
            chat.flush();
        }
    }
}

/// A store file read once without keeping a `Store` for it: its payload under
/// `key`, or `None` when missing or malformed. A newer `schemaVersion` keeps unknown fields.
pub fn read_store_file(path: &Path, key: &str, empty: &Value) -> Option<Value> {
    let raw = std::fs::read_to_string(path).ok()?;
    parse(&raw, key, empty).map(|(payload, _)| payload)
}

#[cfg(test)]
mod startup_tests {
    use super::*;

    fn chat_dir(data: &Path) -> PathBuf {
        data.join(file_name("chat-history").trim_end_matches(".json"))
    }

    fn seed_histories(data: &Path) {
        let dir = chat_dir(data);
        std::fs::create_dir_all(&dir).unwrap();
        let entry = json!({ "id": "saved", "updatedAt": 1, "turns": ["kept"] });
        write_file(&dir.join("saved.json"), 1, "entry", &entry, false).unwrap();
    }

    #[test]
    fn startup_leaves_unused_history_files_untouched() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(chat_dir(dir.path())).unwrap();
        let index = chat_dir(dir.path()).join("index.json");
        std::fs::write(&index, "not json").unwrap();
        let stores = Stores::load(dir.path(), dir.path());
        stores.flush_all();
        assert_eq!(std::fs::read_to_string(&index).unwrap(), "not json");
    }

    #[test]
    fn unused_flush_does_not_load_histories_and_first_read_sees_saved_data() {
        let dir = tempfile::tempdir().unwrap();
        let stores = Stores::load(dir.path(), dir.path());
        stores.flush_all();
        // A store read by startup or flush would have cached an empty snapshot.
        seed_histories(dir.path());
        assert_eq!(stores.chat.list()[0]["id"], "saved");
        assert_eq!(stores.chat.get("saved").unwrap()["turns"], json!(["kept"]));
        stores.flush_all();
    }

    #[test]
    fn first_writes_load_saved_histories_before_merging_and_flush_them() {
        let dir = tempfile::tempdir().unwrap();
        let stores = Stores::load(dir.path(), dir.path());
        seed_histories(dir.path());
        stores
            .chat
            .save(json!({ "id": "new", "updatedAt": 2, "turns": [] }));
        stores.flush_all();
        let reloaded = Stores::load(dir.path(), dir.path());
        assert_eq!(reloaded.chat.list().as_array().unwrap().len(), 2);
        assert_eq!(reloaded.chat.list()[1]["id"], "saved");
    }

    #[test]
    fn flushing_a_used_history_leaves_the_other_store_unloaded() {
        let dir = tempfile::tempdir().unwrap();
        let stores = Stores::load(dir.path(), dir.path());
        seed_histories(dir.path());
        stores.flush_all();
        assert!(stores.chat.loaded().is_none());
        assert_eq!(stores.chat.list()[0]["id"], "saved");
        stores.flush_all();
    }

    #[test]
    fn settings_and_ui_state_are_loaded_before_the_boot_snapshot() {
        let dir = tempfile::tempdir().unwrap();
        let settings = dir.path().join(file_name("settings"));
        let ui = dir.path().join(file_name("ui-state"));
        write_file(&settings, 1, "settings", &json!({ "theme": "dark" }), true).unwrap();
        write_file(&ui, 1, "state", &json!({ "sidebarWidth": 240 }), true).unwrap();
        let stores = Stores::load(dir.path(), dir.path());
        write_file(&settings, 1, "settings", &json!({}), true).unwrap();
        write_file(&ui, 1, "state", &json!({}), true).unwrap();
        assert_eq!(stores.settings.snapshot().0["theme"], "dark");
        assert_eq!(stores.ui_state.snapshot().0["sidebarWidth"], 240);
    }

    #[test]
    fn concurrent_first_writes_keep_every_entry_and_the_saved_history() {
        let dir = tempfile::tempdir().unwrap();
        let stores = Stores::load(dir.path(), dir.path());
        seed_histories(dir.path());
        let start = std::sync::Barrier::new(8);
        std::thread::scope(|scope| {
            for i in 0..8 {
                let stores = &stores;
                let start = &start;
                scope.spawn(move || {
                    start.wait();
                    stores
                        .chat
                        .save(json!({ "id": format!("new{i}"), "updatedAt": i + 2, "turns": [] }));
                });
            }
        });
        stores.flush_all();
        let reloaded = Stores::load(dir.path(), dir.path());
        assert_eq!(reloaded.chat.list().as_array().unwrap().len(), 9);
    }
}
