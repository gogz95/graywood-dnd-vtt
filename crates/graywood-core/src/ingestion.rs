// src-tauri/src/ingestion.rs
// High-performance Native Ingestion Engine for .dd2vtt / .uvtt Universal VTT Battlemaps
// Parses resolution, grid scale, line-of-sight walls, portals/doors, and point lights.

use crate::services::workspace_manager;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct WallColliderPayload {
    pub id: String,
    pub x1: f64,
    pub y1: f64,
    pub x2: f64,
    pub y2: f64,
    pub blocks_light: Option<bool>,
    pub blocks_movement: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SaveMapVectorRequest {
    pub map_id: String,
    pub name: String,
    pub grid_size: u32,
    pub walls: Vec<WallColliderPayload>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct IngestScanEntry {
    pub name: String,
    pub relative_path: String,
    pub full_path: String,
    pub category: String,
    pub extension: String,
    pub size_bytes: u64,
    pub mime_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid_size: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct IngestScanResult {
    pub root_path: String,
    pub total_files: usize,
    pub total_bytes: u64,
    pub entries: Vec<IngestScanEntry>,
}

fn debug_timestamp() -> String {
    let now = SystemTime::now();
    let duration = now.duration_since(UNIX_EPOCH).unwrap_or_default();
    format!("{}.{:03}s", duration.as_secs(), duration.subsec_millis())
}

fn extract_dimensions_and_content(
    path: &Path,
    ext: &str,
) -> (Option<u32>, Option<u32>, Option<u32>, Option<String>) {
    use std::io::Read;

    match ext {
        "png" => {
            if let Ok(mut f) = std::fs::File::open(path) {
                let mut buf = [0u8; 32];
                if let Ok(n) = f.read(&mut buf) {
                    if n >= 24 && &buf[0..8] == b"\x89PNG\r\n\x1a\n" {
                        let w = u32::from_be_bytes([buf[16], buf[17], buf[18], buf[19]]);
                        let h = u32::from_be_bytes([buf[20], buf[21], buf[22], buf[23]]);
                        return (Some(w), Some(h), None, None);
                    }
                }
            }
            (None, None, None, None)
        }
        "jpg" | "jpeg" => {
            if let Ok(mut f) = std::fs::File::open(path) {
                let mut buf = vec![0u8; 65536];
                if let Ok(n) = f.read(&mut buf) {
                    let buf = &buf[..n];
                    if buf.len() > 4 && buf[0] == 0xFF && buf[1] == 0xD8 {
                        let mut i = 2;
                        while i + 9 < buf.len() {
                            if buf[i] != 0xFF {
                                i += 1;
                                continue;
                            }
                            let marker = buf[i + 1];
                            if marker == 0xC0 || marker == 0xC1 || marker == 0xC2 {
                                let h = u16::from_be_bytes([buf[i + 5], buf[i + 6]]) as u32;
                                let w = u16::from_be_bytes([buf[i + 7], buf[i + 8]]) as u32;
                                return (Some(w), Some(h), None, None);
                            }
                            if marker == 0xD9 || marker == 0xDA {
                                break;
                            }
                            if i + 4 > buf.len() {
                                break;
                            }
                            let len = u16::from_be_bytes([buf[i + 2], buf[i + 3]]) as usize;
                            i += 2 + len;
                        }
                    }
                }
            }
            (None, None, None, None)
        }
        "webp" => {
            if let Ok(mut f) = std::fs::File::open(path) {
                let mut buf = [0u8; 64];
                if let Ok(n) = f.read(&mut buf) {
                    let buf = &buf[..n];
                    if buf.len() >= 30 && &buf[0..4] == b"RIFF" && &buf[8..12] == b"WEBP" {
                        if &buf[12..16] == b"VP8X" && buf.len() >= 30 {
                            let w = 1
                                + (buf[24] as u32
                                    | ((buf[25] as u32) << 8)
                                    | ((buf[26] as u32) << 16));
                            let h = 1
                                + (buf[27] as u32
                                    | ((buf[28] as u32) << 8)
                                    | ((buf[29] as u32) << 16));
                            return (Some(w), Some(h), None, None);
                        } else if &buf[12..16] == b"VP8 " && buf.len() >= 30 {
                            let w = (u16::from_le_bytes([buf[26], buf[27]]) & 0x3FFF) as u32;
                            let h = (u16::from_le_bytes([buf[28], buf[29]]) & 0x3FFF) as u32;
                            return (Some(w), Some(h), None, None);
                        } else if &buf[12..16] == b"VP8L" && buf.len() >= 25 {
                            let b0 = buf[21] as u32;
                            let b1 = buf[22] as u32;
                            let b2 = buf[23] as u32;
                            let b3 = buf[24] as u32;
                            let w = 1 + (((b1 & 0x3F) << 8) | b0);
                            let h = 1 + (((b3 & 0x0F) << 10) | (b2 << 2) | ((b1 & 0xC0) >> 6));
                            return (Some(w), Some(h), None, None);
                        }
                    }
                }
            }
            (None, None, None, None)
        }
        "dd2vtt" | "uvtt" => {
            if let Ok(meta) = std::fs::metadata(path) {
                if meta.len() <= 10 * 1024 * 1024 {
                    if let Ok(text) = std::fs::read_to_string(path) {
                        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) {
                            let ppg = val
                                .pointer("/resolution/pixels_per_grid")
                                .and_then(|v| v.as_u64())
                                .map(|p| p as u32);
                            let gx = val
                                .pointer("/resolution/map_size/x")
                                .and_then(|v| v.as_f64());
                            let gy = val
                                .pointer("/resolution/map_size/y")
                                .and_then(|v| v.as_f64());
                            let (w, h) = match (gx, gy, ppg) {
                                (Some(x), Some(y), Some(p)) => (
                                    Some((x * p as f64).round() as u32),
                                    Some((y * p as f64).round() as u32),
                                ),
                                (Some(x), Some(y), None) => {
                                    (Some(x.round() as u32), Some(y.round() as u32))
                                }
                                _ => (None, None),
                            };
                            return (w, h, ppg, Some(text));
                        }
                        return (None, None, None, Some(text));
                    }
                }
            }
            (None, None, None, None)
        }
        "md" | "txt" | "json" | "ds" => {
            if let Ok(meta) = std::fs::metadata(path) {
                if meta.len() <= 5 * 1024 * 1024 {
                    if let Ok(text) = std::fs::read_to_string(path) {
                        return (None, None, None, Some(text));
                    }
                }
            }
            (None, None, None, None)
        }
        _ => (None, None, None, None),
    }
}

/// Categorizes a file path using folder topology or extension/MIME inspection.
pub fn classify_ingest_file(rel_path: &Path, ext: &str, mime: &str) -> String {
    let rel_str = rel_path.to_string_lossy().to_lowercase();

    if rel_str.contains("source material")
        || rel_str.contains("sources")
        || rel_str.contains("source")
    {
        return "source".to_string();
    }
    if rel_str.contains("image") || rel_str.contains("maps") || rel_str.contains("tokens") {
        return "image".to_string();
    }
    if rel_str.contains("audio") || rel_str.contains("sounds") || rel_str.contains("music") {
        return "audio".to_string();
    }
    if rel_str.contains("video") || rel_str.contains("videos") {
        return "video".to_string();
    }

    match ext {
        "md" | "txt" | "json" | "jsonl" | "csv" | "tsv" | "zip" | "ds" | "pdf" => {
            "source".to_string()
        }
        "png" | "jpg" | "jpeg" | "webp" | "dd2vtt" | "uvtt" | "geojson" => "image".to_string(),
        "ogg" | "mp3" | "wav" | "flac" | "m4a" => "audio".to_string(),
        "mp4" | "webm" => "video".to_string(),
        _ => {
            if mime.starts_with("video/") {
                "video".to_string()
            } else if mime.starts_with("audio/") {
                "audio".to_string()
            } else if mime.starts_with("image/") {
                "image".to_string()
            } else {
                "source".to_string()
            }
        }
    }
}

/// Recursively scans a resolved directory using bounded WalkDir traversal on `spawn_blocking`.
pub async fn scan_ingest_path_core(folder_path: &Path) -> Result<IngestScanResult, String> {
    if !folder_path.exists() {
        let err_msg = format!("Directory does not exist: {:?}", folder_path);
        eprintln!(
            "[INGEST-DEBUG] [{}] Phase 1 Error: {}",
            debug_timestamp(),
            err_msg
        );
        return Err(err_msg);
    }

    let scan_root = folder_path.to_path_buf();
    let result = tokio::task::spawn_blocking(move || {
        let start_time = std::time::Instant::now();
        let mut entries = Vec::new();
        let mut total_bytes: u64 = 0;
        let mut crawled_count: usize = 0;

        let walker = walkdir::WalkDir::new(&scan_root)
            .follow_links(false)
            .max_depth(15)
            .into_iter()
            .filter_entry(|e| {
                let name = e.file_name().to_string_lossy();
                !workspace_manager::should_skip_crawler_dir(&name)
            });

        for entry in walker.filter_map(|e| e.ok()) {
            if entry.file_type().is_file() {
                let path = entry.path();
                let ext = path
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_lowercase();

                if !workspace_manager::is_allowed_crawler_file(path, &ext) {
                    continue;
                }

                crawled_count += 1;
                let file_name = entry.file_name().to_string_lossy().to_string();

                let metadata = entry.metadata().ok();
                let size_bytes = metadata.map(|m| m.len()).unwrap_or(0);
                let mime = mime_guess::from_path(path)
                    .first_or_octet_stream()
                    .to_string();

                let rel_path = path
                    .strip_prefix(&scan_root)
                    .unwrap_or(path)
                    .to_string_lossy()
                    .replace('\\', "/");

                let category = classify_ingest_file(Path::new(&rel_path), &ext, &mime);
                let (width, height, grid_size, content) =
                    extract_dimensions_and_content(path, &ext);

                total_bytes += size_bytes;
                entries.push(IngestScanEntry {
                    name: file_name,
                    relative_path: rel_path.clone(),
                    full_path: path.to_string_lossy().to_string(),
                    category,
                    extension: ext,
                    size_bytes,
                    mime_type: mime,
                    width,
                    height,
                    grid_size,
                    content,
                });

                if crawled_count.is_multiple_of(100) {
                    eprintln!(
                        "[INGEST-DEBUG] [{}] Phase 3: Crawled {} files so far (latest: {})",
                        debug_timestamp(),
                        crawled_count,
                        rel_path
                    );
                }
            }
        }

        eprintln!(
            "[INGEST-DEBUG] [{}] Phase 4: Crawl finished in {:?}. Total files: {}, Total size: {} bytes",
            debug_timestamp(),
            start_time.elapsed(),
            entries.len(),
            total_bytes
        );

        IngestScanResult {
            root_path: scan_root.to_string_lossy().to_string(),
            total_files: entries.len(),
            total_bytes,
            entries,
        }
    })
    .await
    .map_err(|e| format!("Ingestion task panicked or failed: {}", e))?;

    Ok(result)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UvttPoint {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UvttResolution {
    pub pixels_per_grid: Option<u32>,
    pub map_origin: Option<UvttPoint>,
    pub map_size: Option<UvttPoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UvttPortal {
    pub position: Option<UvttPoint>,
    pub bounds: Vec<UvttPoint>,
    pub closed: Option<bool>,
    pub freestanding: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UvttLight {
    pub position: UvttPoint,
    pub range: f64,
    pub intensity: f64,
    pub color: Option<String>,
    pub shadows: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UvttPayload {
    pub format: Option<f64>,
    pub resolution: Option<UvttResolution>,
    #[serde(default)]
    pub line_of_sight: Vec<Vec<UvttPoint>>,
    #[serde(default)]
    pub portals: Vec<UvttPortal>,
    #[serde(default)]
    pub lights: Vec<UvttLight>,
    pub image: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedUvttLight {
    pub x: f64,
    pub y: f64,
    pub range_px: f64,
    pub intensity: f64,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedUvttMap {
    pub grid_size: u32,
    pub walls: Vec<WallColliderPayload>,
    pub lights: Vec<ParsedUvttLight>,
    pub portals_count: usize,
    pub walls_count: usize,
}

/// Parses raw UVTT JSON string into structured geometry and colliders.
pub fn parse_uvtt_map_geometry(raw_json: &str) -> Result<ParsedUvttMap, String> {
    let payload: UvttPayload =
        serde_json::from_str(raw_json).map_err(|e| format!("Failed to parse UVTT JSON: {}", e))?;

    let grid_size = payload
        .resolution
        .as_ref()
        .and_then(|r| r.pixels_per_grid)
        .unwrap_or(70);

    let scale = grid_size as f64;
    let mut walls: Vec<WallColliderPayload> = Vec::new();
    let mut wall_idx = 0;

    // 1. Line-of-sight walls (polylines)
    for poly in &payload.line_of_sight {
        for window in poly.windows(2) {
            let p1 = &window[0];
            let p2 = &window[1];
            wall_idx += 1;
            walls.push(WallColliderPayload {
                id: format!("uvtt-wall-{}", wall_idx),
                x1: p1.x * scale,
                y1: p1.y * scale,
                x2: p2.x * scale,
                y2: p2.y * scale,
                blocks_light: Some(true),
                blocks_movement: Some(true),
            });
        }
    }
    let los_walls_count = walls.len();

    // 2. Portals / Doors
    let portals_count = payload.portals.len();
    for (i, portal) in payload.portals.iter().enumerate() {
        if portal.bounds.len() >= 2 {
            let p1 = &portal.bounds[0];
            let p2 = &portal.bounds[1];
            let is_closed = portal.closed.unwrap_or(true);
            walls.push(WallColliderPayload {
                id: format!("uvtt-door-{}", i + 1),
                x1: p1.x * scale,
                y1: p1.y * scale,
                x2: p2.x * scale,
                y2: p2.y * scale,
                blocks_light: Some(is_closed),
                blocks_movement: Some(is_closed),
            });
        }
    }

    // 3. Ambient Point Lights
    let mut lights = Vec::new();
    for light in payload.lights {
        lights.push(ParsedUvttLight {
            x: light.position.x * scale,
            y: light.position.y * scale,
            range_px: light.range * scale,
            intensity: light.intensity,
            color: light.color.unwrap_or_else(|| "#ffaa44".to_string()),
        });
    }

    Ok(ParsedUvttMap {
        grid_size,
        walls,
        lights,
        portals_count,
        walls_count: los_walls_count,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_uvtt_map_geometry_stress() {
        // Construct 50+ line-of-sight walls, 4 portals, 6 lights
        let mut los = Vec::new();
        for i in 0..52 {
            los.push(vec![
                UvttPoint {
                    x: i as f64,
                    y: 0.0,
                },
                UvttPoint {
                    x: (i + 1) as f64,
                    y: 1.0,
                },
            ]);
        }

        let mut portals = Vec::new();
        for i in 0..4 {
            portals.push(UvttPortal {
                position: Some(UvttPoint {
                    x: i as f64,
                    y: 5.0,
                }),
                bounds: vec![
                    UvttPoint {
                        x: i as f64,
                        y: 4.5,
                    },
                    UvttPoint {
                        x: i as f64,
                        y: 5.5,
                    },
                ],
                closed: Some(i % 2 == 0),
                freestanding: Some(false),
            });
        }

        let mut lights = Vec::new();
        for i in 0..6 {
            lights.push(UvttLight {
                position: UvttPoint {
                    x: (i * 5) as f64,
                    y: 10.0,
                },
                range: 15.0,
                intensity: 0.85,
                color: Some("#ff9933".to_string()),
                shadows: Some(true),
            });
        }

        let payload = UvttPayload {
            format: Some(0.2),
            resolution: Some(UvttResolution {
                pixels_per_grid: Some(100),
                map_origin: Some(UvttPoint { x: 0.0, y: 0.0 }),
                map_size: Some(UvttPoint { x: 60.0, y: 40.0 }),
            }),
            line_of_sight: los,
            portals,
            lights,
            image: None,
        };

        let raw_json = serde_json::to_string(&payload).expect("Failed to serialize test payload");
        let parsed = parse_uvtt_map_geometry(&raw_json).expect("Failed to parse test UVTT");

        assert_eq!(parsed.grid_size, 100);
        assert_eq!(parsed.walls_count, 52);
        assert_eq!(parsed.portals_count, 4);
        assert_eq!(parsed.walls.len(), 56); // 52 walls + 4 doors
        assert_eq!(parsed.lights.len(), 6);

        for light in &parsed.lights {
            assert!(light.intensity > 0.0);
            assert!(light.range_px > 0.0);
        }
    }
}
