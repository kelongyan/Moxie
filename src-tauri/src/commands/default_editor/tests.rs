use super::*;
use std::path::{Path, PathBuf};

#[test]
fn windows_lists_textus_under_open_with_without_taking_the_default() {
    let exe = r"C:\Users\me\AppData\Local\Moxie\Moxie.exe";
    let values = registry::values(exe);
    let find = |key: &str, name: &str| {
        values
            .iter()
            .find(|v| v.key == key && v.name == name)
            .map(|v| &v.data)
    };
    for ext in [".md", ".markdown"] {
        assert_eq!(
            find(
                &format!(r"Software\Classes\{ext}\OpenWithProgids"),
                "Moxie.Markdown"
            ),
            Some(&registry::Data::Empty)
        );
        assert_eq!(
            find(
                r"Software\Classes\Applications\Moxie.exe\SupportedTypes",
                ext
            ),
            Some(&registry::Data::Text(String::new()))
        );
        assert_eq!(
            find(r"Software\Moxie\Capabilities\FileAssociations", ext),
            Some(&registry::Data::Text("Moxie.Markdown".into()))
        );
        // The extension's default value is not ours to set.
        assert!(find(&format!(r"Software\Classes\{ext}"), "").is_none());
    }
    // The path is quoted: an install folder may have a space in it.
    let open = registry::Data::Text(format!("\"{exe}\" \"%1\""));
    assert_eq!(
        find(r"Software\Classes\Moxie.Markdown\shell\open\command", ""),
        Some(&open)
    );
    assert_eq!(
        find(r"Software\Classes\Moxie.Markdown\DefaultIcon", ""),
        Some(&registry::Data::Text(format!("\"{exe}\",0")))
    );
    assert_eq!(
        find(
            r"Software\Classes\Applications\Moxie.exe\shell\open\command",
            ""
        ),
        Some(&open)
    );
    assert_eq!(
        find(r"Software\RegisteredApplications", "Moxie"),
        Some(&registry::Data::Text(r"Software\Moxie\Capabilities".into()))
    );
    // Everything stays under HKEY_CURRENT_USER's Software.
    assert!(values.iter().all(|v| v.key.starts_with(r"Software\")));
}

#[test]
fn windows_uses_the_markdown_file_icon_installed_beside_the_app() {
    let dir = tempfile::tempdir().unwrap();
    let exe = dir.path().join("Moxie.exe");
    let icon = dir.path().join("markdown.ico");
    std::fs::write(&icon, b"icon").unwrap();
    let values = registry::values(exe.to_str().unwrap());
    let found = values
        .iter()
        .find(|v| v.key == r"Software\Classes\Moxie.Markdown\DefaultIcon")
        .map(|v| &v.data);
    assert_eq!(
        found,
        Some(&registry::Data::Text(format!(
            "\"{}\",0",
            icon.to_str().unwrap()
        )))
    );
}

#[test]
fn windows_opens_default_apps_at_the_registered_name() {
    assert_eq!(
        registry::settings_uri(),
        "ms-settings:defaultapps?registeredAppUser=Moxie"
    );
}

#[test]
fn macos_claims_each_resolved_type_once_and_markdown_last() {
    assert_eq!(
        content_types([
            "net.daringfireball.markdown".to_string(),
            "dyn.ah62d4rv4ge81e5pe".to_string()
        ]),
        ["net.daringfireball.markdown", "dyn.ah62d4rv4ge81e5pe"]
    );
    assert_eq!(content_types([]), ["net.daringfireball.markdown"]);
}

#[test]
fn linux_finds_the_packaged_desktop_entry_in_search_order() {
    let dirs = [
        PathBuf::from("/home/me/.local/share/applications"),
        PathBuf::from("/usr/share/applications"),
    ];
    let installed =
        |paths: &'static [&'static str]| move |p: &Path| paths.iter().any(|q| p == Path::new(q));
    assert_eq!(
        installed_desktop_id(&dirs, installed(&["/usr/share/applications/Moxie.desktop"])),
        Some("Moxie.desktop")
    );
    assert_eq!(
        installed_desktop_id(
            &dirs,
            installed(&["/usr/share/applications/textus.desktop"])
        ),
        Some("textus.desktop")
    );
    // An AppImage installs nothing.
    assert_eq!(installed_desktop_id(&dirs, installed(&[])), None);
}

#[test]
fn linux_sets_both_markdown_mime_types() {
    assert_eq!(
        xdg_mime_default_args("Moxie.desktop"),
        [
            "default",
            "Moxie.desktop",
            "text/markdown",
            "text/x-markdown"
        ]
    );
}
