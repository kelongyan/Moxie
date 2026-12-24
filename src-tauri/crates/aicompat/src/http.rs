//! Shared HTTP client construction for every provider request. A GUI app
//! launched from Finder doesn't inherit HTTPS_PROXY, so the proxy is an
//! app-level setting mirrored here from the frontend.

use std::collections::HashMap;
use std::sync::{OnceLock, RwLock};
use std::time::Duration;

struct CachedClients {
    proxy: Option<String>,
    runtime: Option<tokio::runtime::Id>,
    whole: Option<reqwest::Client>,
    streaming: Option<reqwest::Client>,
    long: HashMap<u64, reqwest::Client>,
}

impl Default for CachedClients {
    fn default() -> Self {
        Self {
            proxy: None,
            runtime: current_runtime(),
            whole: None,
            streaming: None,
            long: HashMap::new(),
        }
    }
}

/// The Tokio runtime making a request now. A cached pool's sockets belong to
/// the reactor that opened them, so pools are never shared across runtimes
/// (e.g. a one-off `block_on` runtime). The app's runtime is one for its life.
fn current_runtime() -> Option<tokio::runtime::Id> {
    tokio::runtime::Handle::try_current().ok().map(|h| h.id())
}

static PROXY_URL: RwLock<Option<String>> = RwLock::new(None);
static CLIENT_CACHE: OnceLock<RwLock<CachedClients>> = OnceLock::new();

fn cache() -> &'static RwLock<CachedClients> {
    CLIENT_CACHE.get_or_init(|| RwLock::new(CachedClients::default()))
}

/// Total request timeout for whole-body paths, so a hung proxy or endpoint
/// can't hold a request forever. Streamed requests use a per-read idle
/// timeout instead, since a healthy stream can outlive any total cap.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Max silence between two chunks of a streamed body before giving up -
/// generous enough for a model thinking between tokens, short enough that
/// a dead proxy doesn't hold a request forever.
const STREAM_READ_TIMEOUT: Duration = Duration::from_secs(120);
/// Max time a stream may go without a single event. Keep-alive bytes don't
/// count, so a provider keeping the connection warm after the model stopped
/// can't hold a request forever. Well past the longest thinking a reply needs.
const STREAM_EVENT_TIMEOUT: Duration = if cfg!(test) {
    Duration::from_secs(1)
} else {
    Duration::from_secs(300)
};

/// Sets (or clears, with None/empty) the proxy all provider requests route
/// through. Unparseable URLs are rejected here so a typo fails visibly.
pub fn set_proxy(url: Option<String>) -> Result<(), String> {
    let url = url.map(|u| u.trim().to_string()).filter(|u| !u.is_empty());
    if let Some(u) = &url {
        reqwest::Proxy::all(u.clone()).map_err(|e| format!("invalid proxy URL: {e}"))?;
    }
    {
        let mut proxy = PROXY_URL.write().unwrap();
        if *proxy == url {
            return Ok(());
        }
        *proxy = url.clone();
    }
    // Dropping the old clients closes their pooled idle connections. Never
    // holds PROXY_URL's lock while taking the cache's, so callers can't deadlock.
    *cache().write().unwrap() = CachedClients {
        proxy: url,
        runtime: current_runtime(),
        ..CachedClients::default()
    };
    Ok(())
}

/// The proxy set with [`set_proxy`], for requests that build their own client.
pub fn proxy_url() -> Option<String> {
    PROXY_URL.read().unwrap().clone()
}

fn builder() -> reqwest::ClientBuilder {
    with_timeouts(reqwest::Client::builder().redirect(redirects()))
}

fn streaming_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(STREAM_READ_TIMEOUT)
        .redirect(redirects())
}

/// Provider requests carry API keys in headers, including custom headers
/// reqwest does not know how to strip. Keep every redirect on the same origin
/// and scheme instead of handing those headers to another host.
fn redirects() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() > 10 {
            return attempt.error("too many redirects");
        }
        let next = attempt.url();
        if let Some(previous) = attempt.previous().last() {
            let same_origin = previous.scheme() == next.scheme()
                && previous.host_str() == next.host_str()
                && previous.port_or_known_default() == next.port_or_known_default();
            if !same_origin {
                return attempt.error("cross-origin redirect refused");
            }
        }
        attempt.follow()
    })
}

fn with_proxy_for(
    proxy_url: &Option<String>,
    build: impl Fn() -> reqwest::ClientBuilder,
) -> reqwest::Client {
    proxy_url
        .as_ref()
        .and_then(|u| reqwest::Proxy::all(u.clone()).ok())
        .and_then(|p| build().proxy(p).build().ok())
        .or_else(|| build().build().ok())
        .unwrap_or_default()
}

/// The client every whole-body provider request uses. Reuses one client per
/// proxy, whose connection pool is shared by every clone. Falls back to a
/// direct (still timed-out) client if the stored proxy fails to build.
pub(crate) fn client() -> reqwest::Client {
    let proxy_key = proxy_url();
    let runtime = current_runtime();
    {
        let guard = cache().read().unwrap();
        if guard.proxy == proxy_key && guard.runtime == runtime {
            if let Some(client) = &guard.whole {
                return client.clone();
            }
        }
    }
    let built = with_proxy_for(&proxy_key, builder);
    let mut guard = cache().write().unwrap();
    if guard.proxy != proxy_key || guard.runtime != runtime {
        *guard = CachedClients {
            proxy: proxy_key,
            runtime,
            ..CachedClients::default()
        };
    }
    guard.whole.get_or_insert(built).clone()
}

/// The client for SSE-streamed agent requests: no total timeout, only the
/// per-read idle timeout. Shares one connection pool per proxy.
pub(crate) fn streaming_client() -> reqwest::Client {
    let proxy_key = proxy_url();
    let runtime = current_runtime();
    {
        let guard = cache().read().unwrap();
        if guard.proxy == proxy_key && guard.runtime == runtime {
            if let Some(client) = &guard.streaming {
                return client.clone();
            }
        }
    }
    let built = with_proxy_for(&proxy_key, streaming_builder);
    let mut guard = cache().write().unwrap();
    if guard.proxy != proxy_key || guard.runtime != runtime {
        *guard = CachedClients {
            proxy: proxy_key,
            runtime,
            ..CachedClients::default()
        };
    }
    guard.streaming.get_or_insert(built).clone()
}

/// The configured proxy, for a client that sets up the rest itself.
pub(crate) fn proxy() -> Option<reqwest::Proxy> {
    proxy_url().and_then(|u| reqwest::Proxy::all(u).ok())
}

pub(crate) fn with_timeouts(builder: reqwest::ClientBuilder) -> reqwest::ClientBuilder {
    builder
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
}

/// A whole-body client for one slow request - an image takes a model a
/// minute or two to make, where the usual cap is for text.
pub(crate) fn long_client(timeout: Duration) -> reqwest::Client {
    let proxy_key = proxy_url();
    let runtime = current_runtime();
    let key = timeout.as_millis() as u64;
    {
        let guard = cache().read().unwrap();
        if guard.proxy == proxy_key && guard.runtime == runtime {
            if let Some(client) = guard.long.get(&key) {
                return client.clone();
            }
        }
    }
    let built = with_proxy_for(&proxy_key, || {
        reqwest::Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(timeout)
            .redirect(redirects())
    });
    let mut guard = cache().write().unwrap();
    if guard.proxy != proxy_key || guard.runtime != runtime {
        *guard = CachedClients {
            proxy: proxy_key,
            runtime,
            ..CachedClients::default()
        };
    }
    guard.long.entry(key).or_insert(built).clone()
}

/// Reassembles `data:` lines from raw SSE chunks, whose boundaries can land
/// mid-character, so bytes are buffered and only complete lines decoded.
#[derive(Default)]
struct SseLineBuffer {
    buf: Vec<u8>,
    /// Bytes before `pos` have already been consumed (avoiding `drain` memmoves
    /// per line when one network chunk carries many SSE lines); compacted once
    /// it grows past 16 KB.
    pos: usize,
    overflowed: bool,
}

/// Most one SSE line (a `data:` payload without its newline) may hold: a
/// tool call's whole new text can be large, but a runaway line must not grow
/// memory without bound.
const MAX_SSE_LINE_BYTES: usize = 4 * 1024 * 1024;

/// Most of a failed response's body kept for the error message.
const MAX_ERROR_BODY_BYTES: usize = 32 * 1024;

impl SseLineBuffer {
    /// Calls `on_data` with each complete payload; true once one of them
    /// ended the stream (see [`ends_stream`]).
    fn push(&mut self, chunk: &[u8], mut on_data: impl FnMut(&str)) -> bool {
        if self.overflowed {
            return false;
        }
        if self.pos > 0 {
            self.buf.drain(..self.pos);
            self.pos = 0;
        }
        self.buf.extend_from_slice(chunk);
        let mut cursor = 0;
        while let Some(nl_rel) = self.buf[cursor..].iter().position(|&b| b == b'\n') {
            let newline = cursor + nl_rel;
            let line_bytes = &self.buf[cursor..=newline];
            cursor = newline + 1;
            let line = String::from_utf8_lossy(line_bytes);
            let line = line.trim_end_matches(['\n', '\r']);
            if let Some(data) = line.strip_prefix("data:") {
                let data = data.strip_prefix(' ').unwrap_or(data);
                on_data(data);
                if ends_stream(data) {
                    // Drop consumed bytes up to the last line handed on.
                    self.pos = cursor;
                    return true;
                }
            }
        }
        if cursor > 0 {
            self.pos = cursor;
        }
        if self.buf.len() > MAX_SSE_LINE_BYTES {
            self.overflowed = true;
            self.buf.clear();
            self.pos = 0;
        }
        false
    }
}

/// Reads at most `limit` bytes of a response body, stopping there. For an
/// error message: enough to say what went wrong, never a whole flood.
pub(crate) async fn read_prefix(res: reqwest::Response, limit: usize) -> String {
    use futures_util::StreamExt;
    let mut bytes = Vec::new();
    let mut stream = res.bytes_stream();
    while let Some(Ok(chunk)) = stream.next().await {
        let room = limit.saturating_sub(bytes.len());
        if room == 0 {
            break;
        }
        let take = chunk.len().min(room);
        bytes.extend_from_slice(&chunk[..take]);
        if take < chunk.len() {
            break;
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

/// Reads a whole response body of at most `limit` bytes; anything larger is
/// an error instead of more memory.
pub(crate) async fn read_limited(res: reqwest::Response, limit: usize) -> Result<Vec<u8>, String> {
    use futures_util::StreamExt;
    let mut bytes = Vec::new();
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        if bytes.len() + chunk.len() > limit {
            return Err(format!(
                "the reply is larger than {} MB",
                limit / (1024 * 1024)
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

/// Whether `data` is a stream-ending payload (`[DONE]`, `message_stop`,
/// `response.completed`/`failed`/`incomplete`). A server may keep the
/// connection open past it, so the stream stops here.
fn ends_stream(data: &str) -> bool {
    if data.trim() == "[DONE]" {
        return true;
    }
    // Cheap test before a parse: only these events end a stream.
    if !data.contains("message_stop") && !data.contains("\"response.") {
        return false;
    }
    serde_json::from_str::<serde_json::Value>(data).is_ok_and(|event| {
        matches!(
            event.get("type").and_then(|t| t.as_str()),
            Some("message_stop" | "response.completed" | "response.failed" | "response.incomplete")
        )
    })
}

/// Consumes an SSE body, calling `on_data` with each complete `data:` payload.
/// Returns the error body as Err when the status isn't a success.
pub(crate) async fn read_sse(
    res: reqwest::Response,
    provider_label: &str,
    mut on_data: impl FnMut(&str),
) -> Result<(), String> {
    use futures_util::StreamExt;

    if !res.status().is_success() {
        let status = res.status();
        let text = read_prefix(res, MAX_ERROR_BODY_BYTES).await;
        return Err(format!(
            "{provider_label} request failed ({status}): {text}"
        ));
    }

    let mut stream = res.bytes_stream();
    let mut lines = SseLineBuffer::default();
    let mut last_event = std::time::Instant::now();
    loop {
        let left = STREAM_EVENT_TIMEOUT.saturating_sub(last_event.elapsed());
        let Ok(next) = tokio::time::timeout(left, stream.next()).await else {
            return Err(format!(
                "{provider_label} stopped responding: nothing came for {} minutes",
                STREAM_EVENT_TIMEOUT.as_secs() / 60
            ));
        };
        let Some(chunk) = next else {
            return Ok(());
        };
        let chunk = chunk.map_err(|e| format!("{provider_label} stream failed: {e}"))?;
        let mut events = false;
        let ended = lines.push(&chunk, |data| {
            events = true;
            on_data(data);
        });
        if lines.overflowed {
            return Err(format!(
                "{provider_label} sent a line longer than {} MB; the stream was stopped",
                MAX_SSE_LINE_BYTES / (1024 * 1024)
            ));
        }
        if events {
            last_event = std::time::Instant::now();
        }
        if ended {
            return Ok(());
        }
    }
}

#[cfg(test)]
mod tests;
