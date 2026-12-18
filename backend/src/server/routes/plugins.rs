// src-tauri/src/server/routes/plugins.rs
// Filesystem discovery, manifest validation, zip sideloading and runtime ESM static delivery for plugins

use axum::{
    body::Body,
    extract::{Multipart, Path as AxumPath, State},
    http::{header, HeaderValue, Response, StatusCode},
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use zip::ZipArchive;

use crate::server::state::AppState;

fn default_entrypoint() -> String {
    "index.js".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default = "default_entrypoint")]
    pub entrypoint: String,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalPluginItem {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: Option<String>,
    pub entrypoint: String,
    pub script_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveredPlugin {
    pub manifest: PluginManifest,
    pub dir_name: String,
    pub code: String,
    pub folder_path: String,
}

/// Discover all plugins in the active campaign's `plugins/` directory or local `./plugins/`
pub fn scan_plugins_dir(base_dir: Option<&Path>) -> Vec<DiscoveredPlugin> {
    let mut search_paths: Vec<PathBuf> = Vec::new();

    if let Some(p) = base_dir {
        search_paths.push(p.join("plugins"));
    }
    search_paths.push(PathBuf::from("plugins"));
    search_paths.push(PathBuf::from("./campaign/plugins"));
    search_paths.push(PathBuf::from("./app_data/plugins"));

    let mut discovered = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();

    for plugins_folder in search_paths {
        if !plugins_folder.exists() {
            let _ = fs::create_dir_all(&plugins_folder);
        }

        if let Ok(entries) = fs::read_dir(&plugins_folder) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    let manifest_file = path.join("plugin.json");
                    if manifest_file.exists() {
                        if let Ok(content) = fs::read_to_string(&manifest_file) {
                            if let Ok(manifest) = serde_json::from_str::<PluginManifest>(&content) {
                                if !seen_ids.contains(&manifest.id) {
                                    let entry_path = path.join(&manifest.entrypoint);
                                    let code = fs::read_to_string(&entry_path).unwrap_or_default();
                                    seen_ids.insert(manifest.id.clone());
                                    discovered.push(DiscoveredPlugin {
                                        dir_name: path
                                            .file_name()
                                            .map(|n| n.to_string_lossy().to_string())
                                            .unwrap_or_else(|| "plugin".to_string()),
                                        manifest,
                                        code,
                                        folder_path: path.to_string_lossy().to_string(),
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    discovered
}

/// GET /api/plugins
pub async fn list_plugins_route(
    State(state): State<AppState>,
) -> Result<Json<Vec<DiscoveredPlugin>>, StatusCode> {
    let guard = state.campaign_dir.read().await;
    let base_dir = guard.as_deref();
    let plugins = scan_plugins_dir(base_dir);
    Ok(Json(plugins))
}

/// GET /api/plugins/external
/// Scans ./app_data/plugins/*/plugin.json and returns external manifests with scriptUrl.
pub async fn list_external_plugins_route() -> Json<Vec<ExternalPluginItem>> {
    let mut plugins = Vec::new();
    let plugins_dir = crate::server::resolve_data_subdir("plugins");

    if !plugins_dir.exists() {
        let _ = fs::create_dir_all(&plugins_dir);
    }

    if let Ok(entries) = fs::read_dir(&plugins_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                let manifest_file = path.join("plugin.json");
                if manifest_file.exists() {
                    if let Ok(content) = fs::read_to_string(&manifest_file) {
                        if let Ok(manifest) = serde_json::from_str::<PluginManifest>(&content) {
                            let script_url =
                                format!("/plugins/{}/{}", manifest.id, manifest.entrypoint);
                            plugins.push(ExternalPluginItem {
                                id: manifest.id,
                                name: manifest.name,
                                version: manifest.version,
                                description: manifest.description,
                                entrypoint: manifest.entrypoint,
                                script_url,
                            });
                        }
                    }
                }
            }
        }
    }

    Json(plugins)
}

/// POST /api/plugins/sideload
/// Unpacks a .zip archive containing plugin.json and index.js into ./app_data/plugins/{id}/
pub async fn sideload_plugin_route(
    mut multipart: Multipart,
) -> Result<Json<ExternalPluginItem>, (StatusCode, String)> {
    let mut zip_data: Option<Vec<u8>> = None;

    while let Ok(Some(field)) = multipart.next_field().await {
        let name = field.name().unwrap_or_default().to_string();
        if name == "file" || name == "plugin" || name == "zip" || field.file_name().is_some() {
            let data = field
                .bytes()
                .await
                .map_err(|e| (StatusCode::BAD_REQUEST, format!("Upload read error: {}", e)))?;
            zip_data = Some(data.to_vec());
            break;
        }
    }

    const MAX_PLUGIN_ZIP_ENTRIES: usize = 500;
    const MAX_PLUGIN_ENTRY_BYTES: u64 = 10 * 1024 * 1024;
    const MAX_PLUGIN_TOTAL_BYTES: u64 = 50 * 1024 * 1024;

    let bytes =
        zip_data.ok_or_else(|| (StatusCode::BAD_REQUEST, "No .zip file provided".to_string()))?;
    if (bytes.len() as u64) > MAX_PLUGIN_TOTAL_BYTES {
        return Err((
            StatusCode::PAYLOAD_TOO_LARGE,
            "Plugin archive exceeds 50 MiB limit".to_string(),
        ));
    }
    if bytes.len() < 4
        || !((bytes[0] == 0x50 && bytes[1] == 0x4B && bytes[2] == 0x03 && bytes[3] == 0x04)
            || (bytes[0] == 0x50 && bytes[1] == 0x4B && bytes[2] == 0x05 && bytes[3] == 0x06))
    {
        return Err((
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Invalid plugin archive magic bytes: expected ZIP".to_string(),
        ));
    }

    let cursor = Cursor::new(bytes);
    let mut archive = ZipArchive::new(cursor).map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            format!("Invalid zip archive: {}", e),
        )
    })?;
    if archive.len() > MAX_PLUGIN_ZIP_ENTRIES {
        return Err((
            StatusCode::BAD_REQUEST,
            "Plugin archive contains too many entries".to_string(),
        ));
    }

    let mut has_plugin_json = false;
    let mut has_index_js = false;
    let mut manifest_content = String::new();

    // 1. Validation pass: verify required files and reject traversal attacks
    for i in 0..archive.len() {
        let mut file = archive
            .by_index(i)
            .map_err(|e| (StatusCode::BAD_REQUEST, format!("Corrupt zip entry: {}", e)))?;

        let raw_name = file.name().to_string();
        if raw_name.contains("..") || raw_name.starts_with('/') || raw_name.starts_with('\\') {
            return Err((
                StatusCode::BAD_REQUEST,
                "Illegal path traversal detected in archive".to_string(),
            ));
        }

        if file.enclosed_name().is_none() {
            return Err((
                StatusCode::BAD_REQUEST,
                "Unsafe file path detected in archive".to_string(),
            ));
        }

        let normalized = raw_name.trim_start_matches("./");
        if normalized == "plugin.json" {
            has_plugin_json = true;
            file.read_to_string(&mut manifest_content).map_err(|e| {
                (
                    StatusCode::BAD_REQUEST,
                    format!("Failed reading plugin.json: {}", e),
                )
            })?;
        } else if normalized == "index.js" || normalized.ends_with("/index.js") {
            has_index_js = true;
        }
    }

    if !has_plugin_json {
        return Err((
            StatusCode::BAD_REQUEST,
            "Archive missing root plugin.json manifest".to_string(),
        ));
    }
    if !has_index_js {
        return Err((
            StatusCode::BAD_REQUEST,
            "Archive missing root index.js entrypoint".to_string(),
        ));
    }

    let manifest: PluginManifest = serde_json::from_str(&manifest_content).map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            format!("Invalid plugin.json schema: {}", e),
        )
    })?;

    let id_trimmed = manifest.id.trim();
    if id_trimmed.is_empty()
        || id_trimmed.len() > 64
        || !id_trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err((
            StatusCode::BAD_REQUEST,
            "Plugin ID must be 1-64 ASCII alphanumeric, '-' or '_' characters".to_string(),
        ));
    }

    let entry_trimmed = manifest.entrypoint.trim();
    let entry_path = Path::new(entry_trimmed);
    if entry_trimmed.is_empty()
        || entry_trimmed.contains('\\')
        || !entry_path
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)))
    {
        return Err((
            StatusCode::BAD_REQUEST,
            "Plugin entrypoint must be a safe relative path".to_string(),
        ));
    }

    // 2. Extract into resolved plugins root
    let plugins_root = crate::server::resolve_data_subdir("plugins");
    fs::create_dir_all(&plugins_root).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed creating plugins root: {}", e),
        )
    })?;
    let target_dir = plugins_root.join(id_trimmed);
    fs::create_dir_all(&target_dir).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed creating destination directory: {}", e),
        )
    })?;
    let canonical_root = plugins_root.canonicalize().map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed canonicalizing plugins root: {}", e),
        )
    })?;
    let canonical_target = target_dir.canonicalize().map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed canonicalizing plugin dir: {}", e),
        )
    })?;
    if !canonical_target.starts_with(&canonical_root) {
        return Err((
            StatusCode::BAD_REQUEST,
            "Plugin target directory escaped plugins root".to_string(),
        ));
    }

    let mut total_uncompressed: u64 = 0;
    for i in 0..archive.len() {
        let file = archive.by_index(i).map_err(|e| {
            (
                StatusCode::BAD_REQUEST,
                format!("Error reading zip entry: {}", e),
            )
        })?;

        let Some(enclosed) = file.enclosed_name().map(|p| p.to_path_buf()) else {
            return Err((
                StatusCode::BAD_REQUEST,
                "Unsafe zip entry path in plugin archive".to_string(),
            ));
        };
        let outpath = canonical_target.join(enclosed);
        if !outpath.starts_with(&canonical_target) {
            return Err((
                StatusCode::BAD_REQUEST,
                "Plugin entry escaped destination directory".to_string(),
            ));
        }

        if file.is_dir() {
            fs::create_dir_all(&outpath).map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed creating plugin subdirectory: {}", e),
                )
            })?;
        } else {
            if let Some(parent) = outpath.parent() {
                fs::create_dir_all(parent).map_err(|e| {
                    (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        format!("Failed creating parent dir: {}", e),
                    )
                })?;
                let canon_parent = parent.canonicalize().map_err(|e| {
                    (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        format!("Failed canonicalizing parent dir: {}", e),
                    )
                })?;
                if !canon_parent.starts_with(&canonical_target) {
                    return Err((
                        StatusCode::BAD_REQUEST,
                        "Plugin entry parent escaped destination directory".to_string(),
                    ));
                }
            }
            let mut outfile = fs::File::create(&outpath).map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed creating extracted file {:?}: {}", outpath, e),
                )
            })?;
            let copied = std::io::copy(&mut file.take(MAX_PLUGIN_ENTRY_BYTES + 1), &mut outfile)
                .map_err(|e| {
                    (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        format!("Failed writing extracted file {:?}: {}", outpath, e),
                    )
                })?;
            if copied > MAX_PLUGIN_ENTRY_BYTES {
                let _ = fs::remove_file(&outpath);
                return Err((
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "Plugin entry exceeds 10 MiB limit".to_string(),
                ));
            }
            total_uncompressed = total_uncompressed.saturating_add(copied);
            if total_uncompressed > MAX_PLUGIN_TOTAL_BYTES {
                let _ = fs::remove_file(&outpath);
                return Err((
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "Plugin archive exceeds 50 MiB uncompressed limit".to_string(),
                ));
            }
        }
    }

    let script_url = format!("/plugins/{}/{}", id_trimmed, entry_trimmed);
    Ok(Json(ExternalPluginItem {
        id: id_trimmed.to_string(),
        name: manifest.name,
        version: manifest.version,
        description: manifest.description,
        entrypoint: entry_trimmed.to_string(),
        script_url,
    }))
}

/// GET /plugins/*path
/// Serves external plugin ESM modules and assets from ./app_data/plugins
pub async fn serve_plugin_static(AxumPath(path): AxumPath<String>) -> Response<Body> {
    let trimmed = path.trim_start_matches(['/', '\\']);
    if trimmed.is_empty()
        || trimmed.contains("..")
        || trimmed.contains('\0')
        || trimmed.contains('\\')
        || !Path::new(trimmed)
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)))
    {
        return (StatusCode::FORBIDDEN, "Forbidden plugin path").into_response();
    }

    let plugins_root = crate::server::resolve_data_subdir("plugins");
    let file_path = plugins_root.join(trimmed);

    if file_path.exists() && file_path.is_file() {
        let Ok(canonical_root) = plugins_root.canonicalize() else {
            return (StatusCode::NOT_FOUND, "Plugin file not found").into_response();
        };
        let Ok(canonical_file) = file_path.canonicalize() else {
            return (StatusCode::NOT_FOUND, "Plugin file not found").into_response();
        };
        if !canonical_file.starts_with(&canonical_root) {
            return (StatusCode::FORBIDDEN, "Forbidden plugin path").into_response();
        }
        if let Ok(bytes) = tokio::fs::read(&canonical_file).await {
            let mime = mime_guess::from_path(&canonical_file).first_or_octet_stream();
            let content_type = HeaderValue::from_str(mime.as_ref())
                .unwrap_or_else(|_| HeaderValue::from_static("application/javascript"));
            return (
                StatusCode::OK,
                [
                    (header::CONTENT_TYPE, content_type),
                    (
                        header::ACCESS_CONTROL_ALLOW_ORIGIN,
                        HeaderValue::from_static("*"),
                    ),
                    (header::CACHE_CONTROL, HeaderValue::from_static("no-cache")),
                ],
                bytes,
            )
                .into_response();
        }
    }

    (
        StatusCode::NOT_FOUND,
        [(header::CONTENT_TYPE, HeaderValue::from_static("text/plain"))],
        "Plugin file not found",
    )
        .into_response()
}
