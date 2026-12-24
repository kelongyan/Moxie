use super::*;

/// FNV-1a over the block's bytes, as six base-36 digits, matching the
/// frontend's hashId (four collided in long documents).
fn hash_id(text: &str) -> String {
    let mut h: u32 = 0x811c_9dc5;
    for b in text.as_bytes() {
        h ^= *b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    let mut n = h;
    let mut out = Vec::new();
    for _ in 0..6 {
        let d = (n % 36) as u8;
        out.push(if d < 10 { b'0' + d } else { b'a' + d - 10 });
        n /= 36;
    }
    String::from_utf8(out).unwrap()
}

/// Each block's id: its hash, `-2`, `-3`… where the same text came before.
pub(super) fn block_ids<'a>(texts: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut seen: std::collections::HashMap<String, usize> = Default::default();
    texts
        .map(|text| {
            let base = hash_id(text);
            let n = seen.entry(base.clone()).or_insert(0);
            *n += 1;
            if *n == 1 {
                base
            } else {
                format!("{base}-{n}")
            }
        })
        .collect()
}

/// A fence that opens a block blank lines don't end: ``` or ~~~ code, $$
/// maths. The marker that closes it.
fn fence_opening(line: &str) -> Option<&'static str> {
    let t = line.trim_start();
    if t.starts_with("```") {
        Some("```")
    } else if t.starts_with("~~~") {
        Some("~~~")
    } else if t.starts_with("$$") {
        Some("$$")
    } else {
        None
    }
}

/// Text with no editor behind it in its paragraphs: runs of lines between
/// blank lines, a fenced code or maths block whole, as byte spans.
pub(crate) fn paragraphs(text: &str) -> Vec<(usize, usize)> {
    let mut spans: Vec<(usize, usize)> = Vec::new();
    let mut start: Option<usize> = None;
    let mut end = 0;
    let mut fence: Option<&str> = None;
    let mut offset = 0;
    for raw in text.split_inclusive('\n') {
        let line = raw.trim_end_matches(['\n', '\r']);
        let line_end = offset + line.len();
        if let Some(close) = fence {
            end = line_end;
            if line.trim_start().starts_with(close) {
                fence = None;
            }
        } else if line.trim().is_empty() {
            if let Some(s) = start.take() {
                spans.push((s, end));
            }
        } else {
            if start.is_none() {
                start = Some(offset);
            }
            end = line_end;
            if let Some(close) = fence_opening(line) {
                // A one-line `$$x$$` closes itself.
                let rest = &line.trim_start()[close.len()..];
                if !(close == "$$" && rest.trim_end().ends_with("$$")) {
                    fence = Some(close);
                }
            }
        }
        offset += raw.len();
    }
    if let Some(s) = start {
        spans.push((s, end));
    }
    spans
}
