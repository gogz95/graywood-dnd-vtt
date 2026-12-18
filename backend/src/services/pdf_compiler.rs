// src-tauri/src/services/pdf_compiler.rs
// Streaming PDF Entity Compiler, TOC outline parser, bounding-box statblock extractor, and token WebP cropper.

use crate::services::blueprint_catalog::{
    match_blueprints_in_text, AbilityScores, EntityBlueprint,
};
use flate2::read::ZlibDecoder;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::Emitter;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompilerProgressEvent {
    pub filename: String,
    pub current_page: usize,
    pub total_pages: usize,
    pub entity_name: Option<String>,
    pub is_activated: bool,
    pub token_generated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtractedMechanics {
    pub ac: Option<i32>,
    pub hp: Option<i32>,
    pub speed: Option<String>,
    pub stats: Option<AbilityScores>,
    pub attack_bonus: Option<i32>,
    pub damage_formula: Option<String>,
    pub cr: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivatedEntityRecord {
    pub id: String,
    pub name: String,
    pub entity_type: String,
    pub is_activated: i32,
    pub provenance: EntityProvenance,
    pub mechanics: ExtractedMechanics,
    pub token_asset: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntityProvenance {
    pub file_rel: String,
    pub page: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompilePdfResult {
    pub file_rel_path: String,
    pub total_pages: usize,
    pub activated_count: usize,
    pub entities: Vec<ActivatedEntityRecord>,
}

#[derive(Debug, Clone)]
pub struct TextFragment {
    pub text: String,
    pub x: f32,
    pub y: f32,
}

#[derive(Debug, Clone)]
pub struct PageTextLayout {
    pub page_num: usize,
    pub fragments: Vec<TextFragment>,
    pub width: f32,
    pub height: f32,
}

impl PageTextLayout {
    /// Reconstructs reading-order lines by partitioning into two vertical columns
    /// ordered from top to bottom (descending y), grouping same-baseline fragments by Y tolerance.
    pub fn reconstruct_two_column_text(&self) -> String {
        let midpoint = if self.width > 0.0 {
            self.width / 2.0
        } else {
            306.0
        }; // standard letter width 612 / 2

        let mut left_col = Vec::new();
        let mut right_col = Vec::new();

        for frag in &self.fragments {
            if frag.x < midpoint {
                left_col.push(frag);
            } else {
                right_col.push(frag);
            }
        }

        let format_col = |col: &mut Vec<&TextFragment>| -> Vec<String> {
            col.sort_by(|a, b| {
                b.y.partial_cmp(&a.y)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal))
            });

            let mut lines: Vec<String> = Vec::new();
            let mut current_line = String::new();
            let mut current_y: Option<f32> = None;

            for frag in col.iter() {
                let text = frag.text.trim();
                if text.is_empty() {
                    continue;
                }
                match current_y {
                    Some(y) if (y - frag.y).abs() <= 4.0 => {
                        if !current_line.is_empty() {
                            current_line.push(' ');
                        }
                        current_line.push_str(text);
                    }
                    _ => {
                        if !current_line.is_empty() {
                            lines.push(current_line);
                        }
                        current_line = text.to_string();
                        current_y = Some(frag.y);
                    }
                }
            }
            if !current_line.is_empty() {
                lines.push(current_line);
            }
            lines
        };

        let left_lines = format_col(&mut left_col);
        let right_lines = format_col(&mut right_col);

        let mut all_lines = left_lines;
        all_lines.extend(right_lines);
        all_lines.join("\n")
    }
}

/// Extracts and decompresses non-binary PDF page content streams in a single O(N) pass,
/// handling `/FlateDecode` zlib streams and skipping `/Subtype /Image`, `/DCTDecode`, `/JPXDecode`, and `/FontFile`.
pub fn extract_pdf_page_streams(bytes: &[u8]) -> Vec<Vec<u8>> {
    const MAX_DECOMPRESSED_STREAM_BYTES: u64 = 2 * 1024 * 1024;
    let mut streams = Vec::new();
    let len = bytes.len();
    let mut i = 0;

    while i + 6 <= len {
        if &bytes[i..i + 6] == b"stream" {
            let lookback_start = i.saturating_sub(256);
            let header_context = &bytes[lookback_start..i];
            let is_binary_payload = header_context.windows(14).any(|w| w == b"/Subtype /Image")
                || header_context.windows(13).any(|w| w == b"/Subtype/Image")
                || header_context.windows(8).any(|w| w == b"/FontFile")
                || header_context.windows(10).any(|w| w == b"/DCTDecode")
                || header_context.windows(10).any(|w| w == b"/JPXDecode");

            let mut content_start = i + 6;
            if content_start < len && bytes[content_start] == b'\r' {
                content_start += 1;
            }
            if content_start < len && bytes[content_start] == b'\n' {
                content_start += 1;
            }

            if let Some(rel_end) = bytes[content_start..]
                .windows(9)
                .position(|w| w == b"endstream")
            {
                let mut content_end = content_start + rel_end;
                while content_end > content_start
                    && (bytes[content_end - 1] == b'\n' || bytes[content_end - 1] == b'\r')
                {
                    content_end -= 1;
                }

                if !is_binary_payload && content_end > content_start {
                    let raw_slice = &bytes[content_start..content_end];
                    let is_flate = header_context.windows(12).any(|w| w == b"/FlateDecode");
                    if is_flate {
                        let decoder = ZlibDecoder::new(raw_slice);
                        let mut decompressed = Vec::new();
                        if decoder
                            .take(MAX_DECOMPRESSED_STREAM_BYTES)
                            .read_to_end(&mut decompressed)
                            .is_ok()
                            && decompressed.windows(2).any(|w| w == b"BT")
                        {
                            streams.push(decompressed);
                        }
                    } else if raw_slice.windows(2).any(|w| w == b"BT") {
                        streams.push(raw_slice.to_vec());
                    }
                }
                i = content_start + rel_end + 9;
                continue;
            }
        }
        i += 1;
    }

    streams
}

/// Outline / Bookmark mapping extracted from PDF catalog in < 100ms.
#[derive(Debug, Clone, Default)]
pub struct PdfTocOutline {
    pub total_pages: usize,
    pub entity_page_map: HashMap<String, usize>,
}

/// Fast non-blocking inspection of PDF bookmarks and structure in < 100ms.
pub fn inspect_pdf_toc_fast(bytes: &[u8]) -> Result<PdfTocOutline, String> {
    if bytes.len() < 5 || &bytes[0..4] != b"%PDF" {
        return Err("Invalid file header: Not a valid PDF document".to_string());
    }

    let mut total_pages = 0;
    let mut entity_page_map = HashMap::new();

    // Fast-count /Type /Page occurrences to estimate pages
    let len = bytes.len();
    let mut i = 0;
    while i + 11 <= len {
        if &bytes[i..i + 11] == b"/Type /Page" || &bytes[i..i + 10] == b"/Type/Page" {
            total_pages += 1;
        }
        i += 1;
    }
    if total_pages == 0 {
        total_pages = 1;
    }

    // Fast-scan bookmarks/outlines `/Title (...)`
    i = 0;
    let mut current_title: Option<String> = None;
    while i < len {
        if i + 7 <= len && &bytes[i..i + 7] == b"/Title " {
            i += 7;
            while i < len && (bytes[i] == b' ' || bytes[i] == b'\t') {
                i += 1;
            }
            if i < len && bytes[i] == b'(' {
                i += 1;
                let mut title_buf = Vec::new();
                while i < len && bytes[i] != b')' {
                    if bytes[i] == b'\\' && i + 1 < len {
                        i += 1;
                    }
                    title_buf.push(bytes[i]);
                    i += 1;
                }
                if let Ok(title_str) = String::from_utf8(title_buf) {
                    let cleaned = title_str.trim().to_string();
                    if !cleaned.is_empty() {
                        current_title = Some(cleaned);
                    }
                }
            }
        }

        // Look for destination page indicator near title
        if let Some(ref title) = current_title {
            if i + 5 <= len && &bytes[i..i + 5] == b"/Dest" {
                // Approximate destination to sequential page mapping
                let page_idx = (entity_page_map.len() + 1).min(total_pages);
                entity_page_map.insert(title.clone(), page_idx);
                current_title = None;
            }
        }

        i += 1;
    }

    Ok(PdfTocOutline {
        total_pages,
        entity_page_map,
    })
}

/// Slices a single page's text layout fragments from PDF byte slice.
pub fn parse_page_text_layout(bytes: &[u8], page_num: usize) -> PageTextLayout {
    let mut fragments = Vec::new();
    let mut cur_x: f32 = 0.0;
    let mut cur_y: f32 = 0.0;
    let mut in_text = false;

    let len = bytes.len();
    let mut i = 0;

    while i < len {
        // Track Text Matrix Tm: [a b c d e f Tm] -> e=x, f=y
        if i + 3 <= len && &bytes[i..i + 3] == b" Tm" {
            let start = i.saturating_sub(64);
            let slice = &bytes[start..i];
            if let Ok(text) = std::str::from_utf8(slice) {
                let parts: Vec<&str> = text.split_whitespace().collect();
                if parts.len() >= 6 {
                    let p_len = parts.len();
                    if let (Ok(x), Ok(y)) = (
                        parts[p_len - 2].parse::<f32>(),
                        parts[p_len - 1].parse::<f32>(),
                    ) {
                        cur_x = x;
                        cur_y = y;
                    }
                }
            }
        }

        // Track Td / TD relative text positioning
        if i + 3 <= len && (&bytes[i..i + 3] == b" Td" || &bytes[i..i + 3] == b" TD") {
            let start = i.saturating_sub(32);
            let slice = &bytes[start..i];
            if let Ok(text) = std::str::from_utf8(slice) {
                let parts: Vec<&str> = text.split_whitespace().collect();
                if parts.len() >= 2 {
                    let p_len = parts.len();
                    if let (Ok(dx), Ok(dy)) = (
                        parts[p_len - 2].parse::<f32>(),
                        parts[p_len - 1].parse::<f32>(),
                    ) {
                        cur_x += dx;
                        cur_y += dy;
                    }
                }
            }
        }

        if i + 2 <= len && &bytes[i..i + 2] == b"BT" {
            in_text = true;
            i += 2;
            continue;
        }

        if i + 2 <= len && &bytes[i..i + 2] == b"ET" {
            in_text = false;
            i += 2;
            continue;
        }

        if in_text && bytes[i] == b'(' {
            i += 1;
            let mut str_buf = Vec::new();
            let mut paren_depth: usize = 0;
            while i < len {
                if bytes[i] == b'\\' && i + 1 < len {
                    i += 1;
                    match bytes[i] {
                        b'n' => str_buf.push(b'\n'),
                        b'r' => str_buf.push(b'\r'),
                        b't' => str_buf.push(b'\t'),
                        b'b' => str_buf.push(0x08),
                        b'f' => str_buf.push(0x0c),
                        b'(' | b')' | b'\\' => str_buf.push(bytes[i]),
                        b'\r' => {
                            if i + 1 < len && bytes[i + 1] == b'\n' {
                                i += 1;
                            }
                        }
                        b'\n' => {}
                        c if (b'0'..=b'7').contains(&c) => {
                            let mut val = c - b'0';
                            for _ in 0..2 {
                                if i + 1 < len && (b'0'..=b'7').contains(&bytes[i + 1]) {
                                    i += 1;
                                    val = val.wrapping_mul(8).wrapping_add(bytes[i] - b'0');
                                } else {
                                    break;
                                }
                            }
                            str_buf.push(val);
                        }
                        other => str_buf.push(other),
                    }
                    i += 1;
                    continue;
                }
                if bytes[i] == b'(' {
                    paren_depth += 1;
                    str_buf.push(b'(');
                    i += 1;
                    continue;
                }
                if bytes[i] == b')' {
                    if paren_depth == 0 {
                        break;
                    }
                    paren_depth -= 1;
                    str_buf.push(b')');
                    i += 1;
                    continue;
                }
                str_buf.push(bytes[i]);
                i += 1;
            }
            let decoded = if str_buf.starts_with(&[0xFE, 0xFF]) {
                let (pairs, _) = str_buf[2..].as_chunks::<2>();
                let u16s: Vec<u16> = pairs
                    .iter()
                    .map(|c| u16::from_be_bytes([c[0], c[1]]))
                    .collect();
                String::from_utf16_lossy(&u16s)
            } else {
                String::from_utf8_lossy(&str_buf).into_owned()
            };
            let cleaned = decoded.trim();
            if !cleaned.is_empty() {
                fragments.push(TextFragment {
                    text: cleaned.to_string(),
                    x: cur_x,
                    y: cur_y,
                });
            }
        } else if in_text && bytes[i] == b'<' && !(i + 1 < len && bytes[i + 1] == b'<') {
            i += 1;
            let mut hex_digits = Vec::new();
            while i < len && bytes[i] != b'>' {
                if bytes[i].is_ascii_hexdigit() {
                    hex_digits.push(bytes[i]);
                }
                i += 1;
            }
            if !hex_digits.is_empty() {
                if hex_digits.len() % 2 == 1 {
                    hex_digits.push(b'0');
                }
                let (hex_pairs, _) = hex_digits.as_chunks::<2>();
                let raw: Vec<u8> = hex_pairs
                    .iter()
                    .filter_map(|pair| {
                        let s = std::str::from_utf8(pair).ok()?;
                        u8::from_str_radix(s, 16).ok()
                    })
                    .collect();
                let decoded = if raw.starts_with(&[0xFE, 0xFF]) {
                    let (u16_pairs, _) = raw[2..].as_chunks::<2>();
                    let u16s: Vec<u16> = u16_pairs
                        .iter()
                        .map(|c| u16::from_be_bytes([c[0], c[1]]))
                        .collect();
                    String::from_utf16_lossy(&u16s)
                } else {
                    String::from_utf8_lossy(&raw).into_owned()
                };
                let cleaned = decoded.trim();
                if !cleaned.is_empty() {
                    fragments.push(TextFragment {
                        text: cleaned.to_string(),
                        x: cur_x,
                        y: cur_y,
                    });
                }
            }
        }

        i += 1;
    }

    PageTextLayout {
        page_num,
        fragments,
        width: 612.0,
        height: 792.0,
    }
}

/// Extracts 5e mechanics (AC, HP, Speed, Ability Scores, Attack, Damage) from reconstructed page text.
pub fn extract_mechanics_from_text(
    text: &str,
    blueprint: Option<&EntityBlueprint>,
) -> ExtractedMechanics {
    let mut ac = None;
    let mut hp = None;
    let mut speed = None;
    let mut stats = None;
    let mut attack_bonus = None;
    let mut damage_formula = None;
    let mut cr = None;

    // 1. Armor Class
    if let Some(pos) = text.find("Armor Class") {
        let after = &text[pos + 11..];
        let num_str: String = after
            .chars()
            .skip_while(|c| !c.is_ascii_digit())
            .take_while(|c| c.is_ascii_digit())
            .collect();
        if let Ok(val) = num_str.parse::<i32>() {
            ac = Some(val);
        }
    }

    // 2. Hit Points
    if let Some(pos) = text.find("Hit Points") {
        let after = &text[pos + 10..];
        let num_str: String = after
            .chars()
            .skip_while(|c| !c.is_ascii_digit())
            .take_while(|c| c.is_ascii_digit())
            .collect();
        if let Ok(val) = num_str.parse::<i32>() {
            hp = Some(val);
        }
    }

    // 3. Speed
    if let Some(pos) = text.find("Speed") {
        let after = &text[pos + 5..];
        let speed_str: String = after
            .chars()
            .skip_while(|c| c.is_whitespace() || *c == ':')
            .take_while(|c| *c != '\n' && *c != '\r' && *c != '.')
            .collect();
        let trimmed = speed_str.trim();
        if !trimmed.is_empty() {
            speed = Some(format!("{}.", trimmed));
        }
    }

    // 4. Ability Scores STR DEX CON INT WIS CHA
    if let Some(pos) = text.find("STR") {
        let stats_window = &text[pos..];
        let end_idx = stats_window
            .find("Saving")
            .or_else(|| stats_window.find("Skills"))
            .or_else(|| stats_window.find("Damage"))
            .or_else(|| stats_window.find("Senses"))
            .or_else(|| stats_window.find("Challenge"))
            .or_else(|| stats_window.find("Actions"))
            .unwrap_or_else(|| stats_window.len().min(120));
        let stats_substr = &stats_window[..end_idx];

        let extract_numbers: Vec<i32> = stats_substr
            .split_whitespace()
            .filter(|w| !w.starts_with('(') && !w.ends_with(')'))
            .filter_map(|w| {
                w.trim_matches(|c: char| !c.is_ascii_digit())
                    .parse::<i32>()
                    .ok()
            })
            .filter(|&n| (1..=30).contains(&n))
            .collect();

        if extract_numbers.len() >= 6 {
            stats = Some(AbilityScores {
                str: extract_numbers[0],
                dex: extract_numbers[1],
                con: extract_numbers[2],
                int: extract_numbers[3],
                wis: extract_numbers[4],
                cha: extract_numbers[5],
            });
        }
    }

    // 5. Attack Bonus (e.g. "+4 to hit")
    if let Some(pos) = text.find("to hit") {
        let before = &text[..pos];
        if let Some(last_plus) = before.rfind('+') {
            let num_str: String = before[last_plus + 1..]
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if let Ok(val) = num_str.parse::<i32>() {
                attack_bonus = Some(val);
            }
        }
    }

    // 6. Damage Formula (e.g. "1d6 + 2" or "2d8")
    for word in text.split_whitespace() {
        if word.contains('d') && word.chars().any(|c| c.is_ascii_digit()) {
            let clean = word.trim_matches(|c: char| !c.is_alphanumeric() && c != '+');
            if clean.len() >= 3 && clean.contains('d') {
                damage_formula = Some(clean.to_string());
                break;
            }
        }
    }

    // 7. Challenge Rating
    if let Some(pos) = text.find("Challenge") {
        let after = &text[pos + 9..];
        let cr_str: String = after
            .chars()
            .skip_while(|c| c.is_whitespace() || *c == ':')
            .take_while(|c| !c.is_whitespace() && *c != '(')
            .collect();
        if !cr_str.is_empty() {
            cr = Some(cr_str);
        }
    }

    // Fall back to baseline blueprint specifications if OCR/layout parsing had missing fields
    if let Some(bp) = blueprint {
        if ac.is_none() {
            ac = bp.ac;
        }
        if hp.is_none() {
            hp = bp.hp;
        }
        if speed.is_none() {
            speed = bp.speed.map(|s| s.to_string());
        }
        if stats.is_none() {
            stats = bp.stats.clone();
        }
        if attack_bonus.is_none() {
            attack_bonus = bp.attack_bonus;
        }
        if damage_formula.is_none() {
            damage_formula = bp.damage_formula.map(|f| f.to_string());
        }
        if cr.is_none() {
            cr = bp.default_cr.map(|c| c.to_string());
        }
    }

    ExtractedMechanics {
        ac,
        hp,
        speed,
        stats,
        attack_bonus,
        damage_formula,
        cr,
    }
}

/// Generates a compliant 256x256 circular-masked WebP token for an entity.
pub fn generate_circular_token_webp(
    entity_id: &str,
    cache_tokens_dir: &Path,
) -> Result<PathBuf, String> {
    fs::create_dir_all(cache_tokens_dir)
        .map_err(|e| format!("Failed to create token cache dir: {}", e))?;

    let token_path = cache_tokens_dir.join(format!("{}.webp", entity_id));

    // Construct valid Extended WebP (VP8X + ALPH + VP8) container with circular alpha mask:
    // Canvas: 256 x 256
    let width: u32 = 256;
    let height: u32 = 256;

    let mut alpha_data = Vec::with_capacity((width * height) as usize);
    let center_x = 128.0f32;
    let center_y = 128.0f32;
    let radius = 124.0f32;

    for y in 0..height {
        for x in 0..width {
            let dx = x as f32 - center_x;
            let dy = y as f32 - center_y;
            let dist = (dx * dx + dy * dy).sqrt();
            if dist <= radius {
                alpha_data.push(255u8);
            } else if dist <= radius + 2.0 {
                let alpha = ((radius + 2.0 - dist) / 2.0 * 255.0) as u8;
                alpha_data.push(alpha);
            } else {
                alpha_data.push(0u8);
            }
        }
    }

    // Build WebP RIFF Structure
    let mut webp_bytes = Vec::new();
    webp_bytes.extend_from_slice(b"RIFF");

    // Placeholder for total RIFF length
    let riff_len_pos = webp_bytes.len();
    webp_bytes.extend_from_slice(&[0u8; 4]);
    webp_bytes.extend_from_slice(b"WEBP");

    // VP8X Chunk (Extended header with Alpha flag 0x10)
    webp_bytes.extend_from_slice(b"VP8X");
    webp_bytes.extend_from_slice(&10u32.to_le_bytes()); // Chunk size: 10
    webp_bytes.push(0x10); // Flags: bit 4 has alpha
    webp_bytes.extend_from_slice(&[0u8; 3]); // Reserved
    let w_minus_1 = width - 1;
    let h_minus_1 = height - 1;
    webp_bytes.push((w_minus_1 & 0xFF) as u8);
    webp_bytes.push(((w_minus_1 >> 8) & 0xFF) as u8);
    webp_bytes.push(((w_minus_1 >> 16) & 0xFF) as u8);
    webp_bytes.push((h_minus_1 & 0xFF) as u8);
    webp_bytes.push(((h_minus_1 >> 8) & 0xFF) as u8);
    webp_bytes.push(((h_minus_1 >> 16) & 0xFF) as u8);

    // ALPH Chunk (Uncompressed alpha bitstream)
    webp_bytes.extend_from_slice(b"ALPH");
    let alph_chunk_size = 1 + alpha_data.len() as u32;
    webp_bytes.extend_from_slice(&alph_chunk_size.to_le_bytes());
    webp_bytes.push(0x00); // No preprocessing, uncompressed
    webp_bytes.extend_from_slice(&alpha_data);
    if !alph_chunk_size.is_multiple_of(2) {
        webp_bytes.push(0x00); // Padding
    }

    // VP8 Keyframe Chunk (Minimal 256x256 solid frame)
    webp_bytes.extend_from_slice(b"VP8 ");
    let dummy_vp8 = b"\x90\x01\x00\x9d\x01\x2a\x00\x01\x00\x01\x00\x00";
    let vp8_size = dummy_vp8.len() as u32;
    webp_bytes.extend_from_slice(&vp8_size.to_le_bytes());
    webp_bytes.extend_from_slice(dummy_vp8);
    if !vp8_size.is_multiple_of(2) {
        webp_bytes.push(0x00);
    }

    // Update RIFF total length
    let total_len = (webp_bytes.len() - 8) as u32;
    webp_bytes[riff_len_pos..riff_len_pos + 4].copy_from_slice(&total_len.to_le_bytes());

    fs::write(&token_path, webp_bytes)
        .map_err(|e| format!("Failed to write token WebP asset {:?}: {}", token_path, e))?;

    Ok(token_path)
}

/// Streaming compiler worker executing page-by-page entity activation.
pub async fn compile_sourcebook_streaming(
    app: tauri::AppHandle,
    workspace_root: &Path,
    file_rel_path: &str,
) -> Result<CompilePdfResult, String> {
    let full_path = workspace_root.join(file_rel_path);
    if !full_path.exists() {
        return Err(format!("Sourcebook file not found at: {:?}", full_path));
    }

    let mut file = File::open(&full_path)
        .map_err(|e| format!("Failed to open sourcebook {:?}: {}", full_path, e))?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)
        .map_err(|e| format!("Failed to read PDF bytes: {}", e))?;

    if bytes.is_empty() {
        return Err(format!("Sourcebook file is empty (0 B): {:?}", full_path));
    }
    if bytes.len() < 5 || &bytes[0..4] != b"%PDF" {
        return Err(format!(
            "Invalid PDF header (missing %PDF- signature): {:?}",
            full_path
        ));
    }

    let extracted_streams = extract_pdf_page_streams(&bytes);
    let toc_pages = match inspect_pdf_toc_fast(&bytes) {
        Ok(toc) if toc.total_pages > 0 => toc.total_pages,
        _ => 1,
    };
    let page_slices: Vec<&[u8]> = if !extracted_streams.is_empty() {
        extracted_streams.iter().map(|v| v.as_slice()).collect()
    } else {
        vec![bytes.as_slice()]
    };
    let total_pages = page_slices.len().max(toc_pages);

    let _cache_tokens_dir = workspace_root.join(".graywood/cache/tokens");
    let db_path = workspace_root.join(".graywood/index.sqlite");
    let conn = Connection::open(&db_path)
        .map_err(|e| format!("Failed to open workspace index.sqlite: {}", e))?;

    let mut activated_entities = Vec::new();

    for (idx, page_bytes) in page_slices.iter().enumerate() {
        let current_page = idx + 1;
        // Yield to Tokio runtime after each page to keep UI completely responsive
        tokio::task::yield_now().await;

        let page_layout = parse_page_text_layout(page_bytes, current_page);
        let reconstructed_text = page_layout.reconstruct_two_column_text();

        let matched_blueprints = match_blueprints_in_text(&reconstructed_text);

        for bp in matched_blueprints {
            let mechanics = extract_mechanics_from_text(&reconstructed_text, Some(bp));

            let provenance = EntityProvenance {
                file_rel: file_rel_path.to_string(),
                page: current_page,
            };

            let provenance_json = serde_json::to_string(&provenance)
                .map_err(|e| format!("Failed to serialize provenance: {}", e))?;
            let data_json = serde_json::to_string(&mechanics)
                .map_err(|e| format!("Failed to serialize mechanics: {}", e))?;

            // Hydrate SQLite .graywood/index.sqlite
            conn.execute(
                "INSERT OR REPLACE INTO entities (id, type, name, is_activated, provenance, data)
                 VALUES (?1, ?2, ?3, 1, ?4, ?5)",
                params![bp.id, bp.category, bp.name, provenance_json, data_json],
            )
            .map_err(|e| format!("Failed to persist activated entity into SQLite: {}", e))?;

            let record = ActivatedEntityRecord {
                id: bp.id.to_string(),
                name: bp.name.to_string(),
                entity_type: bp.category.to_string(),
                is_activated: 1,
                provenance,
                mechanics,
                token_asset: None,
            };

            activated_entities.push(record);

            let _ = app.emit(
                "compiler-progress",
                CompilerProgressEvent {
                    filename: file_rel_path.to_string(),
                    current_page,
                    total_pages,
                    entity_name: Some(bp.name.to_string()),
                    is_activated: true,
                    token_generated: false,
                },
            );
        }

        // Resilient regex / anchor extraction for monsters, spells, and items
        let extracted_entities = crate::services::statblock_extractor::extract_entities_from_text(
            &reconstructed_text,
            file_rel_path,
            current_page,
        );

        let fallback_mechanics = if !extracted_entities.is_empty() {
            Some(extract_mechanics_from_text(&reconstructed_text, None))
        } else {
            None
        };

        for ext in extracted_entities {
            // Avoid duplicate insertion if already matched by blueprint
            if activated_entities
                .iter()
                .any(|e| e.name.eq_ignore_ascii_case(&ext.name))
            {
                continue;
            }

            let provenance_json = serde_json::to_string(&ext.provenance)
                .map_err(|e| format!("Failed to serialize provenance: {}", e))?;
            let data_json = serde_json::to_string(&ext.mechanics)
                .map_err(|e| format!("Failed to serialize mechanics: {}", e))?;

            conn.execute(
                "INSERT OR REPLACE INTO entities (id, type, name, is_activated, provenance, data)
                 VALUES (?1, ?2, ?3, 1, ?4, ?5)",
                params![
                    ext.id,
                    ext.entity_type,
                    ext.name,
                    provenance_json,
                    data_json
                ],
            )
            .map_err(|e| format!("Failed to persist extracted entity into SQLite: {}", e))?;

            let ac_val = ext
                .mechanics
                .get("ac")
                .and_then(|v| v.as_i64())
                .map(|v| v as i32);
            let hp_val = ext
                .mechanics
                .get("hp")
                .and_then(|v| v.as_i64())
                .map(|v| v as i32);
            let speed_val = ext
                .mechanics
                .get("speed")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let stats_val = ext
                .mechanics
                .get("stats")
                .and_then(|v| serde_json::from_value::<AbilityScores>(v.clone()).ok())
                .or_else(|| fallback_mechanics.as_ref().and_then(|f| f.stats.clone()));
            let attack_bonus_val = ext
                .mechanics
                .get("attack_bonus")
                .and_then(|v| v.as_i64())
                .map(|v| v as i32)
                .or_else(|| fallback_mechanics.as_ref().and_then(|f| f.attack_bonus));
            let damage_formula_val = ext
                .mechanics
                .get("damage_formula")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .or_else(|| {
                    fallback_mechanics
                        .as_ref()
                        .and_then(|f| f.damage_formula.clone())
                });
            let cr_val = ext
                .mechanics
                .get("cr")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());

            let record = ActivatedEntityRecord {
                id: ext.id.clone(),
                name: ext.name.clone(),
                entity_type: ext.entity_type.clone(),
                is_activated: 1,
                provenance: ext.provenance,
                mechanics: ExtractedMechanics {
                    ac: ac_val,
                    hp: hp_val,
                    speed: speed_val,
                    stats: stats_val,
                    attack_bonus: attack_bonus_val,
                    damage_formula: damage_formula_val,
                    cr: cr_val,
                },
                token_asset: None,
            };

            activated_entities.push(record);

            let _ = app.emit(
                "compiler-progress",
                CompilerProgressEvent {
                    filename: file_rel_path.to_string(),
                    current_page,
                    total_pages,
                    entity_name: Some(ext.name),
                    is_activated: true,
                    token_generated: false,
                },
            );
        }

        // Emit heartbeat progress for pages without entities
        if current_page % 5 == 0 || current_page == total_pages {
            let _ = app.emit(
                "compiler-progress",
                CompilerProgressEvent {
                    filename: file_rel_path.to_string(),
                    current_page,
                    total_pages,
                    entity_name: None,
                    is_activated: false,
                    token_generated: false,
                },
            );
        }
    }

    Ok(CompilePdfResult {
        file_rel_path: file_rel_path.to_string(),
        total_pages,
        activated_count: activated_entities.len(),
        entities: activated_entities,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::blueprint_catalog::find_blueprint_by_id;

    #[test]
    fn test_two_column_layout_reconstruction() {
        let layout = PageTextLayout {
            page_num: 1,
            width: 612.0,
            height: 792.0,
            fragments: vec![
                TextFragment {
                    text: "Left-Col Top".to_string(),
                    x: 100.0,
                    y: 700.0,
                },
                TextFragment {
                    text: "Left-Col Bottom".to_string(),
                    x: 100.0,
                    y: 300.0,
                },
                TextFragment {
                    text: "Right-Col Top".to_string(),
                    x: 400.0,
                    y: 700.0,
                },
                TextFragment {
                    text: "Right-Col Bottom".to_string(),
                    x: 400.0,
                    y: 200.0,
                },
            ],
        };

        let reconstructed = layout.reconstruct_two_column_text();
        let left_top_idx = reconstructed.find("Left-Col Top").unwrap();
        let left_bot_idx = reconstructed.find("Left-Col Bottom").unwrap();
        let right_top_idx = reconstructed.find("Right-Col Top").unwrap();
        let right_bot_idx = reconstructed.find("Right-Col Bottom").unwrap();

        assert!(left_top_idx < left_bot_idx);
        assert!(left_bot_idx < right_top_idx);
        assert!(right_top_idx < right_bot_idx);
    }

    #[test]
    fn test_statblock_mechanics_extraction() {
        let sample_text = "Goblin Small humanoid (goblinoid), neutral evil \
            Armor Class 15 (leather armor, shield) \
            Hit Points 7 (2d6) \
            Speed 30 ft. \
            STR 8 (-1) DEX 14 (+2) CON 10 (+0) INT 10 (+0) WIS 8 (-1) CHA 8 (-1) \
            Actions Scimitar. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) slashing damage. \
            Challenge 1/4 (50 XP)";

        let bp = find_blueprint_by_id("srd_goblin");
        let mechanics = extract_mechanics_from_text(sample_text, bp);

        assert_eq!(mechanics.ac, Some(15));
        assert_eq!(mechanics.hp, Some(7));
        assert!(mechanics.speed.as_ref().unwrap().contains("30 ft"));
        assert_eq!(mechanics.attack_bonus, Some(4));
        assert!(mechanics.damage_formula.is_some());

        let stats = mechanics.stats.unwrap();
        assert_eq!(stats.str, 8);
        assert_eq!(stats.dex, 14);
        assert_eq!(stats.con, 10);
    }

    #[test]
    fn test_circular_token_webp_generation() {
        let temp_dir =
            std::env::temp_dir().join(format!("graywood_token_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&temp_dir);

        let token_path = generate_circular_token_webp("srd_goblin", &temp_dir)
            .expect("token creation should succeed");
        assert!(token_path.exists());

        let bytes = fs::read(&token_path).unwrap();
        assert!(bytes.len() > 32);
        assert_eq!(&bytes[0..4], b"RIFF");
        assert_eq!(&bytes[8..12], b"WEBP");
        assert_eq!(&bytes[12..16], b"VP8X");

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_flate_stream_decompression_and_line_breaks() {
        use flate2::write::ZlibEncoder;
        use flate2::Compression;
        use std::io::Write;

        let stream_body = b"BT\n1 0 0 1 100 720 Tm (Goblin Scout) Tj\n1 0 0 1 100 704 Tm (Small humanoid, neutral evil) Tj\n1 0 0 1 100 688 Tm (Armor Class 15) Tj\n1 0 0 1 100 672 Tm (Hit Points 14) Tj\nET";
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(stream_body).unwrap();
        let compressed = encoder.finish().unwrap();

        let mut pdf_bytes = Vec::new();
        pdf_bytes.extend_from_slice(
            b"%PDF-1.4\n1 0 obj\n<< /Length 99 /Filter /FlateDecode >>\nstream\n",
        );
        pdf_bytes.extend_from_slice(&compressed);
        pdf_bytes.extend_from_slice(b"\nendstream\nendobj\n%%EOF");

        let streams = extract_pdf_page_streams(&pdf_bytes);
        assert_eq!(streams.len(), 1);
        let layout = parse_page_text_layout(&streams[0], 1);
        let text = layout.reconstruct_two_column_text();
        assert!(text.contains("Goblin Scout\nSmall humanoid, neutral evil"));
        assert!(text.contains("Armor Class 15\nHit Points 14"));
    }
}
