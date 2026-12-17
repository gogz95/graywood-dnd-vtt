# VTT Architectural References

Catalog of active open-source references (plus 1 archived entry) organized by architectural role for **Graywood VTT** (Svelte 5 Runes, TypeScript, PixiJS v8, Tauri 2 / Axum `:4242..=4252` + Vite `:5173`, SQLite / Dexie).

> **Reuse & Attribution Legend:**
> - **Adopted (w/ Credit):** Permissive (`MIT` / `Apache-2.0` / `ISC`) library, dataset, or pattern already integrated into Graywood with attribution.
> - **Eligible (`MIT` / `Apache-2.0` / `ISC`) — Candidate:** Compatible permissive reference eligible for direct code/schema/package adoption with source credit.
> - **Concept-Only (`AGPL-3.0` / `GPL-3.0` / `TBD` / Unlicensed — NO Code Copy):** Used strictly for architectural/UX comparison; never copy or port code.

---

## 1. TACTICAL CANVAS, RENDERING & VFX

| Repository | URL | Primary Role & Reuse Tier |
|---|---|---|
| `pixijs/pixijs` | https://github.com/pixijs/pixijs | WebGL 2D rendering core — **Adopted (w/ Credit)** (`MIT`, `pixi.js ^8.21.0`) |
| `Lee-Martin/Pixi-VTT` | https://github.com/Lee-Martin/Pixi-VTT | VTT Pixi architecture |
| `davidfig/pixi-viewport` | https://github.com/davidfig/pixi-viewport | Pan/zoom camera (`MIT` — Candidate) |
| `konvajs/konva` | https://github.com/konvajs/konva | Scene graph & canvas events |
| `fabricjs/fabric.js` | https://github.com/fabricjs/fabric.js | Canvas object model & SVG parsing |
| `anvaka/panzoom` | https://github.com/anvaka/panzoom | DOM/SVG pan & zoom |
| `andyaiken/dojo` | https://github.com/andyaiken/dojo | Multi-window sync |
| `doodlezucc/dungeonclub` | https://github.com/doodlezucc/dungeonclub | Drawing tools & cursors |
| `amishne/mipui` | https://github.com/amishne/mipui | Collaborative grid editor & exclusion clipping (`MIT` — Candidate) |
| `tarrasqueapp/tarrasqueapp` | https://github.com/tarrasqueapp/tarrasqueapp | Grid alignment & plugin/core org layout |
| `two-shots-later/vitruvian-vtt` | https://github.com/two-shots-later/vitruvian-vtt | Canvas layouts |
| `CheekyChinchilla/CozyVTT` | https://github.com/CheekyChinchilla/CozyVTT | Minimalist mobile companion (see `cdaters/RetroRealm-Tabletop`) |
| `cdaters/RetroRealm-Tabletop` | https://github.com/cdaters/RetroRealm-Tabletop | GM/PLAYER/SPECTATOR roles, keyed maps, calibrated display — **Concept-Only** (`AGPL-3.0`) |
| `beaurancourt/local-tabletop-map` | https://github.com/beaurancourt/local-tabletop-map | Local TV display, PPI grid calibration & fog brush (verify license before code reuse) |
| `cr-lolo/VeilCast-VTT` | https://github.com/cr-lolo/VeilCast-VTT | Dual-screen setup |
| `spuentesp/monitor_dm_system` | https://github.com/spuentesp/monitor_dm_system | DM/Player monitor sync |
| `PapiPatJr/Aure-Relics-Grid` | https://github.com/PapiPatJr/Aure-Relics-Grid | Grid overlays |
| `Khazlor/Open-VTT` | https://github.com/Khazlor/Open-VTT | Layered canvas architecture |
| `Touisse/Drag_Drop_App` | https://github.com/Touisse/Drag_Drop_App | Drag and drop collisions |
| `videojs/video.js` | https://github.com/videojs/video.js | Animated map playback (native `<video>` / PixiJS textures preferred) |
| `encounterplus/web-client` | https://github.com/encounterplus/web-client | Decoupled PixiJS ticker, `runMode=tv`, physical touch tokens (verify license) |
| `luiscastilho/dungeoneering` | https://github.com/luiscastilho/dungeoneering | Barebones local combat grid scope benchmark — **Concept-Only** (`GPL-3.0`) |
| `skyloutyr/VTT` | https://github.com/skyloutyr/VTT | 2D/3D deferred lighting concepts (C#/OpenGL) |
| `drwhut/tabletop-club` | https://github.com/drwhut/tabletop-club | Physics-based 3D tabletop environment (Godot; reference for `tactical-3d`) |
| `pixijs-userland/particle-emitter` | https://github.com/pixijs-userland/particle-emitter | Rain/Flame/Smoke particle presets (`MIT` — Candidate; check Pixi v8 compat) |
| `gambit07/fxmaster` | https://github.com/gambit07/fxmaster | Weather particles & elevation/POV suppression (Foundry module) |
| `rough-stuff/rough` | https://github.com/rough-stuff/rough | Hand-drawn ink vector aesthetic (`MIT` — Candidate) |

---

## 2. LINE OF SIGHT, LIGHTING & GEOMETRY

| Repository | URL | Primary Role & Reuse Tier |
|---|---|---|
| `sruffle/2d-visibility` | https://github.com/sruffle/2d-visibility | Radial raycasting field of view — **Adopted (w/ Credit)** (`visibility-polygon`) |
| `martindevans/Canvas-Fog-Of-War` | https://github.com/martindevans/Canvas-Fog-Of-War | Canvas fog cutouts |
| `mfogel/polygon-clipping` | https://github.com/mfogel/polygon-clipping | Boolean polygon clipping — **Adopted (w/ Credit)** (`ISC`, `polygon-clipping ^0.15.7`) |
| `w8r/martinez` | https://github.com/w8r/martinez | High-speed polygon clipping (`MIT`) |
| `Kruptein/PlanarAlly` | https://github.com/Kruptein/PlanarAlly | Dynamic lighting, doors & multi-floor balcony visibility — **Eligible (`MIT`) — Candidate** |
| `mourner/rbush` | https://github.com/mourner/rbush | 2D R-Tree spatial indexing — **Adopted (w/ Credit)** (`MIT`, `rbush ^4.0.1`) |
| `bgrins/javascript-astar` | https://github.com/bgrins/javascript-astar | 2D A* pathfinding (`MIT`) |
| `flauwekeul/honeycomb` | https://github.com/flauwekeul/honeycomb | Axial/cube hex grid math — **Eligible (`MIT`) — Candidate** |
| `madbence/node-bresenham` | https://github.com/madbence/node-bresenham | Bresenham line of sight (`MIT`) |
| `ondras/rot.js` | https://github.com/ondras/rot.js | FOV shadowcasting & procgen dungeons (`BSD-3-Clause`) |
| `grandseiken/foundryvtt-multilevel-tokens` | https://github.com/grandseiken/foundryvtt-multilevel-tokens | Multi-floor region teleport/cloning concepts |

---

## 3. D&D 5E / TTRPG RULES, SCHEMAS & COMPENDIUMS

| Repository | URL | Primary Role & Reuse Tier |
|---|---|---|
| `foundryvtt/dnd5e` | https://github.com/foundryvtt/dnd5e | 5e schema, progression & 2024 Bastion mechanics (`MIT` code; assets vary) |
| `foundryvtt/pf2e` | https://github.com/foundryvtt/pf2e | Strict TypeScript rule-element schema benchmark (`Apache-2.0`) |
| `5e-bits/5e-srd-api` | https://github.com/5e-bits/5e-srd-api | Primary SRD 5e REST/JSON data & Zod schemas (replaces archived `5e-database`) — **Adopted (w/ Credit)** (`MIT`) |
| `downfallx/dnd-5e-srd-markdown` | https://github.com/downfallx/dnd-5e-srd-markdown | Complete 2024 SRD 5.2.1 in GFM Markdown tables — **Adopted (w/ Credit)** (`MIT`) |
| `ElmiMage/encounter-builder-2024` | https://github.com/ElmiMage/encounter-builder-2024 | 2024 DMG per-character XP budgets & Minion/Boss scaling — **Eligible (`MIT`) — Candidate** |
| `avrae/avrae` | https://github.com/avrae/avrae | Combat automation & sheet sync |
| `Kreozot/dnd5e-spells` | https://github.com/Kreozot/dnd5e-spells | Spell dataset |
| `andreafra/dnd-spellbook` | https://github.com/andreafra/dnd-spellbook | Spellbook UI |
| `DovarFalcone/bag-of-holding` | https://github.com/DovarFalcone/bag-of-holding | Inventory & encumbrance |
| `manuartero/dnd-beginner-character-sheet-5e-2024` | https://github.com/manuartero/dnd-beginner-character-sheet-5e-2024 | 2024 character sheet |
| `Zero-AI-Hub/dnd5e-character-manager` | https://github.com/Zero-AI-Hub/dnd5e-character-manager | Character sheet API |
| `gabrielaraujof/char-manager-api` | https://github.com/gabrielaraujof/char-manager-api | CRUD actor state |
| `volnuttz/5.5e-companion` | https://github.com/volnuttz/5.5e-companion | 2024/5.5e revisions |
| `SpikeTheDragon40k/DaybreakBuilder` | https://github.com/SpikeTheDragon40k/DaybreakBuilder | 2024 builder/GM toolkit, 512 px token export & rest tracking |
| `ryanfp/otm.5etools-homebrew` | https://github.com/ryanfp/otm.5etools-homebrew | Homebrew schemas |
| `TheGiddyLimit/5etools-utils` | https://github.com/TheGiddyLimit/5etools-utils | Data parsing utilities |
| `kgevans3rd/byo-rulebook` | https://github.com/kgevans3rd/byo-rulebook | Rulebook presentation |
| `rodrigues-joaog/rpgSheet` | https://github.com/rodrigues-joaog/rpgSheet | Reactive sheets |
| `FernDragonborn/charnik` | https://github.com/FernDragonborn/charnik | Character builder |
| `NatsumeAoii/dnd5e-quickref` | https://github.com/NatsumeAoii/dnd5e-quickref | Rules quick-reference |
| `ironmonk33/5e-srd-api` | https://github.com/ironmonk33/5e-srd-api | Alternative Express rules API |
| `IamFlowZ/dnd-graphql` | https://github.com/IamFlowZ/dnd-graphql | GraphQL RPG schema |
| `justinritchie/dnd-rules-mcp-server` | https://github.com/justinritchie/dnd-rules-mcp-server | MCP rules server |
| `josdejong/mathjs` | https://github.com/josdejong/mathjs | Safe math formula evaluation (`Apache-2.0`) |

---

## 4. DICE, 3D ROLLING & PHYSICAL HARDWARE

| Repository | URL | Primary Role & Reuse Tier |
|---|---|---|
| `avrae/d20` | https://github.com/avrae/d20 | D20 dice parser (`MIT`) |
| `dice-roller/rpg-dice-roller` | https://github.com/dice-roller/rpg-dice-roller | Full 5e RPG dice notation engine (`kh`, `dl`, `!`, `r`) — **Eligible (`MIT`) — Candidate** |
| `fullpipe/ts-dice-math` | https://github.com/fullpipe/ts-dice-math | Dice math evaluation (`MIT`) |
| `3d-dice/dice-box` | https://github.com/3d-dice/dice-box | 3D Three.js dice roller (`MIT`) |
| `Major-Muff/teal-dice` | https://github.com/Major-Muff/teal-dice | Three.js/Cannon dice |
| `2BAD/dice` | https://github.com/2BAD/dice | Canvas 2D dice |
| `adiletbtrv/dicera` | https://github.com/adiletbtrv/dicera | Notation parser |
| `MoPaMo/open-rolls` | https://github.com/MoPaMo/open-rolls | Roll auditing |
| `atlas-vtt/atlas-dice` | https://github.com/atlas-vtt/atlas-dice | External D&D Beyond / Demiplane sheet rolling bridge — **Concept-Only** (`AGPL-3.0`) |
| `GameWithPixels/PixelsWebDemo` | https://github.com/GameWithPixels/PixelsWebDemo | Web Bluetooth demo for `@systemic-games/pixels-web-connect` — **Eligible (`MIT`) — Candidate** |
| `foundryvtt/pixels` | https://github.com/foundryvtt/pixels | Official Pixels Bluetooth dice integration — **Eligible (`MIT`) — Candidate** |

---

## 5. INGESTION, FILE PARSING & ASSETS

| Repository | URL | Primary Role & Reuse Tier |
|---|---|---|
| `hunter-read/grimoire` | https://github.com/hunter-read/grimoire | Directory crawling & asset hashing |
| `DSPaul/COMPASS` | https://github.com/DSPaul/COMPASS | TTRPG book/PDF/map resource manager (PDF metadata & folder-to-tag mapping) |
| `UniversalVTT/UniversalVTT` | https://github.com/UniversalVTT/UniversalVTT | UVTT/dd2vtt schema specification |
| `mozilla/pdf.js` | https://github.com/mozilla/pdf.js | Client-side PDF parsing & worker runtime — **Adopted (w/ Credit)** (`Apache-2.0`, `pdfjs-dist ^6.3.289`) |
| `sindresorhus/file-type` | https://github.com/sindresorhus/file-type | Magic-byte upload validation pattern — **Adopted (w/ Credit)** (`MIT` pattern) |
| `crowbartools/TokenStamp` | https://github.com/crowbartools/TokenStamp | Token rim generation |
| `RPTools/TokenTool` | https://github.com/RPTools/TokenTool | Token border mask, PSD overlays & bulk PDF image extraction — **Concept-Only** (`AGPL-3.0`) |
| `foundryvtt/foundryvtt-cli` | https://github.com/foundryvtt/foundryvtt-cli | CLI for packing/unpacking LevelDB compendium packs (`MIT`) |
| `M-ybeme/Worldbinder` | https://github.com/M-ybeme/Worldbinder | Asset tagging |

---

## 6. CAMPAIGN ATLAS, CALENDARS, TRAVEL & PROCEDURAL GENERATION

| Repository | URL | Primary Role & Reuse Tier |
|---|---|---|
| `Leaflet/Leaflet` | https://github.com/Leaflet/Leaflet | Interactive world atlas |
| `Azgaar/Fantasy-Map-Generator` | https://github.com/Azgaar/Fantasy-Map-Generator | World atlas separation (`settings → generators → data → renderer`, `MIT`) |
| `solmsted/harptos` | https://github.com/solmsted/harptos | Calendar of Harptos, tendays, festivals & moon phases |
| `rayners/fvtt-seasons-and-stars` | https://github.com/rayners/fvtt-seasons-and-stars | Modular calendar widget & JSON schema validator — **Eligible (`MIT`) — Candidate** |
| `vigoren/foundryvtt-simple-calendar` | https://github.com/vigoren/foundryvtt-simple-calendar | Intercalary days, sunrise/sunset math & recurring notes — **Eligible (`MIT`) — Candidate** |
| `halftheopposite/graph-dungeon-generator` | https://github.com/halftheopposite/graph-dungeon-generator | TypeScript graph-to-dungeon split (`MIT`) |
| `domasx2/dungeon-generator` | https://github.com/domasx2/dungeon-generator | Seeded dungeon generator (`MIT`) |
| `watabou/TownGeneratorOS` | https://github.com/watabou/TownGeneratorOS | Procedural medieval town/vector layout (Haxe, reference) |
| `tzoorlee/DM-Second-Brain` | https://github.com/tzoorlee/DM-Second-Brain | Markdown campaign wiki |
| `jfdubois/Obsidian_TTRPG_Journal` | https://github.com/jfdubois/Obsidian_TTRPG_Journal | Session logging |
| `sergekostenchuk/LLM-WIKI-RAG` | https://github.com/sergekostenchuk/LLM-WIKI-RAG | Local markdown RAG |
| `thomascgray/fantasy-content-generator` | https://github.com/thomascgray/fantasy-content-generator | Procedural generators |
| `opendnd/genetica`, `nomina`, `personae` | https://github.com/opendnd/personae | Character traits & fantasy name pipelines |
| `Tawe/NPC-generator`, `ArcaneForge` | https://github.com/Tawe/ArcaneForge | NPC & magic item generators |
| `Multarix/DnD-NPC` | https://github.com/Multarix/DnD-NPC | Statblock generator |
| `paulinadupin/the-dms-marketplace` | https://github.com/paulinadupin/the-dms-marketplace | Shop inventories |
| `alex-c-s/markov-namegen` | https://github.com/alex-c-s/markov-namegen | Markov phonetic names |
| `Renddslow/theogony` | https://github.com/Renddslow/theogony | Pantheon generation |
| `Bryan-Legend/stonetop-wiki-generator` | https://github.com/Bryan-Legend/stonetop-wiki-generator | Wiki generator |
| `benwebber/tiddlywiki-dnd` | https://github.com/benwebber/tiddlywiki-dnd | Micro-wiki |
| `jsnee/vscode-dmbinder` | https://github.com/jsnee/vscode-dmbinder | DM binder structures |
| `Cthomp7/QuestBase` | https://github.com/Cthomp7/QuestBase | Quest DAG tracking |
| `lonelog/lonelog` | https://github.com/lonelog/lonelog | Timeline trackers |
| `Tenebrie/neverkin` | https://github.com/Tenebrie/neverkin | Setting traits |
| `datashaman/fable` | https://github.com/datashaman/fable | Narrative quest hooks |

---

## 7. NETWORKING, SYNC & MULTI-DEVICE PAIRING

| Repository | URL | Primary Role & Reuse Tier |
|---|---|---|
| `boardgameio/boardgame.io` | https://github.com/boardgameio/boardgame.io | Turn/phase state & centralized per-player `playerView` secret stripping — **Eligible (`MIT`) — Candidate** |
| `yjs/yjs` | https://github.com/yjs/yjs | CRDT real-time sync (`MIT`) |
| `automerge/automerge` | https://github.com/automerge/automerge | Local-first state sync (`MIT`) |
| `peers/peerjs` / `webrtc/samples` | https://github.com/peers/peerjs | WebRTC P2P networking |
| `sjbrown/togetherness` | https://github.com/sjbrown/togetherness | CRDT + IndexedDB + Dockerized Playwright E2E — **Concept-Only** (`AGPL-3.0`) |
| `owlbear-rodeo/owlbear-rodeo-legacy` | https://github.com/owlbear-rodeo/owlbear-rodeo-legacy | Operational post-mortem (Safari 7-day IndexedDB eviction, VPN WebRTC issues) — **Concept-Only** (Non-commercial) |
| `soldair/node-qrcode` | https://github.com/soldair/node-qrcode | Local Wi-Fi QR pairing + 4-digit table PIN — **Adopted (w/ Credit)** (`MIT` pattern) |
| `IvanMathy/diecast-companion` | https://github.com/IvanMathy/diecast-companion | Companion screen mirroring |
| `brian-gates/dnd-digital-companion` | https://github.com/brian-gates/dnd-digital-companion | Mobile sheet sync |
| `jrmi/airboardgame`, `Nolat/virtual-dnd-next` | https://github.com/Nolat/virtual-dnd-next | Turn & socket room sync |
| `repeated-pleasant-games/tabletop`, `bengo501/GameMasterCompanionApp` | https://github.com/bengo501/GameMasterCompanionApp | Companion app state sync |

---

## 8. DESKTOP RUNTIME & PERSISTENCE

| Repository | URL | Primary Role & Reuse Tier |
|---|---|---|
| `tauri-apps/tauri` | https://github.com/tauri-apps/tauri | Rust desktop wrapper & IPC bridge — **Adopted (w/ Credit)** (`MIT`/`Apache-2.0`) |
| `phenomen/flc` | https://github.com/phenomen/flc | Slim Svelte + Tauri VTT & macOS WebKit WebView quirks — **Eligible (`MIT`) — Candidate** |
| `sql-js/sql.js` | https://github.com/sql-js/sql.js | SQLite Wasm offline DB (`MIT`) |
| `dexie/Dexie.js` | https://github.com/dexie/Dexie.js | IndexedDB reactive wrapper — **Adopted (w/ Credit)** (`Apache-2.0`, `dexie ^4.4.6`) |
| `leeoniya/uFuzzy` | https://github.com/leeoniya/uFuzzy | Typo-tolerant ~6 KB client fuzzy search — **Eligible (`MIT`) — Candidate** |
| `krisk/Fuse` | https://github.com/krisk/Fuse | Fuzzy search (`Apache-2.0`) |
| `chroma-core/chroma` | https://github.com/chroma-core/chroma | Local vector DB (optional vs. SQLite FTS5) |
| `remarkjs/remark` | https://github.com/remarkjs/remark | AST Markdown processor (`MIT`) |

---

## 9. UI CONTROLS, MACROS, SHORTCUTS & ONBOARDING

| Repository | URL | Primary Role & Reuse Tier |
|---|---|---|
| `immerjs/immer` | https://github.com/immerjs/immer | Immutable Undo/Redo ring-buffer pattern — **Adopted (w/ Credit)** (`MIT` pattern) |
| `taye/interact.js` | https://github.com/taye/interact.js | Draggable floating panels (`MIT`) |
| `jamiebuilds/tinykeys`, `jaywcjlove/hotkeys-js`, `ccampbell/mousetrap` | https://github.com/jamiebuilds/tinykeys | Keybinding patterns (`F9`/`Ctrl+B`, `Ctrl+K`, `Alt+B`, `Ctrl+I`, `Ctrl+J`, `F1`/`?`, `Ctrl+Shift+N/M/C/Q`) |
| `fantasycalendar/FoundryVTT-Sequencer` | https://github.com/fantasycalendar/FoundryVTT-Sequencer | Sequencing animations, FX, sounds & macros (`MIT` — Candidate) |
| `kamranahmedse/driver.js` | https://github.com/kamranahmedse/driver.js | Lightweight spotlight onboarding tours (`MIT` — Candidate) |
| `juditdidit/dm-screen`, `jaltepeter/dm-screen` | https://github.com/jaltepeter/dm-screen | Collapsible DM reference screens |
| `elymsyr/dungeon-master-tool`, `kunkristoffer/dnd-misc-tools` | https://github.com/kunkristoffer/dnd-misc-tools | Dockable utility modals |
| `TajwarSaiyeed/smart-todo`, `gillesdemey/dnd.banner`, `R-Rudolph/OmegaRPG` | https://github.com/R-Rudolph/OmegaRPG | RPG task/banner UI references |

---

## 10. COMBAT, ENCOUNTERS & INITIATIVE TRACKING

| Repository | URL | Primary Role & Reuse Tier |
|---|---|---|
| `M-ybeme/Initiative-Tracker` | https://github.com/M-ybeme/Initiative-Tracker | Initiative order tracker |
| `Gurumi-glitch/war-table-5e`, `pspeter3/monster-stadium` | https://github.com/Gurumi-glitch/war-table-5e | Multi-monster battlefield managers |
| `ivorisoutdoors/dwight-discord-bot`, `AdamxSimon/ReQuest`, `Andrea-Bertarione/Project-Dungeon` | https://github.com/AdamxSimon/ReQuest | Encounter & turn progression state machines |
| `andyed/wyrdforge`, `darthinvader/borealis` | https://github.com/andyed/wyrdforge | Action resource tracking & tactical overlays |

---

## 11. AUDIO & SOUNDSCAPES

| Repository | URL | Primary Role & Reuse Tier |
|---|---|---|
| `goldfire/howler.js` | https://github.com/goldfire/howler.js | Multi-channel audio mixer (`MIT` — Candidate) |
| `Tonejs/Tone.js` | https://github.com/Tonejs/Tone.js | Procedural sound synthesis (`MIT`) |
| `resonance-audio/resonance-audio-web-sdk` | https://github.com/resonance-audio/resonance-audio-web-sdk | 3D spatial audio (`Apache-2.0`) |
| `michaelgrosman/soundboard` | https://github.com/michaelgrosman/soundboard | Soundboard interface |
| `owlbear-rodeo/kenku-fm` | https://github.com/owlbear-rodeo/kenku-fm | Web Audio mixing + HTTP remote control API — **Concept-Only** (`GPL-3.0`) |
| `bbc/waveform-data.js` | https://github.com/bbc/waveform-data.js | Waveform rendering (`MIT`) |

---

## 12. FULL VTT ARCHITECTURES, PLUGIN SDKS, LOCAL AI & DEPLOYMENT

| Repository | URL | Primary Role & Reuse Tier |
|---|---|---|
| `atlas-vtt/atlas-vtt` | https://github.com/atlas-vtt/atlas-vtt | PixiJS v8 VTT, schema guardrails, Vitest/Playwright CI split — **Concept-Only** (`AGPL-3.0`) |
| `Lebbitheplow/open-game-master` | https://github.com/Lebbitheplow/open-game-master | Clamped local AI endpoints & prompt/tool guardrails — **Adopted (w/ Credit)** (`MIT` pattern) |
| `Gravewright/gravewright` | https://github.com/Gravewright/gravewright | Server-side GM note stripping & `.uvtt` warnings — **Concept-Only** (`GPL-3.0-only`) |
| `RPTools/maptool` | https://github.com/RPTools/maptool | Wall topology, per-token vision, projector play — **Concept-Only** (`AGPL-3.0`) |
| `samcf/ogres`, `Durtur/Dungeoneer` | https://github.com/Durtur/Dungeoneer | Self-hosted IndexedDB / 5e VTT UX — **Concept-Only** (`AGPL-3.0`) |
| `ArnoldSmith86/virtualtabletop` | https://github.com/ArnoldSmith86/virtualtabletop | Browser VTT, Docker + Nginx WS proxy (`/` + `/ws`) |
| `jaxankey/Virtual-Game-Table` | https://github.com/jaxankey/Virtual-Game-Table | `?mode=barebones` zero-addon scope benchmark — **Concept-Only** (`GPL-3.0`) |
| `Rolisteam (KDE)` | https://invent.kde.org/kde/rolisteam | Shared maps, handout push & multi-channel audio — **Concept-Only** |
| `owlbear-rodeo/sdk` | https://github.com/owlbear-rodeo/sdk | Minimal typed plugin SDK contract — **Eligible (`MIT`) — Candidate** |
| `rayners/fvtt-simple-calendar-compat` | https://github.com/rayners/foundryvtt-simple-calendar-compat | Adapter/shim boundary decoupling plugin backends |
| `VTTaleTeam/VTTale` | https://github.com/VTTaleTeam/VTTale | Hexagonal micro-kernel plugin boundary — **Concept-Only** (`TBD License`) |
| `felddy/foundryvtt-docker` | https://github.com/felddy/foundryvtt-docker | Multi-stage OCI packaging, `/data` persistent volume & `/api/health` — **Adopted (w/ Credit)** (`MIT` pattern) |
| `dungeon-revealer/dungeon-revealer` | https://github.com/dungeon-revealer/dungeon-revealer | Lean DM/PC route split & LAN mobile support (`ISC` — Candidate) |
| `hawsen-the-first/Fluxam-Graag` | https://github.com/hawsen-the-first/Fluxam-Graag | Overhead webcam CV physical-mini tracking — **Concept-Only** (Unlicensed) |

---

## ARCHIVED / SUPERSEDED REFERENCES

| Repository | URL | Status & Replacement |
|---|---|---|
| `5e-bits/5e-database` | https://github.com/5e-bits/5e-database | **Archived Oct 2, 2026** (read-only). Replaced everywhere by `5e-bits/5e-srd-api` (`MIT`, Sec. 3). Do **not** cite or target `5e-database`. |

---

## ADOPTION STATUS (GRAYWOOD VTT)

| Capability | Source Reference | License & Tier | Actual Repo Implementation |
|---|---|---|---|
| WebGL 2D canvas & raycasting | `pixijs/pixijs`, `mourner/rbush`, `mfogel/polygon-clipping`, `sruffle/2d-visibility` | `MIT` / `ISC` — Adopted | `frontend/package.json`, `TacticalCanvasContainer.svelte`, `canvasStore.svelte.ts` |
| Client PDF & IndexedDB storage | `mozilla/pdf.js`, `dexie/Dexie.js` | `Apache-2.0` — Adopted | `pdfRuleExtractor.ts`, `compendiumDb.ts`, `mapsDb.ts`, `sourceStore.ts` |
| SRD 5.1 / 5.2 seeding | `5e-bits/5e-srd-api`, `downfallx/dnd-5e-srd-markdown` | `MIT` — Adopted | `srdCompendiumSeed.json` (`67` monsters, `67` spells, `57` items), `srdSeedService.ts` |
| LAN QR pairing + 4-digit PIN | `soldair/node-qrcode` pattern | `MIT` pattern — Adopted | `frontend/src/lib/utils/qrcode.ts`, `PairingModal.svelte`, `/api/companion/*` |
| Magic-byte upload validation | `sindresorhus/file-type` pattern | `MIT` pattern — Adopted | `fileTypeMagic.ts`, `src-tauri/src/api/assets.rs` |
| Battlemat Undo/Redo history | `immerjs/immer` ring-buffer pattern | `MIT` pattern — Adopted | `undoRedoRingBuffer.ts`, `historyStore.svelte.ts` |
| Local AI guardrails | `Lebbitheplow/open-game-master` pattern | `MIT` pattern — Adopted | `llmGuardrails.ts`, `ollamaBridge.svelte.ts` |
| Docker + Nginx WS self-hosting | `felddy/foundryvtt-docker` pattern | `MIT` pattern — Adopted | `Dockerfile`, `docker-compose.yml`, `deploy/nginx/graywood.conf`, `graywood_server.rs`, `/api/health` |
| `?mode=barebones` isolation | `jaxankey/Virtual-Game-Table` benchmark | Concept-Only | `pluginHost.svelte.ts` (`0` addon/modal chunks on boot, `0` `[data-addon]` nodes) |

## CANDIDATE BACKLOG (`MIT` / `Apache-2.0` / `ISC` WITH CREDIT)

| Target Area | Candidate Reference | License | Concrete Part to Borrow |
|---|---|---|---|
| Instant fuzzy search (`Ctrl+K`, Compendium) | `leeoniya/uFuzzy` | `MIT` | Replace `.includes()` filtering in `CommandPalette.svelte` & `CompendiumBrowser.svelte` |
| Complete SRD classes & monsters | `5e-bits/5e-srd-api` | `MIT` | Add SRD classes & expand bundled `srdCompendiumSeed.json` |
| Full 5e dice notation | `dice-roller/rpg-dice-roller` | `MIT` | Support `4d6dl1`, `2d20kh1`, exploding `!`, reroll `r` in `diceEngine.ts` |
| Centralized secret state filter | `boardgameio/boardgame.io` | `MIT` | Unify `stripSecretState(snapshot, role, ownedIds)` across `ws.rs` / `companion_hub.rs` |
| Calendar & daylight schema | `fvtt-seasons-and-stars`, `foundryvtt-simple-calendar` | `MIT` | JSON calendar validation, intercalary festivals, moon phases in `plugins/calendar/` |
| Pixels Web Bluetooth smart dice | `PixelsWebDemo`, `foundryvtt/pixels` | `MIT` | Real GATT Bluetooth rolls & Svelte 5 UI in `plugins/tabletop-hardware/` |
| Multi-floor visibility & hex grid | `Kruptein/PlanarAlly`, `flauwekeul/honeycomb` | `MIT` | Floor-stack sight passthrough & axial/cube hex math in `canvasStore` / `gridCalculations.ts` |
| 2024 DMG encounter budgets & lean Docker | `encounter-builder-2024`, `owlbear-rodeo/sdk`, `phenomen/flc` | `MIT` | Optional 2024 XP budgets; typed addon SDK manifest; Cargo `tauri` feature-gate |
