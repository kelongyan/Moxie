use aicompat::providers::custom;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

// The frontend uses this through CustomEndpointModel in platform/ipc-auth.ts.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(test, derive(specta::Type))]
pub struct CustomEndpointModel {
    pub id: String,
    pub alias: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct CustomEndpointConfig {
    pub base_url: String,
    pub api_key: Option<String>,
    // Older builds still read one model. Keep it as the first enabled id.
    model: String,
    #[serde(default)]
    models: Vec<CustomEndpointModel>,
}

impl CustomEndpointConfig {
    pub fn model_id(&self, requested: Option<&str>) -> Option<&str> {
        requested
            .and_then(|id| self.models.iter().find(|model| model.id == id))
            .or_else(|| self.models.first())
            .map(|model| model.id.as_str())
    }

    fn load_legacy_models(&mut self, choices: impl IntoIterator<Item = String>) {
        // The old writing and chat pickers could each name a different id.
        // Keep those choices alongside the endpoint's original default.
        self.models = normalise_models(
            std::iter::once(self.model.clone())
                .chain(choices)
                .map(|id| CustomEndpointModel { id, alias: None }),
        );
    }

    fn into_status(self) -> CustomEndpointStatus {
        CustomEndpointStatus {
            has_api_key: self.api_key.as_deref().is_some_and(|k| !k.is_empty()),
            api_key: None,
            base_url: self.base_url,
            models: self.models,
        }
    }
}

fn normalise_models(
    models: impl IntoIterator<Item = CustomEndpointModel>,
) -> Vec<CustomEndpointModel> {
    let mut seen = HashSet::new();
    models
        .into_iter()
        .filter_map(|model| {
            let id = model.id.trim();
            if id.is_empty() || !seen.insert(id.to_owned()) {
                return None;
            }
            let alias = model
                .alias
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            Some(CustomEndpointModel {
                id: id.to_owned(),
                alias: alias.map(str::to_owned),
            })
        })
        .collect()
}

fn config_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("custom_endpoint.json"))
}

/// What the settings page is told about the saved endpoint. The key never
/// goes back to the webview; `api_key` is always null and `has_api_key` says whether one is stored.
/// TypeScript: `CustomEndpointConfig` in `platform/ipc-auth.ts`.
#[derive(Serialize)]
#[cfg_attr(test, derive(specta::Type))]
pub struct CustomEndpointStatus {
    base_url: String,
    api_key: Option<String>,
    has_api_key: bool,
    models: Vec<CustomEndpointModel>,
}

// Listened to by the webview in platform/ipc-auth.ts.
const CHANGED: &str = "custom-endpoint-changed";

/// Saves the endpoint. A missing key keeps the stored one while the URL stays
/// the same; for another URL the old key is dropped rather than sent to the new host.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub fn set_custom_endpoint(
    app: AppHandle,
    base_url: String,
    api_key: Option<String>,
    models: Vec<CustomEndpointModel>,
) -> Result<CustomEndpointStatus, String> {
    let models = normalise_models(models);
    let model = models
        .first()
        .ok_or("Select at least one model.")?
        .id
        .clone();
    let path = config_file_path(&app)?;
    let api_key = key_for(&app, &base_url, api_key);
    check_key_transport(&base_url, api_key.as_deref())?;
    let config = CustomEndpointConfig {
        base_url,
        api_key,
        model,
        models,
    };
    let json = serde_json::to_string(&config).map_err(|e| e.to_string())?;
    crate::atomic::write_secret_sync(&path, json).map_err(|e| e.to_string())?;
    crate::settings::emit_to_all(&app, CHANGED, ());
    Ok(config.into_status())
}

pub fn load_custom_endpoint(app: &AppHandle) -> Result<Option<CustomEndpointConfig>, String> {
    let path = config_file_path(app)?;
    if !path.exists() {
        return Ok(None);
    }
    let text = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let mut config: CustomEndpointConfig =
        serde_json::from_str(&text).map_err(|e| e.to_string())?;
    if config.models.is_empty() {
        config.load_legacy_models(
            ["agentModels", "writingModels"]
                .into_iter()
                .filter_map(|key| {
                    let models = crate::settings::read_setting(app, key)?;
                    models.get("custom")?.as_str().map(str::to_owned)
                }),
        );
    }
    Ok(Some(config))
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub fn custom_endpoint_status(app: AppHandle) -> Result<Option<CustomEndpointStatus>, String> {
    Ok(load_custom_endpoint(&app)?.map(CustomEndpointConfig::into_status))
}

/// The key to use with `base_url`. An unreadable stored config counts as none,
/// since saving over it is how the user repairs it.
fn key_for(app: &AppHandle, base_url: &str, typed: Option<String>) -> Option<String> {
    resolve_key(load_custom_endpoint(app).ok().flatten(), base_url, typed)
}

/// The key typed, else the stored one, but only for the URL it was saved with,
/// so a new host never gets the old key.
fn resolve_key(
    stored: Option<CustomEndpointConfig>,
    base_url: &str,
    typed: Option<String>,
) -> Option<String> {
    if let Some(key) = typed.filter(|k| !k.trim().is_empty()) {
        return Some(key);
    }
    stored
        .filter(|c| same_endpoint(&c.base_url, base_url))
        .and_then(|c| c.api_key)
}

fn same_endpoint(a: &str, b: &str) -> bool {
    a.trim().trim_end_matches('/') == b.trim().trim_end_matches('/')
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub fn clear_custom_endpoint(app: AppHandle) -> Result<(), String> {
    let path = config_file_path(&app)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
        crate::settings::emit_to_all(&app, CHANGED, ());
    }
    Ok(())
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn fetch_custom_models(
    app: AppHandle,
    base_url: String,
    api_key: Option<String>,
) -> Result<Vec<String>, String> {
    crate::ai::ensure_on(&app)?;
    let api_key = key_for(&app, &base_url, api_key);
    check_key_transport(&base_url, api_key.as_deref())?;
    custom::list_models(&base_url, api_key.as_deref()).await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn test_custom_endpoint(
    app: AppHandle,
    base_url: String,
    api_key: Option<String>,
) -> Result<(), String> {
    crate::ai::ensure_on(&app)?;
    let api_key = key_for(&app, &base_url, api_key);
    check_key_transport(&base_url, api_key.as_deref())?;
    custom::list_models(&base_url, api_key.as_deref())
        .await
        .map(|_| ())
}

/// Refuses an API key for an address that would carry it in the clear: a
/// plain-HTTP endpoint is only allowed on this computer, and only without a
/// key elsewhere.
fn check_key_transport(base_url: &str, api_key: Option<&str>) -> Result<(), String> {
    if api_key.is_some_and(|key| !key.trim().is_empty()) && !custom::may_send_key(base_url) {
        return Err("API keys are sent only over https://, or http:// to this computer. Use an https address, or leave the key empty for a local server.".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoints_match_ignoring_a_trailing_slash_only() {
        assert!(same_endpoint(
            "http://localhost:11434/v1/",
            "http://localhost:11434/v1"
        ));
        assert!(!same_endpoint(
            "http://localhost:11434/v1",
            "https://evil.example/v1"
        ));
    }

    #[test]
    fn an_api_key_is_refused_for_an_http_host_elsewhere() {
        assert!(check_key_transport("https://api.example/v1", Some("sk-key")).is_ok());
        assert!(check_key_transport("http://localhost:11434/v1", Some("sk-key")).is_ok());
        assert!(check_key_transport("http://127.0.0.1:11434/v1", Some("sk-key")).is_ok());
        assert!(check_key_transport("http://192.168.1.5:11434/v1", Some("sk-key")).is_err());
        assert!(check_key_transport("http://api.example/v1", Some("sk-key")).is_err());
        // A local server with no key stays usable.
        assert!(check_key_transport("http://192.168.1.5:11434/v1", None).is_ok());
        assert!(check_key_transport("http://192.168.1.5:11434/v1", Some("  ")).is_ok());
    }

    #[test]
    fn the_stored_key_only_goes_to_the_url_it_was_saved_for() {
        let stored = || {
            Some(CustomEndpointConfig {
                base_url: "https://api.example/v1".to_string(),
                api_key: Some("sk-stored".to_string()),
                model: "m".to_string(),
                models: vec![],
            })
        };
        // Re-saved or tested with the key field left blank.
        assert_eq!(
            resolve_key(stored(), "https://api.example/v1/", None).as_deref(),
            Some("sk-stored")
        );
        assert_eq!(
            resolve_key(stored(), "https://api.example/v1", Some(" ".into())).as_deref(),
            Some("sk-stored")
        );
        // Moved to another host: the old key stays behind.
        assert_eq!(resolve_key(stored(), "http://other.example/v1", None), None);
        // A typed key always wins; nothing stored means no key.
        assert_eq!(
            resolve_key(stored(), "http://other.example/v1", Some("sk-new".into())).as_deref(),
            Some("sk-new")
        );
        assert_eq!(resolve_key(None, "https://api.example/v1", None), None);
    }

    #[test]
    fn old_endpoints_keep_the_default_and_previous_chat_and_writing_choices() {
        let mut config: CustomEndpointConfig = serde_json::from_str(
            r#"{"base_url":"https://api.example/v1","api_key":null,"model":"original"}"#,
        )
        .unwrap();
        assert!(config.models.is_empty());
        config.load_legacy_models(["chat".into(), "writing".into(), "original".into()]);
        assert_eq!(config.model_id(None), Some("original"));
        assert_eq!(config.model_id(Some("chat")), Some("chat"));
        assert_eq!(config.model_id(Some("writing")), Some("writing"));
        assert_eq!(config.models.len(), 3);
    }

    #[test]
    fn saved_aliases_round_trip_without_becoming_request_ids() {
        let models = normalise_models([
            CustomEndpointModel {
                id: " model-a ".into(),
                alias: Some(" Draft ".into()),
            },
            CustomEndpointModel {
                id: "model-b".into(),
                alias: Some(" Fast ".into()),
            },
            CustomEndpointModel {
                id: "model-b".into(),
                alias: Some("Duplicate".into()),
            },
            CustomEndpointModel {
                id: " ".into(),
                alias: None,
            },
            CustomEndpointModel {
                id: "model-c".into(),
                alias: Some(" ".into()),
            },
        ]);
        let config = CustomEndpointConfig {
            base_url: "https://api.example/v1".into(),
            api_key: Some("sk-example".into()),
            model: "model-a".into(),
            models,
        };
        let config: CustomEndpointConfig =
            serde_json::from_str(&serde_json::to_string(&config).unwrap()).unwrap();
        assert_eq!(config.model_id(Some("model-b")), Some("model-b"));
        assert_eq!(config.model_id(Some("Fast")), Some("model-a"));
        assert_eq!(config.model_id(Some("removed")), Some("model-a"));
        let status = config.into_status();
        assert_eq!(status.models.len(), 3);
        assert_eq!(status.models[0].alias.as_deref(), Some("Draft"));
        assert_eq!(status.models[1].alias.as_deref(), Some("Fast"));
        assert_eq!(status.models[2].alias, None);
        assert!(status.has_api_key);
        assert_eq!(status.api_key, None);
    }
}
