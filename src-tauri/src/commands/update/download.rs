use serde::Serialize;
use sha2::{Digest, Sha256};
use std::future::{poll_fn, Future};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::pin::{pin, Pin};
use std::task::Poll;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::ipc::Channel;
use tauri::AppHandle;
use tokio::sync::oneshot;

mod runtime;
pub use runtime::UpdateDownloadRuntime;

const MAX_INSTALLER_BYTES: u64 = 512 * 1024 * 1024;
pub(super) const UPDATE_DIR: &str = "moxie-updates";
#[cfg(target_os = "windows")]
const UPDATE_INSTALLER_ARGS: [&str; 3] = ["/P", "/UPDATE", "/R"];

pub(super) fn clients(
    connect: Duration,
    total: Duration,
) -> Result<Vec<(String, reqwest::Client)>, String> {
    let redirect = || {
        reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 {
                return attempt.error(std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "更新地址重定向次数过多",
                ));
            }
            if super::validate_release_url(attempt.url().as_str()).is_ok() {
                attempt.follow()
            } else {
                attempt.error(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    "更新地址重定向到了不允许的主机",
                ))
            }
        })
    };
    let mut out = Vec::new();
    if aicompat::http::proxy_url().is_some() {
        if let Ok(builder) = crate::net::public_client(connect, total) {
            if let Ok(client) = builder.redirect(redirect()).build() {
                out.push(("configured proxy".to_string(), client));
            }
        }
    }
    let direct = crate::net::client(connect, total)
        .no_proxy()
        .redirect(redirect())
        .build()
        .map_err(|e| format!("初始化更新网络客户端失败：{e}"))?;
    out.push(("direct".to_string(), direct));
    Ok(out)
}

pub(super) async fn fetch_text(
    clients: &[(String, reqwest::Client)],
    url: &str,
    limit: usize,
) -> Result<String, String> {
    let mut failures = Vec::new();
    for (label, client) in clients {
        match client.get(url).send().await {
            Ok(response) => {
                if !response.status().is_success() {
                    failures.push(format!("[{label}] HTTP {}", response.status()));
                    continue;
                }
                let body = match crate::net::read_limited(response, limit).await {
                    Ok(Some(body)) => body,
                    Ok(None) => return Err(format!("更新响应超过大小上限（{limit} 字节）")),
                    Err(error) => {
                        failures.push(format!("[{label}] {error}"));
                        continue;
                    }
                };
                match String::from_utf8(body) {
                    Ok(text) => return Ok(text),
                    Err(_) => {
                        failures.push(format!("[{label}] 响应不是有效的 UTF-8 文本"));
                        continue;
                    }
                }
            }
            Err(error) => failures.push(format!("[{label}] {}", crate::net::error_text(&error))),
        }
    }
    Err(format!(
        "更新网络请求失败（{} 条路径均失败）：{}",
        failures.len(),
        failures.join("；")
    ))
}

#[derive(Clone, Serialize)]
#[serde(
    tag = "phase",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DownloadEvent {
    Connecting,
    Downloading {
        downloaded_bytes: u64,
        total_bytes: u64,
        speed_bps: u64,
    },
    Verifying,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DownloadResult {
    Ready {
        installer_path: String,
        verified: bool,
    },
    Cancelled,
}

struct PartialInstaller(PathBuf);

impl Drop for PartialInstaller {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

pub(super) async fn download_update_file(
    request_id: u32,
    url: String,
    expected_sha256: &str,
    on_progress: Channel<DownloadEvent>,
    runtime: &UpdateDownloadRuntime,
) -> Result<DownloadResult, String> {
    let (_lease, cancel) = runtime.begin(request_id)?;
    let report = |event| {
        let _ = on_progress.send(event);
    };
    report(DownloadEvent::Connecting);
    let temp_dir = std::env::temp_dir().join(UPDATE_DIR);
    let clients = tauri::async_runtime::spawn_blocking(move || {
        clients(Duration::from_secs(15), Duration::from_secs(600))
    })
    .await
    .map_err(|e| e.to_string())??;
    interrupt_download(
        cancel,
        download_installer(&clients, &url, expected_sha256, &temp_dir, report),
    )
    .await
}

async fn interrupt_download(
    mut cancel: oneshot::Receiver<()>,
    work: impl Future<Output = Result<DownloadResult, String>>,
) -> Result<DownloadResult, String> {
    let mut work = pin!(work);
    poll_fn(|cx| {
        if let Poll::Ready(result) = work.as_mut().poll(cx) {
            return Poll::Ready(result);
        }
        if Pin::new(&mut cancel).poll(cx).is_ready() {
            return Poll::Ready(Ok(DownloadResult::Cancelled));
        }
        Poll::Pending
    })
    .await
}

async fn download_installer(
    clients: &[(String, reqwest::Client)],
    url: &str,
    expected_sha256: &str,
    temp_dir: &Path,
    report: impl Fn(DownloadEvent),
) -> Result<DownloadResult, String> {
    std::fs::create_dir_all(temp_dir).map_err(|e| format!("创建更新目录失败：{e}"))?;
    cleanup_stale_files(temp_dir);
    let mut failures = Vec::new();
    'attempts: for (index, (label, client)) in clients.iter().enumerate() {
        if index > 0 {
            report(DownloadEvent::Connecting);
        }
        let mut response = match client.get(url).send().await {
            Ok(response) => response,
            Err(error) => {
                failures.push(format!("[{label}] {}", crate::net::error_text(&error)));
                continue;
            }
        };
        if !response.status().is_success() {
            failures.push(format!("[{label}] HTTP {}", response.status()));
            continue;
        }
        let total_bytes = response.content_length().unwrap_or(0);
        if total_bytes > MAX_INSTALLER_BYTES {
            return Err("安装包超过下载大小上限".to_string());
        }
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let partial_path =
            temp_dir.join(format!("Moxie-update-{}-{stamp}.part", std::process::id()));
        let file = std::fs::File::create_new(&partial_path)
            .map_err(|e| format!("创建更新文件失败：{e}"))?;
        let partial = PartialInstaller(partial_path.clone());
        let mut file = file;
        let mut hasher = Sha256::new();
        let mut downloaded_bytes = 0u64;
        let start_time = Instant::now();
        let mut last_emit = start_time;
        report(DownloadEvent::Downloading {
            downloaded_bytes,
            total_bytes,
            speed_bps: 0,
        });
        loop {
            let chunk = match response.chunk().await {
                Ok(Some(chunk)) => chunk,
                Ok(None) => break,
                Err(error) => {
                    failures.push(format!("[{label}] {}", crate::net::error_text(&error)));
                    drop(file);
                    drop(partial);
                    continue 'attempts;
                }
            };
            downloaded_bytes += chunk.len() as u64;
            if downloaded_bytes > MAX_INSTALLER_BYTES {
                return Err("安装包超过下载大小上限".to_string());
            }
            file.write_all(&chunk)
                .map_err(|e| format!("写入更新文件失败：{e}"))?;
            hasher.update(&chunk);
            if last_emit.elapsed().as_millis() >= 80
                || (total_bytes > 0 && downloaded_bytes >= total_bytes)
            {
                last_emit = Instant::now();
                let elapsed = start_time.elapsed().as_secs_f64();
                report(DownloadEvent::Downloading {
                    downloaded_bytes,
                    total_bytes,
                    speed_bps: if elapsed > 0.0 {
                        (downloaded_bytes as f64 / elapsed) as u64
                    } else {
                        0
                    },
                });
            }
        }
        file.flush().map_err(|e| format!("同步更新文件失败：{e}"))?;
        drop(file);
        report(DownloadEvent::Verifying);
        let actual = format!("{:x}", hasher.finalize());
        if !actual.eq_ignore_ascii_case(expected_sha256.trim()) {
            return Err("安装包完整性校验失败（SHA-256 不匹配）".to_string());
        }
        let target = partial.0.with_extension("exe");
        std::fs::rename(&partial.0, &target).map_err(|e| format!("保存安装包失败：{e}"))?;
        return Ok(DownloadResult::Ready {
            installer_path: target.to_string_lossy().to_string(),
            verified: true,
        });
    }
    Err(format!(
        "下载安装包失败（{} 条路径均失败）：{}",
        failures.len(),
        failures.join("；")
    ))
}

fn cleanup_stale_files(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let extension = path.extension().and_then(|ext| ext.to_str());
        if matches!(extension, Some("part" | "exe")) {
            let _ = std::fs::remove_file(path);
        }
    }
}

pub(super) async fn launch_installer_and_exit(
    app: AppHandle,
    installer_path: String,
    runtime: &UpdateDownloadRuntime,
) -> Result<(), String> {
    let ready = runtime.ready_for(Path::new(&installer_path))?;
    #[cfg(target_os = "windows")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            verify_installer_hash(&ready.path, &ready.sha256)?;
            spawn_installer_with_retry(&ready.path)
        })
        .await
        .map_err(|e| e.to_string())??;
        tauri_plugin_single_instance::destroy(&app);
        app.exit(0);
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, ready);
        Err("自动更新仅支持 Windows".to_string())
    }
}

fn verify_installer_hash(path: &Path, expected: &str) -> Result<(), String> {
    let mut file = std::fs::File::open(path).map_err(|_| "安装包文件不存在".to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|e| format!("读取安装包失败：{e}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    let actual = format!("{:x}", hasher.finalize());
    if actual.eq_ignore_ascii_case(expected) {
        Ok(())
    } else {
        Err("安装包在下载后发生变化，请重新下载".to_string())
    }
}

#[cfg(target_os = "windows")]
fn spawn_installer_with_retry(path: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let waits = [0u64, 500, 1000, 1500, 2000];
    let mut last = None;
    for wait in waits {
        if wait > 0 {
            std::thread::sleep(Duration::from_millis(wait));
        }
        match std::process::Command::new(path)
            .creation_flags(0x00000008)
            .args(UPDATE_INSTALLER_ARGS)
            .spawn()
        {
            Ok(_) => return Ok(()),
            Err(error) if error.raw_os_error() == Some(32) => last = Some(error),
            Err(error) => return Err(format!("启动安装程序失败：{error}")),
        }
    }
    Err(format!(
        "启动安装程序失败：{}",
        last.map(|e| e.to_string()).unwrap_or_default()
    ))
}

#[cfg(test)]
mod tests;
