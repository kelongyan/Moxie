//! Shared HTTP client construction for every provider request. A GUI app
//! launched from Finder doesn't inherit HTTPS_PROXY, so the proxy is an
//! app-level setting mirrored here from the frontend.

use std::sync::RwLock;
use std::time::Duration;

static PROXY_URL: RwLock<Option<String>> = RwLock::new(None);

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
    *PROXY_URL.write().unwrap() = url;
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

fn with_proxy(build: impl Fn() -> reqwest::ClientBuilder) -> reqwest::Client {
    proxy()
        .and_then(|p| build().proxy(p).build().ok())
        .or_else(|| build().build().ok())
        .unwrap_or_default()
}

/// The client every whole-body provider request uses. Falls back to a direct
/// (still timed-out) client if the stored proxy fails to build.
pub(crate) fn client() -> reqwest::Client {
    with_proxy(builder)
}

/// The client for SSE-streamed agent requests: no total timeout, only the
/// per-read idle timeout.
pub(crate) fn streaming_client() -> reqwest::Client {
    with_proxy(streaming_builder)
}

/// The configured proxy, for a client that sets up the rest itself.
pub(crate) fn proxy() -> Option<reqwest::Proxy> {
    PROXY_URL
        .read()
        .unwrap()
        .clone()
        .and_then(|u| reqwest::Proxy::all(u).ok())
}

pub(crate) fn with_timeouts(builder: reqwest::ClientBuilder) -> reqwest::ClientBuilder {
    builder
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
}

/// A whole-body client for one slow request - an image takes a model a
/// minute or two to make, where the usual cap is for text.
pub(crate) fn long_client(timeout: Duration) -> reqwest::Client {
    let builder = || {
        reqwest::Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(timeout)
            .redirect(redirects())
    };
    with_proxy(builder)
}

/// Reassembles `data:` lines from raw SSE chunks, whose boundaries can land
/// mid-character, so bytes are buffered and only complete lines decoded.
#[derive(Default)]
struct SseLineBuffer {
    buf: Vec<u8>,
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
        self.buf.extend_from_slice(chunk);
        while let Some(newline) = self.buf.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = self.buf.drain(..=newline).collect();
            let line = String::from_utf8_lossy(&line);
            let line = line.trim_end_matches(['\n', '\r']);
            if let Some(data) = line.strip_prefix("data:") {
                let data = data.strip_prefix(' ').unwrap_or(data);
                on_data(data);
                if ends_stream(data) {
                    return true;
                }
            }
        }
        if self.buf.len() > MAX_SSE_LINE_BYTES {
            self.overflowed = true;
            self.buf.clear();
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
mod tests {
    use super::*;

    fn collect(buffer: &mut SseLineBuffer, chunk: &[u8]) -> Vec<String> {
        let mut out = Vec::new();
        buffer.push(chunk, |data| out.push(data.to_string()));
        out
    }

    #[test]
    fn the_events_that_end_a_stream_are_known() {
        assert!(ends_stream("[DONE]"));
        assert!(ends_stream(r#"{"type":"message_stop"}"#));
        assert!(ends_stream(
            r#"{"type":"response.completed","response":{}}"#
        ));
        assert!(ends_stream(r#"{"type":"response.incomplete"}"#));
        assert!(!ends_stream(
            r#"{"type":"response.output_text.delta","delta":"message_stop"}"#
        ));
        assert!(!ends_stream(r#"{"type":"content_block_delta"}"#));
    }

    #[test]
    fn an_sse_line_longer_than_the_limit_is_flagged_not_buffered() {
        let mut buffer = SseLineBuffer::default();
        let mut seen = Vec::new();
        buffer.push(&vec![b'x'; MAX_SSE_LINE_BYTES + 1], |data| {
            seen.push(data.to_string());
        });
        assert!(buffer.overflowed);
        assert!(buffer.buf.is_empty());
        assert!(seen.is_empty());
        // Later chunks are ignored once a line has overflowed.
        buffer.push(b"data: hi\n\n", |data| seen.push(data.to_string()));
        assert!(seen.is_empty());
    }

    /// A server that writes `body` and then keeps the connection open,
    /// sending only keep-alive comments: what a stream that has ended, or
    /// a model that has stopped, looks like from here.
    fn lingering_server(body: &'static str) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = [0u8; 4096];
            let _ = socket.read(&mut request);
            let head = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\n\r\n";
            let _ = socket.write_all(format!("{head}{body}").as_bytes());
            for _ in 0..50 {
                std::thread::sleep(Duration::from_millis(100));
                if socket.write_all(b": keep-alive\n\n").is_err() {
                    break;
                }
            }
        });
        format!("http://{addr}/")
    }

    #[test]
    fn a_stream_ends_at_its_last_event_though_the_connection_stays_open() {
        let url = lingering_server(
            "data: {\"type\":\"response.output_text.delta\",\"delta\":\"Hi\"}\n\ndata: {\"type\":\"response.completed\",\"response\":{}}\n\n",
        );
        let started = std::time::Instant::now();
        let mut seen = Vec::new();
        let result = crate::block_on(async {
            let res = reqwest::get(&url).await.unwrap();
            read_sse(res, "Test", |data| seen.push(data.to_string())).await
        });
        assert!(result.is_ok(), "{result:?}");
        assert_eq!(seen.len(), 2);
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "{:?}",
            started.elapsed()
        );
    }

    #[test]
    fn a_stream_that_sends_only_keep_alives_gives_up() {
        let url = lingering_server("data: {\"type\":\"response.created\"}\n\n");
        let result = crate::block_on(async {
            let res = reqwest::get(&url).await.unwrap();
            read_sse(res, "Test", |_| {}).await
        });
        assert!(result.unwrap_err().contains("stopped responding"));
    }

    #[test]
    fn emits_each_data_line_and_ignores_other_fields() {
        let mut buffer = SseLineBuffer::default();
        let got = collect(
            &mut buffer,
            b"event: message\ndata: {\"a\":1}\n\ndata:{\"b\":2}\n",
        );
        assert_eq!(got, vec!["{\"a\":1}", "{\"b\":2}"]);
    }

    #[test]
    fn reassembles_lines_split_across_chunks() {
        let mut buffer = SseLineBuffer::default();
        assert!(collect(&mut buffer, b"data: {\"te").is_empty());
        assert_eq!(
            collect(&mut buffer, b"xt\":\"hi\"}\n"),
            vec!["{\"text\":\"hi\"}"]
        );
    }

    #[test]
    fn handles_chunk_boundary_inside_multibyte_char() {
        let payload = "data: {\"text\":\"中文\"}\n".as_bytes();
        // Split inside 中's three-byte encoding.
        let split = payload.iter().position(|&b| b > 0x7f).unwrap() + 1;
        let mut buffer = SseLineBuffer::default();
        assert!(collect(&mut buffer, &payload[..split]).is_empty());
        assert_eq!(
            collect(&mut buffer, &payload[split..]),
            vec!["{\"text\":\"中文\"}"]
        );
    }

    #[test]
    fn strips_crlf_line_endings() {
        let mut buffer = SseLineBuffer::default();
        assert_eq!(collect(&mut buffer, b"data: [DONE]\r\n"), vec!["[DONE]"]);
    }

    #[test]
    fn provider_redirects_stay_on_the_same_origin_and_scheme() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = [0u8; 2048];
            let _ = socket.read(&mut request);
            let _ = socket.write_all(
                b"HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/\r\nContent-Length: 0\r\n\r\n",
            );
        });
        let client = reqwest::Client::builder()
            .redirect(redirects())
            .build()
            .unwrap();

        let result = crate::block_on(async { client.get(format!("http://{addr}/")).send().await });
        let error = result.unwrap_err();
        let mut message = error.to_string();
        let mut source = std::error::Error::source(&error);
        while let Some(cause) = source {
            message.push_str(&cause.to_string());
            source = cause.source();
        }
        assert!(
            message.contains("cross-origin redirect refused"),
            "{message}"
        );
        server.join().unwrap();
    }
}
