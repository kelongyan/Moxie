use super::*;
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::sync::mpsc;
use std::thread;

const SAMPLE: &[u8] = b"Moxie installer test bytes";

fn serve(stall: bool) -> (String, mpsc::Sender<()>, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/update.exe", listener.local_addr().unwrap());
    let (stop, release) = mpsc::channel();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut request = BufReader::new(&stream);
        let mut line = String::new();
        while request.read_line(&mut line).unwrap() > 0 && line != "\r\n" {
            line.clear();
        }
        let length = if stall {
            SAMPLE.len() * 2
        } else {
            SAMPLE.len()
        };
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        if stall {
            thread::sleep(Duration::from_millis(130));
        }
        stream.write_all(SAMPLE).unwrap();
        if stall {
            let _ = release.recv_timeout(Duration::from_secs(5));
        }
    });
    (url, stop, server)
}

fn test_clients() -> Vec<(String, reqwest::Client)> {
    vec![(
        "loopback".into(),
        reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(4))
            .build()
            .unwrap(),
    )]
}

fn temp_dir(label: &str) -> PathBuf {
    std::env::temp_dir().join(format!(
        "moxie-{label}-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ))
}

#[test]
fn cancelling_a_download_cleans_the_partial_file_and_allows_retry() {
    let (url, stop, server) = serve(true);
    let dir = temp_dir("cancel-test");
    let runtime = UpdateDownloadRuntime::default();
    let (lease, cancel) = runtime.begin(1).unwrap();
    assert!(runtime.begin(2).is_err());
    runtime.cancel(2).unwrap();
    let expected = format!("{:x}", Sha256::digest(SAMPLE));
    let result = tauri::async_runtime::block_on(async {
        interrupt_download(
            cancel,
            download_installer(&test_clients(), &url, &expected, &dir, |event| {
                if let DownloadEvent::Downloading {
                    downloaded_bytes, ..
                } = event
                {
                    if downloaded_bytes > 0 {
                        runtime.cancel(1).unwrap();
                    }
                }
            }),
        )
        .await
    });
    let _ = stop.send(());
    server.join().unwrap();
    assert!(matches!(result.unwrap(), DownloadResult::Cancelled));
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    std::fs::remove_dir_all(dir).unwrap();
    drop(lease);
    assert!(runtime.begin(2).is_ok());
}

#[test]
fn a_matching_hash_is_required() {
    let expected = format!("{:x}", Sha256::digest(SAMPLE));
    for (hash, should_pass) in [(expected.as_str(), true), ("wrong hash", false)] {
        let (url, _, server) = serve(false);
        let dir = temp_dir("verify-test");
        let verifying = std::cell::Cell::new(false);
        let result = tauri::async_runtime::block_on(download_installer(
            &test_clients(),
            &url,
            hash,
            &dir,
            |event| {
                if matches!(event, DownloadEvent::Verifying) {
                    verifying.set(true);
                }
            },
        ));
        server.join().unwrap();
        assert!(verifying.get());
        if should_pass {
            match result.unwrap() {
                DownloadResult::Ready {
                    installer_path,
                    verified,
                } => {
                    assert!(verified);
                    assert_eq!(std::fs::read(&installer_path).unwrap(), SAMPLE);
                    std::fs::remove_file(installer_path).unwrap();
                }
                DownloadResult::Cancelled => panic!("unexpected cancellation"),
            }
        } else {
            assert!(result.unwrap_err().contains("校验失败"));
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}

#[test]
fn the_installer_hash_is_checked_again_before_launch() {
    let dir = temp_dir("rehash-test");
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("Moxie-update.exe");
    std::fs::write(&path, SAMPLE).unwrap();
    let expected = format!("{:x}", Sha256::digest(SAMPLE));
    verify_installer_hash(&path, &expected).unwrap();
    std::fs::write(&path, b"changed").unwrap();
    assert!(verify_installer_hash(&path, &expected).is_err());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn launch_only_accepts_the_latest_verified_installer() {
    let dir = std::env::temp_dir().join(UPDATE_DIR);
    std::fs::create_dir_all(&dir).unwrap();
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let path = dir.join(format!("Moxie-test-{stamp}.exe"));
    let other = dir.join(format!("Moxie-other-{stamp}.exe"));
    std::fs::write(&path, SAMPLE).unwrap();
    std::fs::write(&other, SAMPLE).unwrap();
    let expected = format!("{:x}", Sha256::digest(SAMPLE));
    let runtime = UpdateDownloadRuntime::default();
    runtime.remember_ready(&path, &expected).unwrap();
    assert_eq!(runtime.ready_for(&path).unwrap().sha256, expected);
    assert!(runtime.ready_for(&other).is_err());

    let (lease, _cancel) = runtime.begin(1).unwrap();
    assert!(runtime.ready_for(&path).is_err());
    drop(lease);
    let _ = std::fs::remove_file(path);
    let _ = std::fs::remove_file(other);
}

#[test]
fn install_preparation_requires_each_window_to_confirm() {
    let runtime = UpdateDownloadRuntime::default();
    let labels = vec!["main".to_string(), "window-2".to_string()];
    let id = runtime.begin_prepare(&labels);
    runtime.ack_prepare(id, "main", true);
    runtime.ack_prepare(id, "window-2", true);
    tauri::async_runtime::block_on(runtime.wait_prepare(id)).unwrap();

    let id = runtime.begin_prepare(&labels);
    runtime.ack_prepare(id, "main", false);
    runtime.ack_prepare(id, "window-2", true);
    assert!(tauri::async_runtime::block_on(runtime.wait_prepare(id)).is_err());
}

#[cfg(target_os = "windows")]
#[test]
fn the_installer_uses_passive_update_and_restart_flags() {
    assert_eq!(UPDATE_INSTALLER_ARGS, ["/P", "/UPDATE", "/R"]);
}
