use super::*;

#[test]
fn strips_comments_leaving_instructions() {
    let text = "<!-- how-to guide -->\nReply in Chinese.\n<!-- note to self -->";
    assert_eq!(strip_html_comments(text).trim(), "Reply in Chinese.");
}

#[test]
fn workspace_stamp_changes_when_a_moxie_file_is_written() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("proj");
    let moxie = project_dir(&root);
    std::fs::create_dir_all(&moxie).unwrap();
    std::fs::write(moxie.join("style.md"), "style one").unwrap();
    let first = workspace_stamp(None, Some(&root));
    invalidate_workspace_cache();
    std::fs::write(moxie.join("style.md"), "style two, longer").unwrap();
    let second = workspace_stamp(None, Some(&root));
    assert_ne!(first, second);
}

#[test]
fn a_linked_moxie_folder_cannot_escape_the_project() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("project");
    let outside = dir.path().join("outside");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("agent.md"), "outside instructions").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&outside, root.join(WORKSPACE_DIR_NAME)).unwrap();
    #[cfg(windows)]
    if std::os::windows::fs::symlink_dir(&outside, root.join(WORKSPACE_DIR_NAME)).is_err() {
        return;
    }

    assert!(project_path(&root, "agent.md").is_err());
    assert!(project_file(&root, "agent.md").is_none());
}

#[test]
fn unterminated_comment_swallows_rest() {
    assert_eq!(strip_html_comments("keep <!-- open forever"), "keep ");
}

#[test]
fn a_lone_document_has_no_project_folder_but_moxie_files_find_theirs() {
    assert_eq!(resolve_root(Some("/tmp/novel/chapter-1.md"), None), None);
    assert_eq!(resolve_root(None, None), None);
    assert_eq!(
        resolve_root(Some("/tmp/novel/.moxie/library/Lin.md"), None),
        Some(PathBuf::from("/tmp/novel"))
    );
    assert_eq!(
        resolve_root(Some("/tmp/novel/.moxie/style.md"), None),
        Some(PathBuf::from("/tmp/novel"))
    );
}

#[test]
fn an_explicit_root_wins_over_the_documents_folder() {
    let existing = std::env::temp_dir();
    assert_eq!(
        resolve_root(
            Some("/tmp/novel/chapter-1.md"),
            Some(&existing.to_string_lossy())
        ),
        Some(existing)
    );
}

#[test]
fn a_stale_root_falls_back_to_the_enclosing_project() {
    assert_eq!(
        resolve_root(
            Some("/tmp/novel/.moxie/style.md"),
            Some("/definitely/not/a/real/folder")
        ),
        Some(PathBuf::from("/tmp/novel"))
    );
    assert_eq!(
        resolve_root(Some("/tmp/novel/chapter-1.md"), Some("   ")),
        None
    );
}

fn scratch(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "moxie-workspace-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn write(path: &Path, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

#[test]
fn the_project_is_the_nearest_folder_above_with_a_moxie_folder() {
    let root = scratch("walk-up");
    let novel = root.join("novel");
    write(&novel.join(".moxie/agent.md"), "Novel rules.");
    write(&novel.join("part-1/scenes/one.md"), "# One");
    let doc = novel.join("part-1/scenes/one.md");
    assert_eq!(resolve_root(doc.to_str(), None), Some(novel.clone()));
    let ws = load_layers(None, doc.to_str(), None);
    assert_eq!(ws.root_source, RootSource::EnclosingProject);
    assert_eq!(ws.project_instructions.as_deref(), Some("Novel rules."));
    // A nearer .moxie/ wins.
    write(&novel.join("part-1/.moxie/agent.md"), "Part rules.");
    assert_eq!(resolve_root(doc.to_str(), None), Some(novel.join("part-1")));
    // With none anywhere above, no project folder: a lone document's own
    // folder (Downloads, Desktop) isn't opened to the agent.
    let loose = root.join("loose/notes.md");
    write(&loose, "x");
    assert_eq!(resolve_root(loose.to_str(), None), None);
    let ws = load_layers(None, loose.to_str(), None);
    assert_eq!((ws.root, ws.root_source), (None, RootSource::None));
    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn the_walk_up_never_takes_a_folder_too_broad() {
    let root = scratch("walk-stop");
    write(&root.join("a/b/c.md"), "x");
    assert_eq!(enclosing_project(&root.join("a/b")), None);
    assert_eq!(enclosing_project(Path::new("/")), None);
    if let Some(home) = std::env::var_os("HOME") {
        assert_eq!(enclosing_project(Path::new(&home)), None);
    }
    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn oversized_instructions_and_library_entries_are_capped_with_a_note() {
    let root = scratch("limits");
    let global = root.join("global");
    let project = root.join("project");
    write(
        &global.join("agent.md"),
        &"g".repeat(MAX_INSTRUCTIONS_CHARS + 500),
    );
    write(
        &project.join(".moxie/agent.md"),
        &"p".repeat(MAX_INSTRUCTIONS_CHARS + 500),
    );
    write(
        &project.join(".moxie/library/big.md"),
        &"l".repeat(crate::ai::project::MAX_LIBRARY_ENTRY_CHARS + 500),
    );
    let doc = project.join("chapter.md");
    write(&doc, "Text.");

    let ws = load_layers(Some(&global), doc.to_str(), None);
    assert!(ws.instructions[0].contains("truncated at 12000"));
    assert!(ws.instructions[0].chars().count() < MAX_INSTRUCTIONS_CHARS + 100);
    assert!(ws
        .project_instructions
        .as_deref()
        .is_some_and(|text| text.contains("truncated at 12000")));
    assert!(ws.library[0].body.contains("truncated at 7000"));
    assert!(ws.library[0].body.chars().count() < crate::ai::project::MAX_LIBRARY_ENTRY_CHARS + 100);
    std::fs::remove_dir_all(&root).ok();
}
