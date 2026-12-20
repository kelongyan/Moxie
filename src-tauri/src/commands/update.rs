//! Online updates for the Windows build.
//!
//! Gitee is the default release source and GitHub is the fallback. The
//! frontend picks the release and renders the dialog; Rust owns the network
//! fetch, bounded response reads, resumable download attempts, cancellation,
//! SHA-256 verification and launching the NSIS installer.

use std::time::Duration;

use tauri::ipc::Channel;
use tauri::{Emitter, Manager, State};

mod download;
pub use download::{DownloadEvent, DownloadResult, UpdateDownloadRuntime};

const GITEE_RELEASES: &str = "https://gitee.com/api/v5/repos/yankelong/Moxie/releases?per_page=100";
const GITHUB_RELEASES: &str = "https://api.github.com/repos/kelongyan/Moxie/releases?per_page=100";
const RELEASE_LIST_LIMIT: usize = 4 * 1024 * 1024;
const TEXT_LIMIT: usize = 1024 * 1024;
const UPDATE_PREPARE_EVENT: &str = "moxie-update-prepare";

fn release_url(source: &str) -> Result<&'static str, String> {
    match source {
        "gitee" => Ok(GITEE_RELEASES),
        "github" => Ok(GITHUB_RELEASES),
        other => Err(format!("未知的更新源：{other}")),
    }
}

/// A redirect hop may only land on the two release hosts or their asset CDNs.
pub(crate) fn validate_release_url(url: &str) -> Result<(), String> {
    validate_common_url(url)?;
    let parsed = tauri::Url::parse(url).map_err(|_| "更新地址不合法".to_string())?;
    let host = parsed.host_str().unwrap_or_default();
    if matches!(
        host,
        "gitee.com"
            | "foruda.gitee.com"
            | "github.com"
            | "objects.githubusercontent.com"
            | "release-assets.githubusercontent.com"
    ) {
        Ok(())
    } else {
        Err(format!("不允许从该主机下载更新：{host}"))
    }
}

fn validate_common_url(url: &str) -> Result<(), String> {
    let parsed = tauri::Url::parse(url).map_err(|_| "更新地址不合法".to_string())?;
    if parsed.scheme() != "https" {
        return Err("更新地址必须为 HTTPS".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("更新地址不能包含凭据".to_string());
    }
    if parsed.port().is_some() && parsed.port() != Some(443) {
        return Err("更新地址端口不合法".to_string());
    }
    Ok(())
}

/// Initial asset URLs come from release metadata, so they must point at the
/// Moxie repository itself. CDN hosts are only valid after a redirect.
fn validate_release_asset_url(url: &str) -> Result<(), String> {
    validate_common_url(url)?;
    let parsed = tauri::Url::parse(url).map_err(|_| "更新地址不合法".to_string())?;
    let host = parsed.host_str().unwrap_or_default();
    let path = parsed.path();
    if (host == "gitee.com" && path.starts_with("/yankelong/Moxie/releases/download/"))
        || (host == "github.com" && path.starts_with("/kelongyan/Moxie/releases/download/"))
    {
        Ok(())
    } else {
        Err("更新地址不是 Moxie 的 Release 附件".to_string())
    }
}

fn validate_sha256(value: &str) -> Result<String, String> {
    let hash = value.trim();
    if hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Ok(hash.to_ascii_lowercase())
    } else {
        Err("发布缺少有效的 SHA-256 校验值，已拒绝下载".to_string())
    }
}

#[tauri::command]
pub async fn fetch_update_releases(source: String) -> Result<String, String> {
    let url = release_url(&source)?;
    let clients = download::clients(Duration::from_secs(10), Duration::from_secs(20))?;
    download::fetch_text(&clients, url, RELEASE_LIST_LIMIT).await
}

#[tauri::command]
pub async fn fetch_update_text(url: String) -> Result<String, String> {
    validate_release_asset_url(&url)?;
    let clients = download::clients(Duration::from_secs(10), Duration::from_secs(20))?;
    download::fetch_text(&clients, &url, TEXT_LIMIT).await
}

#[tauri::command]
pub async fn download_update_file(
    request_id: u32,
    url: String,
    expected_sha256: String,
    on_progress: Channel<DownloadEvent>,
    runtime: State<'_, UpdateDownloadRuntime>,
) -> Result<DownloadResult, String> {
    validate_release_asset_url(&url)?;
    let expected_sha256 = validate_sha256(&expected_sha256)?;
    let result = download::download_update_file(
        request_id,
        url,
        &expected_sha256,
        on_progress,
        runtime.inner(),
    )
    .await?;
    if let DownloadResult::Ready { installer_path, .. } = &result {
        runtime.remember_ready(std::path::Path::new(installer_path), &expected_sha256)?;
    }
    Ok(result)
}

#[tauri::command]
pub fn cancel_update_download(
    request_id: u32,
    runtime: State<'_, UpdateDownloadRuntime>,
) -> Result<(), String> {
    runtime.cancel(request_id)
}

#[tauri::command]
pub async fn prepare_update_for_install(
    app: tauri::AppHandle,
    runtime: State<'_, UpdateDownloadRuntime>,
) -> Result<(), String> {
    let labels: Vec<String> = app
        .webview_windows()
        .into_keys()
        .filter(|label| crate::commands::chat_window::is_editor_window(label))
        .collect();
    if labels.is_empty() {
        return Ok(());
    }
    let id = runtime.begin_prepare(&labels);
    for label in &labels {
        let _ = app.emit_to(
            tauri::EventTarget::webview_window(label),
            UPDATE_PREPARE_EVENT,
            id,
        );
    }
    runtime.wait_prepare(id).await
}

#[tauri::command]
pub fn ack_update_prepare(
    window: tauri::WebviewWindow,
    id: u64,
    ok: bool,
    runtime: State<'_, UpdateDownloadRuntime>,
) {
    runtime.ack_prepare(id, window.label(), ok);
}

#[tauri::command]
pub async fn launch_installer_and_exit(
    app: tauri::AppHandle,
    installer_path: String,
    runtime: State<'_, UpdateDownloadRuntime>,
) -> Result<(), String> {
    download::launch_installer_and_exit(app, installer_path, runtime.inner()).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sources_are_fixed_and_unknown_sources_are_refused() {
        assert_eq!(release_url("gitee").unwrap(), GITEE_RELEASES);
        assert_eq!(release_url("github").unwrap(), GITHUB_RELEASES);
        assert!(release_url("https://evil.example").is_err());
    }

    #[test]
    fn only_https_release_hosts_are_accepted() {
        assert!(validate_release_url(
            "https://gitee.com/yankelong/Moxie/releases/download/v1/Moxie.exe"
        )
        .is_ok());
        assert!(validate_release_url(
            "https://github.com/kelongyan/Moxie/releases/download/v1/Moxie.exe"
        )
        .is_ok());
        assert!(validate_release_url("https://objects.githubusercontent.com/a").is_ok());
        assert!(validate_release_url("https://foruda.gitee.com/attach_file/1/Moxie.exe").is_ok());
        for url in [
            "http://github.com/kelongyan/Moxie",
            "https://github.com.evil.example/Moxie.exe",
            "https://user:pass@github.com/kelongyan/Moxie.exe",
            "https://github.com:8443/kelongyan/Moxie.exe",
            "file:///C:/Windows/System32/calc.exe",
        ] {
            assert!(validate_release_url(url).is_err(), "{url}");
        }
    }

    #[test]
    fn initial_asset_urls_must_belong_to_the_moxie_release() {
        assert!(validate_release_asset_url(
            "https://gitee.com/yankelong/Moxie/releases/download/v1/Moxie.exe"
        )
        .is_ok());
        assert!(validate_release_asset_url(
            "https://github.com/kelongyan/Moxie/releases/download/v1/Moxie.exe"
        )
        .is_ok());
        for url in [
            "https://gitee.com/other/Moxie/releases/download/v1/Moxie.exe",
            "https://github.com/other/Moxie/releases/download/v1/Moxie.exe",
            "https://objects.githubusercontent.com/a",
            "https://foruda.gitee.com/attach_file/1/Moxie.exe",
        ] {
            assert!(validate_release_asset_url(url).is_err(), "{url}");
        }
    }

    #[test]
    fn installer_hashes_are_mandatory_and_validated() {
        assert_eq!(validate_sha256(&"A".repeat(64)).unwrap(), "a".repeat(64));
        for bad in ["", "abc", &"g".repeat(64), &"a".repeat(63)] {
            assert!(validate_sha256(bad).is_err(), "{bad}");
        }
    }
}
