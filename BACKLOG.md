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
- [ ] **Sync `package-lock.json` & Playwright CI:** Resolve `npm ci` `EUSAGE` (`@types/rbush@4.0.0`, `polygon-clipping@0.15.7`, `rbush@4.0.1`, `robust-predicates@3.0.3`, `splaytree@3.2.4`, `quickselect@3.0.0`) and re-verify `ubuntu-latest` Playwright CI (run #89).
- [ ] **GitHub Actions runner resilience:** Harden CI workflow resilience around `macos-latest` capacity notices.
- [ ] **Live dual-process E2E smoke check:** Add a live Chromium + real `graywood_server` E2E smoke check covering real `/ws` and `/ws/companion` frames.

## P1 — High (Hygiene, Error Visibility & Reference Sheet)
- [ ] **Remove remaining `ALEAMOS` labels:** Neutralize `ALEAMOS COMPANION` heading in `frontend/src/routes/play/+page.svelte:973` and `5e Aleamos Character Sheet` tooltip in `frontend/src/lib/components/party/PartyRosterView.svelte:1020`.
- [ ] **Update stale SRD attribution comments:** Replace `5e-bits/5e-database` comments in `frontend/src/lib/services/combatResolution.ts:248` and `src-tauri/src/services/pdf_importer.rs:233` with `5e-bits/5e-srd-api`.
- [ ] **Surface swallowed SQLite errors:** Replace `let _ = conn.execute(...)` in `src-tauri/src/server/companion_hub.rs`, `src-tauri/src/server/routes/campaign_dir.rs`, and `src-tauri/src/server/routes/ws.rs` with explicit error logging or HTTP/WS error handling.
- [ ] **Reference sheet structural upgrade:** Structural upgrade of `vtt_architectural_references.md` (tracked as a cross-doc follow-up).

## P2 — Medium (Hardening, Ergonomics, Self-Hosting & Release)
- [ ] **Secondary frontend `catch {}` cleanup:** Replace remaining empty/comment-only `catch {}` blocks in `compendiumStore.ts`, `uiTheme.svelte.ts`, `combatResolution.ts`, `campaignStore.svelte.ts`, `chatStore.svelte.ts`, and `audioEngine.ts` with contextual `console.warn` / recovery handling.
- [ ] **Tabletop & companion ergonomics:** Add optional PPI/inch grid scaling, browser storage backup/eviction reminders, and verify PIN reconnect + `AudioContext` / Screen Wake Lock on `/play` and `/mobile`.
- [ ] **Headless Docker server hardening:** Wire `GRAYWOOD_CAMPAIGN_DIR` in `src-tauri/src/bin/graywood_server.rs`, evaluate feature-gating `tauri` in `src-tauri/Cargo.toml` so headless Docker images do not require GTK/WebKit libs, and verify `docker compose up --build` on a live Docker daemon.
- [ ] **Legacy E2E triage & release readiness:** Triage the 51 legacy theatre `tests/*.spec.ts` specs outside `test:e2e:ci` (`force: true` / `.catch(() => ...)`); verify magic-byte/schema validation consistency, `git status` cleanliness, and `CREDITS.md`/changelog entries before tagging a release.

## P3 — Low / Feature Upgrades (`MIT` / `Apache-2.0` / `ISC` Only, w/ Credit)
- [ ] **Fuzzy search:** Integrate `leeoniya/uFuzzy` search in `CommandPalette.svelte` and `CompendiumBrowser.svelte`.
- [ ] **Expanded SRD 5.1/5.2 data:** Expand `srdCompendiumSeed.json` with SRD 5.1/5.2 classes/data (`5e-bits/5e-srd-api`, `downfallx/dnd-5e-srd-markdown`).
- [ ] **Incremental addon upgrades:** Upgrade one addon at a time while preserving `?mode=barebones` isolation: `rpg-dice-roller` (`dice-roller/rpg-dice-roller`), `tabletop-hardware` (Svelte 5 + Pixels Web Bluetooth, `PixelsWebDemo` / `foundryvtt/pixels`), `calendar` (`fvtt-seasons-and-stars` / `foundryvtt-simple-calendar`), and `ai-copilot`. Keep `AGPL-3.0`/`GPL-3.0`/`TBD`/unlicensed repos strictly concept-only.

## P4 — Branch / Post-Release (Large-Scale Structural Changes)
- [ ] **Rust workspace split:** Separate `graywood-core` / `graywood-server` from `src-tauri`.
- [ ] **Unified state projection & auth layer:** Centralize server-side state projection (`stripSecretState`) and auth layer (`boardgame.io` pattern, `MIT`).
- [ ] **Versioned schema migrations:** Add versioned campaign and seed bundle schema migrations.
- [ ] **Deferred canvas/addon overhaul:** PixiJS multi-floor/fog masking and bulk migration of remaining raw `innerHTML` addon mounts.
