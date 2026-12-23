//! Downloading a picture a service left at a URL. The address comes from the
//! service, not the user, so: HTTPS only, no credentials, no private address
//! when connecting directly, and a size cap counted while the body arrives.

use super::sniff::MAX_IMAGE_BYTES;
use super::ImageError;
use crate::public_address::{all_public, is_local_name, is_public};
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;

/// A test fixture serves its pictures from 127.0.0.1 over plain HTTP; no
/// build outside the tests accepts that.
fn loopback_fixture(url: &reqwest::Url) -> bool {
    cfg!(test)
        && url.scheme() == "http"
        && matches!(url.host(), Some(url::Host::Ipv4(ip)) if ip.is_loopback())
}

/// Some services (DashScope's OSS links) still write `http://` for a host
/// that serves HTTPS; asked for over HTTPS instead, never fetched as given.
fn upgraded(mut url: reqwest::Url) -> reqwest::Url {
    let oss = url.host_str().is_some_and(|h| h.ends_with(".aliyuncs.com"));
    if url.scheme() == "http" && oss && url.port().is_none() {
        let _ = url.set_scheme("https");
    }
    url
}

pub(crate) fn check_url(url: &reqwest::Url) -> Result<(), String> {
    if loopback_fixture(url) {
        return Ok(());
    }
    if url.scheme() != "https" {
        return Err("it isn't an HTTPS address".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("it carries a user name or password".into());
    }
    match url.host() {
        Some(url::Host::Domain(name)) if !is_local_name(name) => Ok(()),
        Some(url::Host::Ipv4(ip)) if is_public(IpAddr::V4(ip)) => Ok(()),
        Some(url::Host::Ipv6(ip)) if is_public(IpAddr::V6(ip)) => Ok(()),
        _ => Err("it isn't a public address".into()),
    }
}

/// Resolves names as usual, but refuses a name that resolves to any non-public
/// address, so a public-looking host can't point into the user's network.
struct PublicOnly;

impl reqwest::dns::Resolve for PublicOnly {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        Box::pin(async move {
            let host = name.as_str().to_string();
            let found: Vec<SocketAddr> =
                tokio::net::lookup_host((host.as_str(), 0)).await?.collect();
            if !all_public(found.iter().map(SocketAddr::ip)) {
                return Err(format!("{host} doesn't resolve to a public address").into());
            }
            Ok(Box::new(found.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

fn client() -> reqwest::Client {
    let builder = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none());
    let builder = match crate::http::proxy() {
        Some(proxy) => builder.proxy(proxy),
        None if cfg!(test) => builder,
        None => builder.dns_resolver(Arc::new(PublicOnly)),
    };
    crate::http::with_timeouts(builder)
        .build()
        .unwrap_or_default()
}

fn redirect_target(
    current: &reqwest::Url,
    location: &str,
    through_proxy: bool,
) -> Result<reqwest::Url, String> {
    let next = upgraded(current.join(location).map_err(|e| e.to_string())?);
    check_url(&next)?;
    if through_proxy {
        let same_origin = current.scheme() == next.scheme()
            && current.host_str() == next.host_str()
            && current.port_or_known_default() == next.port_or_known_default();
        if !same_origin {
            return Err("redirected to another site through the proxy".into());
        }
    }
    Ok(next)
}

/// The picture at `url`, at most [`MAX_IMAGE_BYTES`] of it.
pub(crate) async fn download(url: &str) -> Result<Vec<u8>, ImageError> {
    use futures_util::StreamExt;

    let refused = |why: String| {
        ImageError::Failed(format!(
            "The service sent a picture address Textus won't open ({why})."
        ))
    };
    let mut url = reqwest::Url::parse(url).map_err(|e| refused(e.to_string()))?;
    url = upgraded(url);
    check_url(&url).map_err(refused)?;
    let through_proxy = crate::http::proxy().is_some();
    // Through a proxy the resolver is the proxy's: resolve and check the
    // name here first, so a public-looking name can't point into the local
    // network.
    if through_proxy {
        if let Some(url::Host::Domain(name)) = url.host() {
            let port = url.port_or_known_default().unwrap_or(443);
            let found: Vec<std::net::SocketAddr> = tokio::net::lookup_host((name, port))
                .await
                .map_err(|_| refused("it couldn't be resolved".into()))?
                .collect();
            if !all_public(found.iter().map(std::net::SocketAddr::ip)) {
                return Err(refused("it isn't a public address".into()));
            }
        }
    }
    let client = client();
    let mut redirects = 0;
    let res = loop {
        let response = client
            .get(url.clone())
            .send()
            .await
            .map_err(|e| ImageError::Failed(format!("Downloading the picture failed: {e}")))?;
        if !matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
            break response;
        }
        if redirects >= 3 {
            return Err(refused("too many redirects".into()));
        }
        let location = response
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|value| value.to_str().ok())
            .ok_or_else(|| refused("the redirect has no location".into()))?;
        url = redirect_target(&url, location, through_proxy).map_err(refused)?;
        redirects += 1;
    };
    if !res.status().is_success() {
        return Err(ImageError::Failed(format!(
            "Downloading the picture failed ({})",
            res.status()
        )));
    }
    if res
        .content_length()
        .is_some_and(|n| n > MAX_IMAGE_BYTES as u64)
    {
        return Err(too_large());
    }
    let mut body = Vec::new();
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk
            .map_err(|e| ImageError::Failed(format!("Downloading the picture failed: {e}")))?;
        if body.len() + chunk.len() > MAX_IMAGE_BYTES {
            return Err(too_large());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn too_large() -> ImageError {
    ImageError::Failed(format!(
        "The picture is larger than {} MB.",
        MAX_IMAGE_BYTES / (1024 * 1024)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_https_addresses_are_downloaded() {
        let check = |u: &str| check_url(&reqwest::Url::parse(u).unwrap());
        assert!(check("https://cdn.example.com/a.png").is_ok());
        assert!(check("http://cdn.example.com/a.png").is_err());
        assert!(check("https://user:pw@cdn.example.com/a.png").is_err());
        assert!(check("https://10.0.0.8/a.png").is_err());
        assert!(check("https://[::1]/a.png").is_err());
        assert!(check("https://[::ffff:192.168.0.1]/a.png").is_err());
        assert!(check("https://169.254.169.254/latest/meta-data/").is_err());
        assert!(check("https://localhost/a.png").is_err());
        assert!(check("https://printer.local/a.png").is_err());
        assert!(check("ftp://cdn.example.com/a.png").is_err());
        assert!(check("file:///etc/passwd").is_err());
    }

    /// DNS rebinding: a name is checked by what it resolves to, and the
    /// connection uses those same addresses.
    #[test]
    fn a_name_resolving_to_a_private_address_is_refused() {
        use reqwest::dns::Resolve;
        let name: reqwest::dns::Name = "localhost".parse().unwrap();
        let resolved = crate::block_on(PublicOnly.resolve(name));
        assert!(resolved.is_err());
    }

    #[test]
    fn an_oss_link_written_as_http_is_fetched_over_https() {
        let url = reqwest::Url::parse("http://x.oss-cn-beijing.aliyuncs.com/a.png?e=1").unwrap();
        assert_eq!(
            upgraded(url).as_str(),
            "https://x.oss-cn-beijing.aliyuncs.com/a.png?e=1"
        );
        let other = reqwest::Url::parse("http://cdn.example.com/a.png").unwrap();
        assert_eq!(upgraded(other).scheme(), "http");
    }

    #[test]
    fn a_proxy_download_refuses_a_cross_origin_redirect() {
        let current = reqwest::Url::parse("https://cdn.example.com/a.png").unwrap();
        let error = redirect_target(&current, "https://other.example.com/b.png", true).unwrap_err();
        assert!(error.contains("another site"));
        assert!(redirect_target(&current, "https://cdn.example.com/b.png", true).is_ok());
        assert!(redirect_target(&current, "http://cdn.example.com/b.png", true).is_err());
    }

    #[test]
    fn a_redirect_is_followed_after_checking_the_new_address() {
        use std::io::{Read, Write};
        let target = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let target_addr = target.local_addr().unwrap();
        let target_server = std::thread::spawn(move || {
            let (mut socket, _) = target.accept().unwrap();
            let mut request = [0u8; 2048];
            let _ = socket.read(&mut request);
            let _ = socket
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 3\r\nConnection: close\r\n\r\npng");
        });
        let redirect = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let redirect_addr = redirect.local_addr().unwrap();
        let redirect_server = std::thread::spawn(move || {
            let (mut socket, _) = redirect.accept().unwrap();
            let mut request = [0u8; 2048];
            let _ = socket.read(&mut request);
            let _ = socket.write_all(
                format!(
                    "HTTP/1.1 302 Found\r\nLocation: http://{target_addr}/a.png\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                )
                .as_bytes(),
            );
        });

        let bytes = crate::block_on(download(&format!("http://{redirect_addr}/a.png"))).unwrap();
        assert_eq!(bytes, b"png");
        redirect_server.join().unwrap();
        target_server.join().unwrap();
    }
}
