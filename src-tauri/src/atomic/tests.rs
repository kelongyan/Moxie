use super::*;

#[cfg(windows)]
#[test]
fn a_secret_file_is_owner_only_on_windows() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("secret.json");
    write_secret_sync(&path, "{\"key\":\"x\"}").unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "{\"key\":\"x\"}");
    let out = std::process::Command::new("icacls")
        .arg(&path)
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&out.stdout);
    // A protected DACL has no inherited entries: only the owner remains.
    assert!(!text.contains("(I)"), "{text}");
    // The owner's own ACE is there (not an empty DACL that would lock the
    // app out too); reading the file above already proved access works.
    assert!(text.contains(":("), "{text}");
}

#[test]
fn temp_files_are_unique_private_and_removed_on_drop() {
    let a = TempFile::create("moxie-test-", ".html", "<p>a</p>").unwrap();
    let b = TempFile::create("moxie-test-", ".html", "<p>b</p>").unwrap();
    assert_ne!(a.path(), b.path());
    assert_eq!(std::fs::read_to_string(a.path()).unwrap(), "<p>a</p>");
    let name = a.path().file_name().unwrap().to_str().unwrap();
    assert!(name.starts_with("moxie-test-") && name.ends_with(".html"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(a.path()).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }
    let path = a.path().to_path_buf();
    drop(a);
    assert!(!path.exists());
}

#[test]
fn temp_dirs_are_unique_private_and_removed_on_drop() {
    let mut a = TempDir::create("moxie-test-").unwrap();
    let b = TempDir::create("moxie-test-").unwrap();
    assert_ne!(a.path, b.path);
    let file = a.write_file("shot.png", "png").unwrap();
    assert_eq!(file, a.path.join("shot.png"));
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "png");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = |path: &Path| std::fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&a.path), 0o700);
        assert_eq!(mode(&file), 0o600);
    }
    let dir = a.path.clone();
    drop(a);
    assert!(!file.exists() && !dir.exists());
}

#[test]
fn a_temp_dir_never_reuses_what_is_already_there() {
    let mut temp = TempDir::create("moxie-test-").unwrap();
    assert_eq!(
        create_private_dir(&temp.path).unwrap_err().kind(),
        std::io::ErrorKind::AlreadyExists
    );
    temp.write_file("shot.png", "one").unwrap();
    let again = temp.write_file("shot.png", "two").unwrap_err();
    assert_eq!(again.kind(), std::io::ErrorKind::AlreadyExists);
    assert_eq!(
        temp.write_file("../shot.png", "x").unwrap_err().kind(),
        std::io::ErrorKind::InvalidInput
    );
}

// Unix only: symlinks.
#[cfg(unix)]
#[test]
fn a_planted_symlink_is_not_followed() {
    let temp = TempDir::create("moxie-test-").unwrap();
    let target = temp.path.join("target");
    let planted = temp.path.join("planted");
    std::os::unix::fs::symlink(&target, &planted).unwrap();
    assert!(create_private_dir(&planted).is_err());
    assert!(create_private_file(&planted).is_err());
    assert!(!target.exists());
    std::fs::remove_file(&planted).unwrap();
}

fn scratch_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("moxie-atomic-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn leftovers(dir: &Path) -> Vec<String> {
    std::fs::read_dir(dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".tmp"))
        .collect()
}

#[test]
fn replaces_the_target_and_leaves_no_temp_file() {
    let dir = scratch_dir("sync");
    let path = dir.join("doc.md");
    write_sync(&path, "one").unwrap();
    write_sync(&path, "two").unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "two");
    assert!(leftovers(&dir).is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_failed_write_cleans_up_its_temp_file() {
    let dir = scratch_dir("fail");
    // Renaming a file over a non-empty directory fails on every OS.
    let target = dir.join("taken");
    std::fs::create_dir_all(target.join("inside")).unwrap();
    assert!(write_sync(&target, "x").is_err());
    assert!(leftovers(&dir).is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn the_async_writer_writes_too() {
    let dir = scratch_dir("async");
    let path = dir.join("draft.json");
    write(&path, b"{}").await.unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "{}");
    assert!(leftovers(&dir).is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

// Unix only: modes and symlinks.
#[cfg(unix)]
#[test]
fn a_replaced_file_keeps_its_mode_and_a_read_only_one_is_refused() {
    use std::os::unix::fs::PermissionsExt;
    let dir = scratch_dir("mode");
    let shared = dir.join("shared.md");
    std::fs::write(&shared, "one").unwrap();
    std::fs::set_permissions(&shared, std::fs::Permissions::from_mode(0o664)).unwrap();
    write_sync(&shared, "two").unwrap();
    assert_eq!(std::fs::read_to_string(&shared).unwrap(), "two");
    let mode = std::fs::metadata(&shared).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o664, "the mode it had, not the default");

    let locked = dir.join("locked.md");
    std::fs::write(&locked, "keep").unwrap();
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o444)).unwrap();
    let err = write_sync(&locked, "lost").unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::PermissionDenied);
    assert_eq!(std::fs::read_to_string(&locked).unwrap(), "keep");
    assert!(leftovers(&dir).is_empty());
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o644)).unwrap();
    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn a_symlink_is_written_through_not_replaced() {
    let dir = scratch_dir("link");
    let real = dir.join("real.md");
    let link = dir.join("link.md");
    std::fs::write(&real, "one").unwrap();
    std::os::unix::fs::symlink(&real, &link).unwrap();
    write_sync(&link, "two").unwrap();
    assert!(std::fs::symlink_metadata(&link)
        .unwrap()
        .file_type()
        .is_symlink());
    assert_eq!(std::fs::read_to_string(&real).unwrap(), "two");
    let _ = std::fs::remove_dir_all(&dir);
}

// Unix only: what it checks is the file mode, which Windows doesn't have.
#[cfg(unix)]
#[test]
fn secrets_are_owner_only_and_replace_atomically() {
    use std::os::unix::fs::PermissionsExt;
    let path = std::env::temp_dir().join(format!("moxie-secret-{}.json", std::process::id()));
    write_secret_sync(&path, "one").unwrap();
    write_secret_sync(&path, "two").unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "two");
    let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o600);
    let _ = std::fs::remove_file(&path);
}
