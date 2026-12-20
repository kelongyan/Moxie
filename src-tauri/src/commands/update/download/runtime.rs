use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tokio::sync::oneshot;

use super::UPDATE_DIR;

#[derive(Default)]
pub struct UpdateDownloadRuntime {
    active: Mutex<Option<ActiveDownload>>,
    ready: Mutex<Option<ReadyInstaller>>,
    prepare: Mutex<Option<PrepareUpdate>>,
    next_prepare: AtomicU64,
}

struct ActiveDownload {
    id: u32,
    cancel: Option<oneshot::Sender<()>>,
}

#[derive(Clone)]
pub(super) struct ReadyInstaller {
    pub(super) path: PathBuf,
    pub(super) sha256: String,
}

struct PrepareUpdate {
    id: u64,
    waiting: HashSet<String>,
    failed: bool,
}

impl UpdateDownloadRuntime {
    pub(super) fn begin(
        &self,
        id: u32,
    ) -> Result<(DownloadLease<'_>, oneshot::Receiver<()>), String> {
        let mut active = self.active.lock().map_err(|e| e.to_string())?;
        if active.is_some() {
            return Err("已有更新下载正在进行".to_string());
        }
        let (cancel, receiver) = oneshot::channel();
        *active = Some(ActiveDownload {
            id,
            cancel: Some(cancel),
        });
        if let Ok(mut ready) = self.ready.lock() {
            *ready = None;
        }
        Ok((DownloadLease(self), receiver))
    }

    pub fn cancel(&self, id: u32) -> Result<(), String> {
        let mut active = self.active.lock().map_err(|e| e.to_string())?;
        if let Some(download) = active.as_mut().filter(|download| download.id == id) {
            if let Some(cancel) = download.cancel.take() {
                let _ = cancel.send(());
            }
        }
        Ok(())
    }

    pub(crate) fn remember_ready(&self, path: &Path, sha256: &str) -> Result<(), String> {
        let canonical = path
            .canonicalize()
            .map_err(|_| "安装包文件不存在".to_string())?;
        let temp = std::env::temp_dir()
            .join(UPDATE_DIR)
            .canonicalize()
            .map_err(|_| "更新目录不存在".to_string())?;
        if !canonical.starts_with(&temp)
            || canonical.extension().and_then(|ext| ext.to_str()) != Some("exe")
        {
            return Err("安装包路径不在更新目录中".to_string());
        }
        *self.ready.lock().map_err(|e| e.to_string())? = Some(ReadyInstaller {
            path: canonical,
            sha256: sha256.to_ascii_lowercase(),
        });
        Ok(())
    }

    pub(super) fn ready_for(&self, path: &Path) -> Result<ReadyInstaller, String> {
        let canonical = path
            .canonicalize()
            .map_err(|_| "安装包文件不存在".to_string())?;
        let temp = std::env::temp_dir()
            .join(UPDATE_DIR)
            .canonicalize()
            .map_err(|_| "更新目录不存在".to_string())?;
        if !canonical.starts_with(&temp)
            || canonical.extension().and_then(|ext| ext.to_str()) != Some("exe")
        {
            return Err("安装包路径不在更新目录中".to_string());
        }
        let ready = self
            .ready
            .lock()
            .map_err(|e| e.to_string())?
            .clone()
            .ok_or_else(|| "没有已验证的安装包，请重新下载".to_string())?;
        if ready.path != canonical {
            return Err("安装包与最近一次校验下载不匹配".to_string());
        }
        Ok(ready)
    }

    pub(crate) fn begin_prepare(&self, labels: &[String]) -> u64 {
        let id = self.next_prepare.fetch_add(1, Ordering::Relaxed) + 1;
        if let Ok(mut prepare) = self.prepare.lock() {
            *prepare = Some(PrepareUpdate {
                id,
                waiting: labels.iter().cloned().collect(),
                failed: false,
            });
        }
        id
    }

    pub(crate) fn ack_prepare(&self, id: u64, label: &str, ok: bool) {
        if let Ok(mut prepare) = self.prepare.lock() {
            if let Some(state) = prepare.as_mut().filter(|state| state.id == id) {
                if !ok {
                    state.failed = true;
                }
                state.waiting.remove(label);
            }
        }
    }

    pub(crate) async fn wait_prepare(&self, id: u64) -> Result<(), String> {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let outcome = {
                let mut prepare = self.prepare.lock().map_err(|e| e.to_string())?;
                let result = match prepare.as_ref() {
                    Some(state) if state.id == id => {
                        if state.failed {
                            Some(Err("请先保存未保存的文档，再重试安装更新".to_string()))
                        } else if state.waiting.is_empty() {
                            Some(Ok(()))
                        } else {
                            None
                        }
                    }
                    _ => Some(Err("更新准备请求已失效，请重试".to_string())),
                };
                if result.is_some() {
                    *prepare = None;
                }
                result
            };
            if let Some(result) = outcome {
                return result;
            }
            if Instant::now() >= deadline {
                if let Ok(mut prepare) = self.prepare.lock() {
                    *prepare = None;
                }
                return Err("等待其他窗口保存文档超时，请关闭未响应窗口后重试".to_string());
            }
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
    }
}

pub(super) struct DownloadLease<'a>(&'a UpdateDownloadRuntime);

impl Drop for DownloadLease<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.0.active.lock() {
            *active = None;
        }
    }
}
