use graywood_core::{
    init_database, resolve_campaign_db_path, run_server, AppState, DEFAULT_SERVER_ADDR,
};
use sha2::{Digest, Sha256};
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

fn resolve_assets_dir() -> PathBuf {
    if let Ok(env_dir) = std::env::var("GRAYWOOD_ASSETS_DIR") {
        let trimmed = env_dir.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    for candidate in [
        "/app/dist",
        "./dist",
        "../dist",
        "./frontend/dist",
        "./static",
    ] {
        let path = Path::new(candidate);
        if path.exists() {
            return path.to_path_buf();
        }
    }
    PathBuf::from("./dist")
}

fn generate_ephemeral_secret_key() -> Vec<u8> {
    let mut hasher = Sha256::new();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    hasher.update(nanos.to_le_bytes());
    hasher.update(std::process::id().to_le_bytes());
    for _ in 0..4 {
        let mut s = RandomState::new().build_hasher();
        s.write_u128(nanos);
        hasher.update(s.finish().to_le_bytes());
    }
    hasher.finalize().to_vec()
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    println!("Starting Graywood VTT Headless Server...");

    let db_path = resolve_campaign_db_path();
    if let Some(parent) = db_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }

    let conn = init_database(&db_path)?;
    println!("Database initialized and migrated at: {:?}", db_path);

    let assets_dir = resolve_assets_dir();
    println!("Serving static client assets from: {:?}", assets_dir);

    let secret_key = match std::env::var("GRAYWOOD_SECRET_KEY") {
        Ok(val)
            if val.trim().len() >= 16
                && val.trim() != "graywood-selfhost-change-me-key"
                && val.trim() != "graywood_vtt_dm_workstation_secret_key_9876543210" =>
        {
            val.into_bytes()
        }
        _ => {
            eprintln!(
                "[WARN] GRAYWOOD_SECRET_KEY unset, weak, or < 16 bytes; generating ephemeral per-process HMAC key."
            );
            generate_ephemeral_secret_key()
        }
    };

    let bind_addr = std::env::var("GRAYWOOD_HOST")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_SERVER_ADDR.to_string());

    let app_state = AppState::new(conn, secret_key, assets_dir);

    if let Some(camp_path) = std::env::var("GRAYWOOD_CAMPAIGN_DIR")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var("GRAYWOOD_DATA_DIR")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|d| PathBuf::from(d).join("campaign"))
        })
    {
        std::fs::create_dir_all(&camp_path)?;
        *app_state.campaign_dir.write().await = Some(camp_path.clone());
        println!("Mounted campaign directory at: {:?}", camp_path);
    }

    run_server(app_state, &bind_addr).await?;
    Ok(())
}
