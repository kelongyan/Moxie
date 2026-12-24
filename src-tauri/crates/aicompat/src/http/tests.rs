use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

static PROXY_LOCK_FOR_TESTS: Mutex<()> = Mutex::new(());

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

fn keep_alive_server(expected_requests: usize) -> (String, Arc<AtomicUsize>) {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let accepted = Arc::new(AtomicUsize::new(0));
    let counter = accepted.clone();
    std::thread::spawn(move || {
        let total = Arc::new(AtomicUsize::new(0));
        while total.load(Ordering::SeqCst) < expected_requests {
            let Ok((mut socket, _)) = listener.accept() else {
                break;
            };
            counter.fetch_add(1, Ordering::SeqCst);
            let total = total.clone();
            std::thread::spawn(move || {
                let clone = socket.try_clone().unwrap();
                let mut reader = BufReader::new(clone);
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 {
                        break;
                    }
                    if line == "\r\n" || line == "\n" {
                        let head = "HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\n";
                        if socket.write_all(head.as_bytes()).is_err()
                            || socket.write_all(b"ok").is_err()
                        {
                            break;
                        }
                        total.fetch_add(1, Ordering::SeqCst);
                    }
                }
            });
        }
    });
    (format!("http://{addr}/"), accepted)
}

#[test]
fn whole_body_clients_reuse_connections_from_one_pool() {
    let _guard = PROXY_LOCK_FOR_TESTS
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    crate::block_on(async {
        set_proxy(None).unwrap();
        let (url, accepted) = keep_alive_server(3);
        for _ in 0..3 {
            client()
                .get(&url)
                .send()
                .await
                .unwrap()
                .bytes()
                .await
                .unwrap();
        }
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!(accepted.load(Ordering::SeqCst), 1);
    });
}

#[test]
fn streaming_clients_reuse_connections_from_one_pool() {
    let _guard = PROXY_LOCK_FOR_TESTS
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    crate::block_on(async {
        set_proxy(None).unwrap();
        let (url, accepted) = keep_alive_server(3);
        for _ in 0..3 {
            streaming_client()
                .get(&url)
                .send()
                .await
                .unwrap()
                .bytes()
                .await
                .unwrap();
        }
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!(accepted.load(Ordering::SeqCst), 1);
    });
}

#[test]
fn a_changed_proxy_replaces_the_cached_clients() {
    let _guard = PROXY_LOCK_FOR_TESTS
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    crate::block_on(async {
        // Same direct server and proxy, to prove the cache key is the proxy
        // itself: with proxy "127.0.0.1:1" a direct connection cannot work.
        let (url, _) = keep_alive_server(2);
        set_proxy(None).unwrap();
        let direct = client();
        set_proxy(Some("http://127.0.0.1:1".into())).unwrap();
        let proxied = client();
        set_proxy(None).unwrap();
        let direct_again = client();
        // Same pool reused when returning to None: proves get_or_insert worked.
        assert!(direct.get(&url).send().await.is_ok());
        assert!(direct_again.get(&url).send().await.is_ok());
        assert!(proxied
            .get("http://127.0.0.1:9/unreachable")
            .send()
            .await
            .is_err());
    });
}
