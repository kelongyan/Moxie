//! Pages the app opens in the system browser. Each URL is fixed here, so the
//! frontend can't send the browser elsewhere; document links are held to web and mail.

/// Settings › About links, by name so the frontend can only pick one.
fn about_url(page: &str) -> Option<&'static str> {
    match page {
        "github" => Some("https://github.com/kelongyan/Moxie"),
        "gitee" => Some("https://gitee.com/yankelong/Moxie"),
        _ => None,
    }
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn open_about_link(app: tauri::AppHandle, page: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let url = about_url(&page).ok_or_else(|| format!("no page {page}"))?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// `url` if it is a web or mail link. Anything else (file:, javascript:, an
/// app's custom scheme) is refused rather than handed to the OS.
fn web_link(url: &str) -> Option<String> {
    let url = tauri::Url::parse(url).ok()?;
    matches!(url.scheme(), "http" | "https" | "mailto").then(|| url.to_string())
}

/// A link Ctrl/Cmd+clicked in a document.
#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub async fn open_web_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let url = web_link(&url).ok_or_else(|| "not a web link".to_string())?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn about_opens_only_its_own_pages() {
        assert!(super::about_url("github").is_some());
        assert!(super::about_url("gitee").is_some());
        assert!(super::about_url("discord").is_none());
        assert!(super::about_url("qq").is_none());
        assert!(super::about_url("https://example.com").is_none());
    }

    #[test]
    fn a_document_link_opens_only_on_the_web_or_in_mail() {
        assert_eq!(
            super::web_link("https://example.com/a b").as_deref(),
            Some("https://example.com/a%20b")
        );
        assert!(super::web_link("HTTP://example.com").is_some());
        assert!(super::web_link("mailto:me@example.com").is_some());
        for refused in [
            "file:///C:/Windows/System32/calc.exe",
            "javascript:alert(1)",
            "ms-settings:privacy",
            "smb://server/share",
            "./notes/ch1.md",
            "",
        ] {
            assert!(super::web_link(refused).is_none(), "{refused}");
        }
    }
}
