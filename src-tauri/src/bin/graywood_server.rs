use graywood_vtt_lib::{
    init_database, resolve_campaign_db_path, run_server, AppState, DEFAULT_SERVER_ADDR,
};
use std::path::{Path, PathBuf};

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
        Ok(val) if val.trim().len() >= 16 => val.into_bytes(),
        _ => {
            eprintln!(
                "[WARN] GRAYWOOD_SECRET_KEY unset or < 16 bytes; using default development HMAC key."
            );
            b"graywood_vtt_dm_workstation_secret_key_9876543210".to_vec()
        }
    };

    let bind_addr = std::env::var("GRAYWOOD_HOST")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_SERVER_ADDR.to_string());

    let app_state = AppState::new(conn, secret_key, assets_dir);
    run_server(app_state, &bind_addr).await?;
    Ok(())
}
