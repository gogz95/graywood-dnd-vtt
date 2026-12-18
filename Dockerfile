# Stage 1: Build Svelte 5 / Vite frontend bundle
FROM node:22-bookworm-slim AS frontend-builder
WORKDIR /src
COPY frontend/package*.json ./frontend/
RUN npm ci --prefix frontend
COPY frontend ./frontend
RUN npm --prefix frontend run build

# Stage 2: Build headless Rust Axum server binary
FROM rust:1.85-bookworm AS rust-builder
RUN apt-get update && apt-get install -y --no-install-recommends \
    pkg-config \
    libssl-dev \
    libwebkit2gtk-4.1-dev \
    libgtk-3-dev \
    libayatana-appindicator3-dev \
    librsvg2-dev \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY src-tauri ./src-tauri
COPY --from=frontend-builder /src/frontend/dist ./frontend/dist
RUN cargo build --release --manifest-path src-tauri/Cargo.toml --bin graywood_server

# Stage 3: Minimal runtime image
FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    libwebkit2gtk-4.1-0 \
    libgtk-3-0 \
    libayatana-appindicator3-1 \
    librsvg2-2 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=rust-builder /src/src-tauri/target/release/graywood_server /usr/local/bin/graywood_server
COPY --from=frontend-builder /src/frontend/dist /app/dist

RUN mkdir -p /data/campaign /data/assets /data/plugins /data/backups /data/campaigns

ENV GRAYWOOD_HOST=0.0.0.0:4242 \
    GRAYWOOD_DATA_DIR=/data \
    GRAYWOOD_CAMPAIGN_DIR=/data/campaign \
    GRAYWOOD_DB_PATH=/data/campaign.db \
    GRAYWOOD_ASSETS_DIR=/app/dist

VOLUME ["/data"]
EXPOSE 4242

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:4242/api/health || exit 1

CMD ["/usr/local/bin/graywood_server"]
