//! The text encodings a document on disk may hold, decoded and encoded again.
//!
//! Beyond UTF-8, Windows Notepad and older editors write Chinese as GBK or
//! GB18030 and can hand over UTF-16 with a BOM. Every document read goes
//! through `decode`: a BOM's encoding, else UTF-8, else GB18030, else
//! Windows' GBK (the euro sign as the single byte 0x80, which GB18030
//! would write back differently) — each only when the text writes back as
//! the same bytes, so a save never alters what was never edited. Never
//! lossy: what can't be read whole is refused, as a binary file was before.
//! A BOM travels in the text as U+FEFF; the write side puts it back as bytes.

use encoding_rs::{Encoding, GB18030, GBK};

/// The encodings `decode` can name, and `encode` puts back.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(specta::Type))]
pub enum TextEncoding {
    /// UTF-8 without a BOM, the default for saves.
    Utf8,
    /// UTF-16 little-endian with its BOM, kept through a save.
    Utf16Le,
    /// UTF-16 big-endian with its BOM, kept through a save.
    Utf16Be,
    /// Read from a GBK or GB18030 file; written as GB18030, a superset of
    /// GBK in which every character fits.
    Gb18030,
    /// Windows' Chinese "ANSI" (code page 936): GBK with the euro sign as
    /// the single byte 0x80, which GB18030 would write otherwise. Written
    /// as GBK; a character it lacks is refused, never replaced.
    Gbk,
}

/// A file's text and the encoding it was read from.
#[derive(Debug)]
pub struct Decoded {
    pub text: String,
    pub encoding: TextEncoding,
}

/// The starts of a PDF or a zip (docx, xlsx, epub are zips), taken for a
/// legacy encoding otherwise.
const BINARY_STARTS: [&[u8]; 2] = [b"%PDF-", b"PK\x03\x04"];

/// `bytes` as text and its encoding; `None` when it can't be read as text
/// whole (a binary file, or text in an encoding we don't take).
pub fn decode(bytes: &[u8]) -> Option<Decoded> {
    let with_bom = |encoding: &'static Encoding, kind| {
        let (text, malformed) = encoding.decode_without_bom_handling(&bytes[2..]);
        (!malformed).then(|| Decoded {
            text: format!("\u{FEFF}{text}"),
            encoding: kind,
        })
    };
    match bytes {
        [0xFF, 0xFE, ..] => return with_bom(encoding_rs::UTF_16LE, TextEncoding::Utf16Le),
        [0xFE, 0xFF, ..] => return with_bom(encoding_rs::UTF_16BE, TextEncoding::Utf16Be),
        _ => {}
    }
    // A UTF-8 BOM is valid UTF-8: it stays in the text as U+FEFF.
    if let Ok(text) = std::str::from_utf8(bytes) {
        return Some(Decoded {
            text: text.to_string(),
            encoding: TextEncoding::Utf8,
        });
    }
    if bytes.contains(&0) || BINARY_STARTS.iter().any(|s| bytes.starts_with(s)) {
        return None;
    }
    // Only where the text writes back as the same bytes, else a save would
    // alter what was never edited. GB18030 first, so a plain GBK file (the
    // same bytes in both) stays one every character fits in; Windows' GBK
    // for a euro sign as 0x80. A3 A0 is neither's.
    [(GB18030, TextEncoding::Gb18030), (GBK, TextEncoding::Gbk)]
        .into_iter()
        .find_map(|(decoder, kind)| {
            decoder
                .decode_without_bom_handling_and_without_replacement(bytes)
                .filter(|text| encode(text, kind).is_ok_and(|again| again == bytes))
                .map(|text| Decoded {
                    text: text.into_owned(),
                    encoding: kind,
                })
        })
}

/// Reads a file whole, decoded by [`decode`]. The error names the path, as
/// `read_to_string` did. Callers that already hold the bytes use [`decode`]
/// directly; this covers the sync one-file callers.
#[cfg(test)]
pub fn read(path: &std::path::Path) -> std::io::Result<Decoded> {
    let bytes = std::fs::read(path)?;
    decode(&bytes).ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("{} is not a readable text file", path.display()),
        )
    })
}

/// `text` in `encoding`'s bytes. A leading U+FEFF becomes that encoding's
/// BOM; UTF-16 always has one, the only way it is read. Only GBK can't hold
/// every character: such text is refused, never written with stand-ins, nor
/// in another encoding unasked.
pub fn encode(text: &str, encoding: TextEncoding) -> std::io::Result<Vec<u8>> {
    let bom = if text.starts_with('\u{FEFF}') {
        ""
    } else {
        "\u{FEFF}"
    };
    let utf16 = || bom.encode_utf16().chain(text.encode_utf16());
    Ok(match encoding {
        TextEncoding::Utf8 => text.as_bytes().to_vec(),
        TextEncoding::Utf16Le => utf16().flat_map(u16::to_le_bytes).collect(),
        TextEncoding::Utf16Be => utf16().flat_map(u16::to_be_bytes).collect(),
        // GB18030 maps every Unicode scalar: never a replacement.
        TextEncoding::Gb18030 => GB18030.encode(text).0.into_owned(),
        TextEncoding::Gbk => match GBK.encode(text) {
            (bytes, _, false) => bytes.into_owned(),
            _ => {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "not in the file's encoding (GBK)",
                ))
            }
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_round_trips_without_a_bom() {
        let decoded = decode("中文 & English".as_bytes()).unwrap();
        assert_eq!(decoded.text, "中文 & English");
        assert_eq!(decoded.encoding, TextEncoding::Utf8);
        assert_eq!(
            encode(&decoded.text, decoded.encoding).unwrap(),
            "中文 & English".as_bytes()
        );
    }

    #[test]
    fn a_utf8_bom_travels_as_u_feff() {
        let raw = [0xEF_u8, 0xBB, 0xBF]
            .into_iter()
            .chain("# 好\n".bytes())
            .collect::<Vec<u8>>();
        let decoded = decode(&raw).unwrap();
        assert_eq!(decoded.encoding, TextEncoding::Utf8);
        assert_eq!(decoded.text, "\u{FEFF}# 好\n");
        assert_eq!(encode(&decoded.text, TextEncoding::Utf8).unwrap(), raw);
    }

    #[test]
    fn utf16_le_and_be_round_trip_in_their_own_order() {
        for (first, second, encoding) in [
            (0xFF_u8, 0xFE_u8, TextEncoding::Utf16Le),
            (0xFE_u8, 0xFF_u8, TextEncoding::Utf16Be),
        ] {
            let bytes = encode("# 笔记\n标题\n", encoding).unwrap();
            assert_eq!(&bytes[..2], &[first, second]);
            let decoded = decode(&bytes).unwrap();
            assert_eq!(decoded.encoding, encoding);
            // A UTF-16 BOM travels in the text as U+FEFF, and the write
            // puts it back as the byte pair.
            assert_eq!(decoded.text, "\u{FEFF}# 笔记\n标题\n");
            assert_eq!(encode(&decoded.text, encoding).unwrap(), bytes);
        }
    }

    #[test]
    fn gbk_text_decodes_and_writes_back_as_gb18030() {
        // "中文笔记" in GBK, what Notepad's ANSI writes on a Chinese system.
        let gbk: [u8; 8] = [0xD6, 0xD0, 0xCE, 0xC4, 0xB1, 0xCA, 0xBC, 0xC7];
        let decoded = decode(&gbk).unwrap();
        assert_eq!(decoded.text, "中文笔记");
        assert_eq!(decoded.encoding, TextEncoding::Gb18030);
        assert_eq!(
            encode(&decoded.text, TextEncoding::Gb18030).unwrap(),
            gbk.to_vec()
        );
    }

    #[test]
    fn a_euro_sign_as_0x80_reads_as_windows_gbk_and_writes_back_gbk() {
        // #969: Windows' Chinese ANSI writes € as the single byte 0x80,
        // which GB18030 reads but writes back as A2 E3.
        let bytes: [u8; 3] = [0x80, 0xD6, 0xD0];
        let decoded = decode(&bytes).unwrap();
        assert_eq!(decoded.encoding, TextEncoding::Gbk);
        assert_eq!(
            encode(&decoded.text, TextEncoding::Gbk).unwrap(),
            bytes.to_vec()
        );
    }

    #[test]
    fn a_pdf_or_zip_start_is_refused_even_when_gb18030_would_pass() {
        assert!(decode(b"%PDF-1.7 \xd6\xd0").is_none());
        let zip = [0x50_u8, 0x4B, 0x03, 0x04, 0xD6, 0xD0];
        assert!(decode(&zip).is_none());
    }

    #[test]
    fn a_nul_byte_keeps_a_utf8_file_open_but_refuses_the_legacy_path() {
        // NUL is valid UTF-8, as it always was under read_to_string: the
        // file opens. The check guards the legacy encodings, where a NUL
        // means binary (UTF-16 aside, which has its BOM).
        assert_eq!(
            decode(&[0x61, 0x00, 0x62]).map(|d| (d.text, d.encoding)),
            Some(("a\u{0}b".to_string(), TextEncoding::Utf8))
        );
        // Even a GB18030 decodable sequence with a NUL in it.
        assert!(decode(&[0xD6, 0x00, 0xD0]).is_none());
    }

    #[test]
    fn invalid_utf8_that_neither_legacy_encoding_round_trips_is_refused() {
        // A3 A0 is in neither GB18030's nor GBK's round trip (upstream's
        // own note); a save would alter it, so it is not text of ours.
        assert!(decode(&[0xD6, 0xD0, 0xA3, 0xA0]).is_none());
    }

    #[test]
    fn gbk_write_refuses_text_it_cannot_hold() {
        // An emoji is nowhere in GBK.
        assert!(encode("🌊", TextEncoding::Gbk).is_err());
        // GB18030 maps every Unicode scalar.
        assert!(encode("🌊", TextEncoding::Gb18030).is_ok());
    }

    #[test]
    fn read_names_the_file_it_refused() {
        let dir = std::env::temp_dir().join(format!("moxie-enc-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("binary.md");
        // PDF magic plus bytes neither legacy encoding round-trips.
        std::fs::write(
            &file,
            [0x25, 0x50, 0x44, 0x46, 0x2D, 0xC3, 0xA9, 0x80, 0x81],
        )
        .unwrap();
        let err = read(&file).unwrap_err();
        assert!(err.to_string().contains("binary.md"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
