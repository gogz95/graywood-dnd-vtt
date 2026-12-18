// src-tauri/src/services/pdf_importer.rs
// Legacy Adventure PDF Text & Compendium Ingestion Engine (retired stub)
#![allow(dead_code)]

use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::Read;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedEncounter {
    pub name: String,
    pub count: usize,
    pub monster_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedChapter {
    pub title: String,
    pub content_markdown: String,
    pub section_type: String, // e.g. "Narrative", "Statblock", "Handout"
    pub encounters: Vec<ParsedEncounter>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedStatblock {
    pub name: String,
    pub cr: String,
    pub ac: i32,
    pub hp: i32,
    pub raw_markdown: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfImportReport {
    pub file_name: String,
    pub total_pages: usize,
    pub chapters: Vec<ParsedChapter>,
    pub statblocks: Vec<ParsedStatblock>,
    pub full_markdown: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IngestPdfProgress {
    pub filename: String,
    pub status: String, // "starting" | "completed" | "timeout" | "error"
    pub count: usize,
    pub total: usize,
}

/// Headless extraction routine for PDF text streams.
/// Parses literal text blocks, escapes, and reconstructs structured 5e Markdown,
/// skipping binary image/font streams to prevent thread starvation.
pub fn parse_pdf_bytes(file_name: &str, bytes: &[u8]) -> Result<PdfImportReport, String> {
    if bytes.is_empty() {
        return Err(format!(
            "PDF file '{}' is empty (0 B) or unreadable.",
            file_name
        ));
    }
    if bytes.len() < 5 || &bytes[0..4] != b"%PDF" {
        return Err("Invalid file header: Not a valid PDF document".to_string());
    }

    let decompressed_streams = crate::services::pdf_compiler::extract_pdf_page_streams(bytes);
    let mut raw_strings = Vec::new();

    if !decompressed_streams.is_empty() {
        for (idx, stream_bytes) in decompressed_streams.iter().enumerate() {
            let layout =
                crate::services::pdf_compiler::parse_page_text_layout(stream_bytes, idx + 1);
            let page_text = layout.reconstruct_two_column_text();
            for line in page_text.lines() {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    raw_strings.push(trimmed.to_string());
                    if raw_strings.len() >= 40_000 {
                        break;
                    }
                }
            }
            if raw_strings.len() >= 40_000 {
                break;
            }
        }
    }

    let mut in_text_block = false;
    let mut i = 0;
    let len = bytes.len();

    // Fast-scan uncompressed BT/ET stream tokens only if Flate/layout pass yielded nothing
    while raw_strings.is_empty() && i < len {
        // Fast-skip binary image/font streams to avoid evaluating millions of raster bytes
        if i + 6 <= len && &bytes[i..i + 6] == b"stream" {
            let lookback_start = i.saturating_sub(256);
            let header_context = &bytes[lookback_start..i];
            let is_binary_payload = header_context.windows(14).any(|w| w == b"/Subtype /Image")
                || header_context.windows(8).any(|w| w == b"/FontFile")
                || header_context.windows(10).any(|w| w == b"/DCTDecode")
                || header_context.windows(10).any(|w| w == b"/JPXDecode");

            if is_binary_payload {
                i += 6;
                // Jump straight past endstream
                if let Some(pos) = bytes[i..].windows(9).position(|w| w == b"endstream") {
                    i += pos + 9;
                    in_text_block = false;
                    continue;
                }
            }
        }

        // Match 'BT' (Begin Text)
        if i + 2 <= len
            && &bytes[i..i + 2] == b"BT"
            && (i == 0 || bytes[i - 1].is_ascii_whitespace())
        {
            in_text_block = true;
            i += 2;
            continue;
        }

        // Match 'ET' (End Text)
        if i + 2 <= len
            && &bytes[i..i + 2] == b"ET"
            && (i == 0 || bytes[i - 1].is_ascii_whitespace())
        {
            in_text_block = false;
            i += 2;
            continue;
        }

        if in_text_block {
            // String literal: ( ... )
            if bytes[i] == b'(' {
                i += 1;
                let mut current_str = Vec::with_capacity(64);
                let mut paren_depth = 1;
                let mut escape = false;
                let mut non_printable = 0;

                while i < len && paren_depth > 0 {
                    if current_str.len() > 2048 {
                        // String exceeds reasonable length, likely binary artifact
                        break;
                    }
                    let b = bytes[i];
                    if b < 0x09 || (b > 0x0D && b < 0x20 && b != 0x1B) {
                        non_printable += 1;
                        if non_printable > 8 {
                            in_text_block = false;
                            break;
                        }
                    }

                    if escape {
                        current_str.push(b);
                        escape = false;
                    } else if b == b'\\' {
                        escape = true;
                    } else if b == b'(' {
                        paren_depth += 1;
                        current_str.push(b);
                    } else if b == b')' {
                        paren_depth -= 1;
                        if paren_depth > 0 {
                            current_str.push(b);
                        }
                    } else {
                        current_str.push(b);
                    }
                    i += 1;
                }

                if let Ok(text) = String::from_utf8(current_str) {
                    let trimmed = text.trim();
                    if !trimmed.is_empty() {
                        raw_strings.push(trimmed.to_string());
                        if raw_strings.len() >= 40_000 {
                            break;
                        }
                    }
                }
                continue;
            }

            // Hex string literal: < ... >
            if bytes[i] == b'<' && i + 1 < len && bytes[i + 1] != b'<' {
                i += 1;
                let mut hex_bytes = Vec::new();
                while i < len && bytes[i] != b'>' {
                    if !bytes[i].is_ascii_whitespace() {
                        hex_bytes.push(bytes[i]);
                        if hex_bytes.len() > 2048 {
                            break;
                        }
                    }
                    i += 1;
                }
                if i < len && bytes[i] == b'>' {
                    i += 1;
                }

                if let Ok(hex_str) = std::str::from_utf8(&hex_bytes) {
                    if let Ok(decoded) = hex::decode(hex_str) {
                        if let Ok(text) = String::from_utf8(decoded) {
                            let trimmed = text.trim();
                            if !trimmed.is_empty() {
                                raw_strings.push(trimmed.to_string());
                                if raw_strings.len() >= 40_000 {
                                    break;
                                }
                            }
                        }
                    }
                }
                continue;
            }
        }

        i += 1;
    }

    // Reconstruct structural Markdown
    let mut chapters = Vec::new();
    let mut full_markdown = String::new();

    let mut current_chapter_title = "Prologue / Overview".to_string();
    let mut current_chapter_lines = Vec::new();

    let extract_encounters = |lines: &[String]| -> Vec<ParsedEncounter> {
        let mut encounters = Vec::new();
        // Common standard 5e monsters from 5e-bits/5e-srd-api (5e-database archived Oct 2, 2026)
        let monster_catalogs = [
            "Goblin",
            "Goblins",
            "Orc",
            "Orcs",
            "Skeleton",
            "Skeletons",
            "Zombie",
            "Zombies",
            "Kobold",
            "Kobolds",
            "Bandit",
            "Bandits",
            "Cultist",
            "Cultists",
            "Ghoul",
            "Ghouls",
            "Bugbear",
            "Bugbears",
            "Hobgoblin",
            "Hobgoblins",
            "Wolf",
            "Wolves",
            "Spider",
            "Giant Spider",
            "Ogre",
            "Ogres",
            "Troll",
            "Trolls",
            "Manticore",
            "Wraith",
            "Specter",
            "Shadow",
            "Shadows",
        ];

        for line in lines {
            // Fast pre-filter: line must contain digits to represent a count
            if !line.bytes().any(|b| b.is_ascii_digit()) {
                continue;
            }

            for mon in &monster_catalogs {
                if line.contains(mon) {
                    for word in line.split(|c: char| !c.is_alphanumeric()) {
                        if let Ok(count) = word.parse::<usize>() {
                            if count > 0 && count < 1000 {
                                let clean_name = mon.trim_end_matches('s').to_string();
                                let monster_id = clean_name.to_lowercase().replace(' ', "-");
                                if !encounters
                                    .iter()
                                    .any(|e: &ParsedEncounter| e.monster_id == monster_id)
                                {
                                    encounters.push(ParsedEncounter {
                                        name: clean_name,
                                        count: count.max(1),
                                        monster_id,
                                    });
                                }
                                break;
                            }
                        }
                    }
                }
            }
            if encounters.len() >= 50 {
                break;
            }
        }
        encounters
    };

    for line in raw_strings {
        let is_heading = line.starts_with("Chapter ")
            || line.starts_with("CHAPTER ")
            || line.starts_with("Part ")
            || line.starts_with("PART ")
            || line.starts_with("Act ")
            || (line.len() > 3
                && line.len() < 40
                && line
                    .chars()
                    .all(|c| c.is_uppercase() || c.is_whitespace() || c.is_ascii_punctuation()));

        if is_heading {
            if !current_chapter_lines.is_empty() {
                let encs = extract_encounters(&current_chapter_lines);
                chapters.push(ParsedChapter {
                    title: current_chapter_title.clone(),
                    content_markdown: current_chapter_lines.join("\n\n"),
                    section_type: "Narrative".to_string(),
                    encounters: encs,
                });
                current_chapter_lines.clear();
            }
            current_chapter_title = line.clone();
            full_markdown.push_str(&format!("\n\n## {}\n\n", line));
            continue;
        }

        current_chapter_lines.push(line.clone());
        full_markdown.push_str(&line);
        full_markdown.push('\n');
    }

    if !current_chapter_lines.is_empty() {
        let encs = extract_encounters(&current_chapter_lines);
        chapters.push(ParsedChapter {
            title: current_chapter_title,
            content_markdown: current_chapter_lines.join("\n\n"),
            section_type: "Narrative".to_string(),
            encounters: encs,
        });
    }

    let statblocks: Vec<ParsedStatblock> =
        crate::services::statblock_extractor::extract_entities_from_text(
            &full_markdown,
            file_name,
            1,
        )
        .into_iter()
        .filter(|e| e.entity_type == "monster")
        .map(|e| ParsedStatblock {
            name: e.name.clone(),
            cr: e
                .mechanics
                .get("cr")
                .and_then(|v| v.as_str())
                .unwrap_or("1")
                .to_string(),
            ac: e.mechanics.get("ac").and_then(|v| v.as_i64()).unwrap_or(10) as i32,
            hp: e.mechanics.get("hp").and_then(|v| v.as_i64()).unwrap_or(10) as i32,
            raw_markdown: e.mechanics.to_string(),
        })
        .collect();

    Ok(PdfImportReport {
        file_name: file_name.to_string(),
        total_pages: chapters.len().max(1),
        chapters,
        statblocks,
        full_markdown,
    })
}

/// Parses a single PDF file with an enforced 15-second timeout, panic catch-unwind,
/// and streaming progress emission to prevent backend and UI thread locks.
pub async fn parse_single_pdf_with_timeout(
    app: Option<&tauri::AppHandle>,
    file_path: &str,
    current: usize,
    total: usize,
) -> Result<PdfImportReport, String> {
    let path_buf = std::path::PathBuf::from(file_path);
    if !path_buf.exists() {
        return Err(format!("File does not exist: {}", file_path));
    }

    let file_name = path_buf
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("document.pdf")
        .to_string();

    let metadata = std::fs::metadata(&path_buf).ok();
    let size_kb = metadata.map(|m| m.len() / 1024).unwrap_or(0);

    eprintln!(
        "[PDF-INGEST] ({}/{}) Parsing {} ({} KB)...",
        current, total, file_name, size_kb
    );

    if let Some(handle) = app {
        use tauri::Emitter;
        let _ = handle.emit(
            "pdf-ingest-progress",
            IngestPdfProgress {
                filename: file_name.clone(),
                status: "starting".to_string(),
                count: current,
                total,
            },
        );
    }

    let f_name_clone = file_name.clone();
    let path_clone = path_buf.clone();

    // Enforce 15-second bounded execution timeout
    let timeout_duration = std::time::Duration::from_secs(15);

    let task = tokio::task::spawn_blocking(move || {
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut file = match File::open(&path_clone) {
                Ok(f) => f,
                Err(e) => return Err(format!("Failed to open file: {}", e)),
            };
            let mut bytes = Vec::new();
            if let Err(e) = file.read_to_end(&mut bytes) {
                return Err(format!("Failed to read file: {}", e));
            }
            parse_pdf_bytes(&f_name_clone, &bytes)
        }))
    });

    match tokio::time::timeout(timeout_duration, task).await {
        Ok(join_res) => match join_res {
            Ok(panic_res) => match panic_res {
                Ok(parse_res) => match parse_res {
                    Ok(report) => {
                        eprintln!(
                            "[PDF-INGEST] ({}/{}) Successfully parsed {} ({} chapters, {} statblocks)",
                            current,
                            total,
                            file_name,
                            report.chapters.len(),
                            report.statblocks.len()
                        );
                        if let Some(handle) = app {
                            use tauri::Emitter;
                            let _ = handle.emit(
                                "pdf-ingest-progress",
                                IngestPdfProgress {
                                    filename: file_name.clone(),
                                    status: "completed".to_string(),
                                    count: current,
                                    total,
                                },
                            );
                        }
                        Ok(report)
                    }
                    Err(e) => {
                        eprintln!("[PDF-WARN] Error parsing {}: {}", file_name, e);
                        if let Some(handle) = app {
                            use tauri::Emitter;
                            let _ = handle.emit(
                                "pdf-ingest-progress",
                                IngestPdfProgress {
                                    filename: file_name.clone(),
                                    status: "error".to_string(),
                                    count: current,
                                    total,
                                },
                            );
                        }
                        Err(e)
                    }
                },
                Err(_) => {
                    let err_msg = format!(
                        "Parser panicked on corrupted or malformed PDF: {}",
                        file_name
                    );
                    eprintln!("[PDF-WARN] {}", err_msg);
                    if let Some(handle) = app {
                        use tauri::Emitter;
                        let _ = handle.emit(
                            "pdf-ingest-progress",
                            IngestPdfProgress {
                                filename: file_name.clone(),
                                status: "error".to_string(),
                                count: current,
                                total,
                            },
                        );
                    }
                    Err(err_msg)
                }
            },
            Err(e) => {
                let err_msg = format!("Task join error for {}: {}", file_name, e);
                eprintln!("[PDF-WARN] {}", err_msg);
                Err(err_msg)
            }
        },
        Err(_) => {
            eprintln!(
                "[PDF-WARN] Timeout parsing {}, skipping deep extraction",
                file_name
            );
            if let Some(handle) = app {
                use tauri::Emitter;
                let _ = handle.emit(
                    "pdf-ingest-progress",
                    IngestPdfProgress {
                        filename: file_name.clone(),
                        status: "timeout".to_string(),
                        count: current,
                        total,
                    },
                );
            }
            Ok(PdfImportReport {
                file_name: file_name.clone(),
                total_pages: 1,
                chapters: vec![ParsedChapter {
                    title: format!("{} (Timed Out)", file_name),
                    content_markdown:
                        "PDF extraction exceeded 15s timeout limit and was safely skipped."
                            .to_string(),
                    section_type: "Overview".to_string(),
                    encounters: vec![],
                }],
                statblocks: vec![],
                full_markdown: format!("# {}\n\n*PDF extraction timed out after 15s.*", file_name),
            })
        }
    }
}

/// Tauri IPC command to ingest adventure PDF from filesystem with timeout guard
#[tauri::command]
pub async fn parse_adventure_pdf(
    app: tauri::AppHandle,
    file_path: String,
) -> Result<PdfImportReport, String> {
    parse_single_pdf_with_timeout(Some(&app), &file_path, 1, 1).await
}

/// Tauri IPC command to ingest multiple adventure PDFs with non-blocking yields
#[tauri::command]
pub async fn parse_adventure_pdfs_batch(
    app: tauri::AppHandle,
    file_paths: Vec<String>,
) -> Result<Vec<PdfImportReport>, String> {
    let total = file_paths.len();
    let mut reports = Vec::new();
    for (idx, path) in file_paths.into_iter().enumerate() {
        let current = idx + 1;
        match parse_single_pdf_with_timeout(Some(&app), &path, current, total).await {
            Ok(report) => reports.push(report),
            Err(e) => eprintln!("[PDF-WARN] Skipping {}: {}", path, e),
        }
        tokio::task::yield_now().await;
    }
    Ok(reports)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_compressed_pdf_extracts_real_statblock_and_rejects_empty() {
        use flate2::write::ZlibEncoder;
        use flate2::Compression;
        use std::io::Write;

        let empty_err = parse_pdf_bytes("missing.pdf", &[]).unwrap_err();
        assert!(empty_err.contains("empty (0 B)"));

        let stream_body = b"BT\n1 0 0 1 100 720 Tm (Shadow Panther) Tj\n1 0 0 1 100 704 Tm (Medium monstrosity, unaligned) Tj\n1 0 0 1 100 688 Tm (Armor Class 14) Tj\n1 0 0 1 100 672 Tm (Hit Points 33) Tj\n1 0 0 1 100 656 Tm (Challenge 2) Tj\nET";
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(stream_body).unwrap();
        let compressed = encoder.finish().unwrap();

        let mut pdf_bytes = Vec::new();
        pdf_bytes.extend_from_slice(
            b"%PDF-1.4\n1 0 obj\n<< /Length 99 /Filter /FlateDecode >>\nstream\n",
        );
        pdf_bytes.extend_from_slice(&compressed);
        pdf_bytes.extend_from_slice(b"\nendstream\nendobj\n%%EOF");

        let report = parse_pdf_bytes("monsters.pdf", &pdf_bytes).expect("parse valid pdf");
        assert_eq!(report.statblocks.len(), 1);
        assert_eq!(report.statblocks[0].name, "Shadow Panther");
        assert_eq!(report.statblocks[0].ac, 14);
        assert_eq!(report.statblocks[0].hp, 33);
        assert_eq!(report.statblocks[0].cr, "2");
    }
}
