# Graywood VTT — Active Backlog

## Completed Roadmap (Items 1–8)
- [x] **Batch 1–3 & Item 1 (P0 Stabilization & Wizard Step 2):** Fixed F9 projector curtain loop & empty-combat banner, sidebar plugin tab self-closing & icon mapping, toolbar/hotbar overlap, header Encounters/Lore routing, `/portal` 4-digit PIN auth, `CommandPalette` fixes, modal stacking/`Escape`, `/api/*` JSON 404s, dynamic port discovery (`4242..=4252`, Vite `:5173`), and Setup Wizard Step 2 directory scaffolding (`7` subdirectories + SRD seeding).
- [x] **Item 2 (WebSocket & Companion Sync):** Aligned `STATE_SNAPSHOT` SQLite queries (`scenes`, `scene_tokens`), added `AUTH_SUCCESS` / `AUTH_FAILURE` responses, and wired `/ws/companion` `UpdateHp` and `CharacterSync`.
- [x] **Item 3 (Persistence, Compendium, Map Importer & Hygiene):** Fixed `Equipment & Items` routing, aligned `campaignPersistence.ts` with `vtt_battlemat_state`, wired `map-importers` into active `mapsDb.tacticalMaps`, and removed tracked `frontend_dump.md` and `frontend/dist/` artifacts.
- [x] **Item 4 (PDF Ingestion & Parsing Rework):** Hardened missing/0 B `.SOURCE` errors, multi-column & large-PDF extraction (`pdf_importer.rs`, `pdfRuleExtractor.ts`), 5e statblock recognition, and batch queue isolation.
- [x] **Item 5 (Reference-Backed Upgrades):** Expanded SRD seed baseline (`67` monsters, `67` spells, `57` items), added battlemat Undo/Redo ring buffer (`historyStore.svelte.ts`), QR + PIN pairing (`qrcode.ts`, `PairingModal.svelte`), magic-byte upload validation (`fileTypeMagic.ts`, `api/assets.rs`), and `combat-automation` / `ai-copilot` upgrades.
- [x] **Item 6 (Secondary Modals, Lore Decoupling & Sanitization):** Interactive `GridCalibrationModal` 2-point picker, `MerchantShopModal` & `QuestTrackerModal` persistence/rewards, eliminated all `alert()`/`confirm()`/`prompt()` calls (`0` remaining), decoupled custom lore (`vtt_enable_custom_lore`, default `false` and `false` in `?mode=barebones`), unified HTML/URL sanitization (`htmlSanitizer.ts`), and added Rust dice/lore input validation (`companion_hub.rs`, `lore.rs`).
- [x] **Item 7 (Svelte 5 Runes, Hygiene & Docs Sync):** Migrated remaining `svelte/store` modules to Svelte 5 runes (`runeStore.svelte.ts`, `SVELTE_STORE_IMPORTS=0`), deleted 14 zero-reference dead files, replaced critical silent `catch {}` blocks with `console.warn`, lazy-loaded 10 heavy modals/views in `+page.svelte` (`index-*.js` reduced `728.4 KB → 588.3 KB`), and synced docs/rules with runtime ports (`4242..=4252`, Vite `:5173`), routes, and hotkeys (`F9`/`Ctrl+B`, `Ctrl+K`, `Alt+B`, `Ctrl+I`, `Ctrl+J`, `F1`/`?`, `Ctrl+Shift+N/M/C/Q`).
- [x] **Item 8 (Self-Hosting, CI & Non-Theatre Tests):** Added headless `graywood_server.rs` binary + `GET /api/health`, multi-stage `Dockerfile`, `docker-compose.yml` (`graywood_data:/data`), `deploy/nginx/graywood.conf` WebSocket proxy, resolved all 9 Clippy `-D warnings` errors, hardened `.github/workflows/ci.yml` (`tsc`, Vitest, Cargo fmt/check/clippy/test, `test:e2e:ci`), and replaced theatre E2E tests (`e2e_input_security.spec.ts`, `e2e_combat_tracker.spec.ts`; retired `e2e_full_audit.spec.ts`).

---

## P0 — Critical (CI & Baseline)
- [ ] **Sync `package-lock.json` & Playwright CI:** Root (`72ab0c45`) and frontend (`347d1858`) lockfiles synced and verified locally (`npm ci`, `npm ci --prefix frontend`, `test:e2e:ci`); awaiting remote `ubuntu-latest` GitHub Actions Playwright CI confirmation.
- [ ] **GitHub Actions runner resilience:** Harden CI workflow resilience around `macos-latest` capacity notices.
- [ ] **Live dual-process E2E smoke check:** Add a live Chromium + real `graywood_server` E2E smoke check covering real `/ws` and `/ws/companion` frames.

## P1 — High (Hygiene, Error Visibility & Reference Sheet)
- [x] **Remove remaining `ALEAMOS` labels:** Neutralized `ALEAMOS COMPANION` heading and labels in `frontend/src/routes/play/+page.svelte` and `5e Aleamos Character Sheet` tooltip/labels in `frontend/src/lib/components/party/PartyRosterView.svelte` (`347d1858`).
- [x] **Update stale SRD attribution comments:** Replaced `5e-bits/5e-database` comments in `frontend/src/lib/services/combatResolution.ts` and `src-tauri/src/services/pdf_importer.rs` with `5e-bits/5e-srd-api` (noting `5e-database` archived Oct 2, 2026) (`347d1858`).
- [x] **Surface swallowed SQLite errors:** Replaced `let _ = conn.execute(...)` in `src-tauri/src/server/companion_hub.rs`, `src-tauri/src/server/routes/campaign_dir.rs`, and `src-tauri/src/server/routes/ws.rs` with explicit error logging or HTTP/JSON error handling (`347d1858`).
- [x] **Reference sheet structural upgrade:** Structural upgrade of `VTT_ARCHITECTURAL_REFERENCES.md` completed with standardized license/reuse tiers, status, target, and action columns (`fef3271a`).

## P2 — Medium (Hardening, Ergonomics, Self-Hosting & Release)
- [ ] **Secondary frontend `catch {}` cleanup:** Replace remaining empty/comment-only `catch {}` blocks in `compendiumStore.ts`, `uiTheme.svelte.ts`, `combatResolution.ts`, `campaignStore.svelte.ts`, `chatStore.svelte.ts`, and `audioEngine.ts` with contextual `console.warn` / recovery handling.
- [ ] **Checkpointed, resumable PDF-to-VTT compilation:** Support slow/thorough first-time compile with bounded page windows + overlap, 2-column reconstruction, `needs_ocr` tagging, staged `pack.manifest.json` + `entities.jsonl` + FTS5 review gate, queue error retention + `taskId` correlation + timeouts, and native statblock extraction wiring.
- [ ] **SFX libraries & soundboard mapping:** Add SFX catalog indexing, JSON pad presets, a single Web Audio bus with user-gesture unlock and ducking, and WebSocket sync.
- [ ] **Battlemap formats & rendering:** Support static raster, animated video + GPU disposal, tiled/modular maps, UVTT/vector walls & lighting, multi-floor/fog masks, optional PPI/inch grid calibration, and browser storage backup/eviction reminders.
- [ ] **Text & visibility layers:** Add canvas labels/pins, handouts, and callouts with `dm` / `players` / `shared-on-reveal` visibility controls and LOD culling.
- [ ] **Companion, self-hosting & release checks:** Verify PIN reconnect and `AudioContext` / Screen Wake Lock on `/play` and `/mobile`; wire `GRAYWOOD_CAMPAIGN_DIR` in `src-tauri/src/bin/graywood_server.rs`, evaluate feature-gating `tauri` in `src-tauri/Cargo.toml`, and verify `docker compose up --build` on a live Docker daemon; triage the 51 legacy theatre `tests/*.spec.ts` specs outside `test:e2e:ci` (`force: true` / `.catch(() => ...)`); verify magic-byte/schema validation consistency, `git status` cleanliness, and `CREDITS.md`/changelog entries before tagging a release.

## P3 — Low / Feature Upgrades (`MIT` / `Apache-2.0` / `ISC` Only, w/ Credit)
- [ ] **Fuzzy search:** Integrate `leeoniya/uFuzzy` search in `CommandPalette.svelte` and `CompendiumBrowser.svelte`.
- [ ] **Expanded SRD 5.1/5.2 data:** Expand `srdCompendiumSeed.json` with SRD 5.1/5.2 classes/data (`5e-bits/5e-srd-api`, `downfallx/dnd-5e-srd-markdown`).
- [ ] **Incremental addon upgrades:** Upgrade one addon at a time while preserving `?mode=barebones` isolation: `rpg-dice-roller` (`dice-roller/rpg-dice-roller`), `tabletop-hardware` (Svelte 5 + Pixels Web Bluetooth, `PixelsWebDemo` / `foundryvtt/pixels`), `calendar` (`fvtt-seasons-and-stars` / `foundryvtt-simple-calendar`), and `ai-copilot`. Keep `AGPL-3.0`/`GPL-3.0`/`TBD`/unlicensed repos strictly concept-only.

## P4 — Branch / Post-Release (Large-Scale Structural Changes)
- [ ] **Rust workspace split:** Separate `graywood-core` / `graywood-server` from `src-tauri`.
- [ ] **Unified state projection & auth layer:** Centralize server-side state projection (`stripSecretState`) and auth layer (`boardgame.io` pattern, `MIT`).
- [ ] **Versioned schema migrations:** Add versioned campaign and seed bundle schema migrations.
- [ ] **Deferred canvas/addon overhaul:** PixiJS multi-floor/fog masking and bulk migration of remaining raw `innerHTML` addon mounts.
