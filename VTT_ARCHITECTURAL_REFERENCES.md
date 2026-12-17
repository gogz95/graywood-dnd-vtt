# VTT Architectural References

This document catalogs **177 active open-source repositories** (plus 1 archived/superseded entry) organized by architectural role for a local-first, modular Virtual Tabletop (VTT) application (Graywood VTT).

> **Licensing note:** Copyleft (`AGPL-3.0`, `GPL-3.0`), non-commercial, `TBD`, and unlicensed repositories are included strictly as **architectural/concept references**—verify license terms before reusing code.

---

## 1. TACTICAL CANVAS, RENDERING & VFX

| Repository | URL | Primary Role |
|------------|-----|--------------|
| pixijs/pixijs | https://github.com/pixijs/pixijs | WebGL 2D rendering core |
| Lee-Martin/Pixi-VTT | https://github.com/Lee-Martin/Pixi-VTT | VTT Pixi architecture |
| davidfig/pixi-viewport | https://github.com/davidfig/pixi-viewport | Pan/zoom camera |
| konvajs/konva | https://github.com/konvajs/konva | Scene graph & canvas events |
| fabricjs/fabric.js | https://github.com/fabricjs/fabric.js | Canvas object model & SVG parsing |
| anvaka/panzoom | https://github.com/anvaka/panzoom | DOM/SVG pan & zoom |
| andyaiken/dojo | https://github.com/andyaiken/dojo | Multi-window sync |
| doodlezucc/dungeonclub | https://github.com/doodlezucc/dungeonclub | Drawing tools & cursors |
| amishne/mipui | https://github.com/amishne/mipui | Zero-signup collaborative grid map editor & exclusion-only mask/clipping (`MIT`) |
| tarrasqueapp/tarrasqueapp | https://github.com/tarrasqueapp/tarrasqueapp | Grid alignment & plugin/core org layout |
| two-shots-later/vitruvian-vtt | https://github.com/two-shots-later/vitruvian-vtt | Canvas layouts |
| CheekyChinchilla/CozyVTT | https://github.com/CheekyChinchilla/CozyVTT | Minimalist mobile companion (see active fork `cdaters/RetroRealm-Tabletop`) |
| cdaters/RetroRealm-Tabletop | https://github.com/cdaters/RetroRealm-Tabletop | Active 2026 CozyVTT fork: GM/PLAYER/SPECTATOR roles, keyed maps, calibrated display (`AGPL-3.0`; pairs with `cozyvtt-mcp`) |
| beaurancourt/local-tabletop-map | https://github.com/beaurancourt/local-tabletop-map | Offline local display, grid calibration (`Shift+G`/`Shift+IJKL`, PPI scaling), fog brush, `cartographer-views` bundles |
| cr-lolo/VeilCast-VTT | https://github.com/cr-lolo/VeilCast-VTT | Dual-screen setup |
| spuentesp/monitor_dm_system | https://github.com/spuentesp/monitor_dm_system | DM/Player monitor sync |
| PapiPatJr/Aure-Relics-Grid | https://github.com/PapiPatJr/Aure-Relics-Grid | Grid overlays |
| Khazlor/Open-VTT | https://github.com/Khazlor/Open-VTT | Layered canvas architecture |
| Touisse/Drag_Drop_App | https://github.com/Touisse/Drag_Drop_App | Drag and drop collisions |
| videojs/video.js | https://github.com/videojs/video.js | Animated map playback (note: native `<video>` / PixiJS video textures are leaner for local `.mp4`/`.webm` maps) |
| encounterplus/web-client | https://github.com/encounterplus/web-client | Decoupled PixiJS ticker, `runMode=tv`, physical touch-token `TrackedObjectsContainer` (verify license) |
| luiscastilho/dungeoneering | https://github.com/luiscastilho/dungeoneering | Barebones scope-discipline benchmark for slim local combat grids (`GPL-3.0`, inactive ~2024) |
| skyloutyr/VTT | https://github.com/skyloutyr/VTT | 2D/3D deferred lighting & shader-graph ideas (C#/OpenGL, optional) |
| drwhut/tabletop-club | https://github.com/drwhut/tabletop-club | Physics-based 3D tabletop environment (Godot; optional reference for `tactical-3d`) |
| pixijs-userland/particle-emitter | https://github.com/pixijs-userland/particle-emitter | Rain/Flame/Smoke particle presets (`MIT`; check PixiJS v8 compatibility before adopting) |
| gambit07/fxmaster | https://github.com/gambit07/fxmaster | Weather particles, lightning/color filters, elevation/POV weather suppression (Foundry module) |
| rough-stuff/rough | https://github.com/rough-stuff/rough | Hand-drawn ink aesthetic for vector/procedural maps |

---

## 2. LINE OF SIGHT, LIGHTING & GEOMETRY

| Repository | URL | Primary Role |
|------------|-----|--------------|
| sruffle/2d-visibility | https://github.com/sruffle/2d-visibility | Raycasting field of view |
| martindevans/Canvas-Fog-Of-War | https://github.com/martindevans/Canvas-Fog-Of-War | Canvas fog cutouts |
| mfogel/polygon-clipping | https://github.com/mfogel/polygon-clipping | Boolean polygon clipping |
| w8r/martinez | https://github.com/w8r/martinez | High-speed polygon clipping |
| Kruptein/PlanarAlly | https://github.com/Kruptein/PlanarAlly | Dynamic lighting, doors & multi-floor balcony visibility (`MIT`) |
| mourner/rbush | https://github.com/mourner/rbush | 2D R-Tree spatial indexing |
| bgrins/javascript-astar | https://github.com/bgrins/javascript-astar | 2D A* pathfinding |
| flauwekeul/honeycomb | https://github.com/flauwekeul/honeycomb | Hex grid math |
| madbence/node-bresenham | https://github.com/madbence/node-bresenham | Bresenham line of sight |
| ondras/rot.js | https://github.com/ondras/rot.js | FOV shadowcasting & procgen dungeons |
| grandseiken/foundryvtt-multilevel-tokens | https://github.com/grandseiken/foundryvtt-multilevel-tokens | Multi-floor region teleport/cloning with scale & rotation matching |

---

## 3. D&D 5E / TTRPG RULES, SCHEMAS & COMPENDIUMS

| Repository | URL | Primary Role |
|------------|-----|--------------|
| foundryvtt/dnd5e | https://github.com/foundryvtt/dnd5e | 5e schema, progression & native 2024 Bastion mechanics (`MIT` code; assets vary) |
| foundryvtt/pf2e | https://github.com/foundryvtt/pf2e | Strict TypeScript TTRPG data-model & rule-element schema benchmark (`Apache-2.0`) |
| 5e-bits/5e-srd-api | https://github.com/5e-bits/5e-srd-api | **Primary SRD API**: REST API, Zod schemas & 2024 monster data (`MIT`; replaces archived `5e-database`) |
| downfallx/dnd-5e-srd-markdown | https://github.com/downfallx/dnd-5e-srd-markdown | Complete 2024 SRD 5.2.1 in clean GFM Markdown tables (ideal test corpus for FTS5, `lore-wiki` & RAG) |
| avrae/avrae | https://github.com/avrae/avrae | Combat automation and sheet sync |
| Kreozot/dnd5e-spells | https://github.com/Kreozot/dnd5e-spells | Spell dataset |
| andreafra/dnd-spellbook | https://github.com/andreafra/dnd-spellbook | Spellbook UI |
| DovarFalcone/bag-of-holding | https://github.com/DovarFalcone/bag-of-holding | Inventory & encumbrance |
| manuartero/dnd-beginner-character-sheet-5e-2024 | https://github.com/manuartero/dnd-beginner-character-sheet-5e-2024 | 2024 character sheet |
| Zero-AI-Hub/dnd5e-character-manager | https://github.com/Zero-AI-Hub/dnd5e-character-manager | Character sheet API |
| gabrielaraujof/char-manager-api | https://github.com/gabrielaraujof/char-manager-api | CRUD actor state |
| volnuttz/5.5e-companion | https://github.com/volnuttz/5.5e-companion | 2024/5.5e revisions |
| SpikeTheDragon40k/DaybreakBuilder | https://github.com/SpikeTheDragon40k/DaybreakBuilder | 2024 builder/GM toolkit, 512 px circular token export, exhaustion/rest tracking |
| ryanfp/otm.5etools-homebrew | https://github.com/ryanfp/otm.5etools-homebrew | Homebrew schemas |
| TheGiddyLimit/5etools-utils | https://github.com/TheGiddyLimit/5etools-utils | Data parsing utilities |
| kgevans3rd/byo-rulebook | https://github.com/kgevans3rd/byo-rulebook | Rulebook presentation |
| rodrigues-joaog/rpgSheet | https://github.com/rodrigues-joaog/rpgSheet | Reactive sheets |
| FernDragonborn/charnik | https://github.com/FernDragonborn/charnik | Character builder |
| NatsumeAoii/dnd5e-quickref | https://github.com/NatsumeAoii/dnd5e-quickref | Rules quick-reference |
| ironmonk33/5e-srd-api | https://github.com/ironmonk33/5e-srd-api | Alternative local Express rules API (distinct from primary `5e-bits/5e-srd-api`) |
| IamFlowZ/dnd-graphql | https://github.com/IamFlowZ/dnd-graphql | GraphQL RPG schema |
| justinritchie/dnd-rules-mcp-server | https://github.com/justinritchie/dnd-rules-mcp-server | MCP rules server |
| josdejong/mathjs | https://github.com/josdejong/mathjs | Safe math formula evaluation |

---

## 4. DICE, 3D ROLLING & PHYSICAL HARDWARE

| Repository | URL | Primary Role |
|------------|-----|--------------|
| avrae/d20 | https://github.com/avrae/d20 | D20 dice parser |
| dice-roller/rpg-dice-roller | https://github.com/dice-roller/rpg-dice-roller | Advanced RPG dice engine |
| fullpipe/ts-dice-math | https://github.com/fullpipe/ts-dice-math | Dice math evaluation |
| 3d-dice/dice-box | https://github.com/3d-dice/dice-box | 3D Three.js dice roller |
| Major-Muff/teal-dice | https://github.com/Major-Muff/teal-dice | Three.js/Cannon dice |
| 2BAD/dice | https://github.com/2BAD/dice | Canvas 2D dice |
| adiletbtrv/dicera | https://github.com/adiletbtrv/dicera | Notation parser |
| MoPaMo/open-rolls | https://github.com/MoPaMo/open-rolls | Roll auditing |
| atlas-vtt/atlas-dice | https://github.com/atlas-vtt/atlas-dice | External D&D Beyond / Demiplane sheet rolling bridge (`AGPL-3.0`; reference for `dnd-beyond` plugin) |
| GameWithPixels/PixelsWebDemo | https://github.com/GameWithPixels/PixelsWebDemo | Official Web Bluetooth demo for `@systemic-games/pixels-web-connect` (`MIT`) |
| foundryvtt/pixels | https://github.com/foundryvtt/pixels | Official Foundry Pixels Bluetooth dice integration module (`MIT`) |

---

## 5. INGESTION, FILE PARSING & ASSETS

| Repository | URL | Primary Role |
|------------|-----|--------------|
| hunter-read/grimoire | https://github.com/hunter-read/grimoire | Directory crawling & asset hashing |
| DSPaul/COMPASS | https://github.com/DSPaul/COMPASS | TTRPG book/PDF/map resource manager (C#/Avalonia): PDF/ISBN metadata extraction, fuzzy search & folder-to-tag mapping |
| UniversalVTT/UniversalVTT | https://github.com/UniversalVTT/UniversalVTT | UVTT/dd2vtt parser |
| PSPDFKit/pdf-to-markdown | https://github.com/PSPDFKit/pdf-to-markdown | PDF to Markdown conversion (alternative; Graywood bundles `mozilla/pdf.js` directly) |
| mozilla/pdf.js | https://github.com/mozilla/pdf.js | Client-side PDF rendering & worker runtime (`Apache-2.0`) |
| sindresorhus/file-type | https://github.com/sindresorhus/file-type | Magic byte validation |
| crowbartools/TokenStamp | https://github.com/crowbartools/TokenStamp | Token rim generation |
| RPTools/TokenTool | https://github.com/RPTools/TokenTool | Token border mask, PSD overlays & bulk PDF image extraction (`AGPL-3.0`) |
| foundryvtt/foundryvtt-cli | https://github.com/foundryvtt/foundryvtt-cli | Official CLI for packing/unpacking LevelDB compendium packs (`MIT`) |
| M-ybeme/Worldbinder | https://github.com/M-ybeme/Worldbinder | Asset tagging |

---

## 6. CAMPAIGN ATLAS, CALENDARS, TRAVEL & PROCEDURAL GENERATION

| Repository | URL | Primary Role |
|------------|-----|--------------|
| Leaflet/Leaflet | https://github.com/Leaflet/Leaflet | Interactive world atlas |
| Azgaar/Fantasy-Map-Generator | https://github.com/Azgaar/Fantasy-Map-Generator | World atlas separation (`settings → generators → data → renderer`, `MIT`) |
| solmsted/harptos | https://github.com/solmsted/harptos | Calendar of Harptos, tendays, festivals, Shieldmeet & Selûne moon phases |
| rayners/fvtt-seasons-and-stars | https://github.com/rayners/fvtt-seasons-and-stars | Modular calendar widget, quick time controls & JSON calendar schema validator (`MIT`) |
| vigoren/foundryvtt-simple-calendar | https://github.com/vigoren/foundryvtt-simple-calendar | Intercalary days, seasonal sunrise/sunset math & recurring notes (`MIT`) |
| halftheopposite/graph-dungeon-generator | https://github.com/halftheopposite/graph-dungeon-generator | TypeScript graph-to-dungeon split (`/generate`, `/draw`, `/graphs`, `MIT`) |
| domasx2/dungeon-generator | https://github.com/domasx2/dungeon-generator | Seeded dungeon generator with tagged rooms, corridors & wall grids |
| watabou/TownGeneratorOS | https://github.com/watabou/TownGeneratorOS | Procedural medieval town/vector layout algorithmic reference (Haxe, legacy) |
| tzoorlee/DM-Second-Brain | https://github.com/tzoorlee/DM-Second-Brain | Markdown campaign wiki |
| jfdubois/Obsidian_TTRPG_Journal | https://github.com/jfdubois/Obsidian_TTRPG_Journal | Session logging |
| sergekostenchuk/LLM-WIKI-RAG | https://github.com/sergekostenchuk/LLM-WIKI-RAG | Local markdown RAG |
| thomascgray/fantasy-content-generator | https://github.com/thomascgray/fantasy-content-generator | Procedural generators |
| opendnd/genetica | https://github.com/opendnd/genetica | Character genetics |
| opendnd/nomina | https://github.com/opendnd/nomina | Fantasy names |
| opendnd/personae | https://github.com/opendnd/personae | NPC personalities |
| Tawe/NPC-generator | https://github.com/Tawe/NPC-generator | NPC generator |
| Tawe/ArcaneForge | https://github.com/Tawe/ArcaneForge | Magic item generation |
| Multarix/DnD-NPC | https://github.com/Multarix/DnD-NPC | Statblock generator |
| paulinadupin/the-dms-marketplace | https://github.com/paulinadupin/the-dms-marketplace | Shop inventories |
| alex-c-s/markov-namegen | https://github.com/alex-c-s/markov-namegen | Markov phonetic names |
| Renddslow/theogony | https://github.com/Renddslow/theogony | Pantheon generation |
| Bryan-Legend/stonetop-wiki-generator | https://github.com/Bryan-Legend/stonetop-wiki-generator | Wiki generator |
| benwebber/tiddlywiki-dnd | https://github.com/benwebber/tiddlywiki-dnd | Micro-wiki |
| jsnee/vscode-dmbinder | https://github.com/jsnee/vscode-dmbinder | DM binder structures |
| Cthomp7/QuestBase | https://github.com/Cthomp7/QuestBase | Quest tracking |
| lonelog/lonelog | https://github.com/lonelog/lonelog | Timeline trackers |
| Tenebrie/neverkin | https://github.com/Tenebrie/neverkin | Setting traits |
| datashaman/fable | https://github.com/datashaman/fable | Narrative quest hooks |

---

## 7. NETWORKING, SYNC & MULTI-DEVICE PAIRING

| Repository | URL | Primary Role |
|------------|-----|--------------|
| boardgameio/boardgame.io | https://github.com/boardgameio/boardgame.io | Turn/phase state machines, per-player secret-state stripping & multiplayer transport abstraction (`MIT`) |
| yjs/yjs | https://github.com/yjs/yjs | CRDT real-time sync |
| automerge/automerge | https://github.com/automerge/automerge | Local-first state sync |
| peers/peerjs | https://github.com/peers/peerjs | WebRTC P2P networking |
| webrtc/samples | https://github.com/webrtc/samples | WebRTC reference |
| sjbrown/togetherness | https://github.com/sjbrown/togetherness | CRDT + `IndexeddbPersistence` + WebRTC signaling + Dockerized Playwright E2E (`AGPL-3.0`) |
| owlbear-rodeo/owlbear-rodeo-legacy | https://github.com/owlbear-rodeo/owlbear-rodeo-legacy | Post-mortem (Safari 7-day IndexedDB eviction, VPN WebRTC pitfalls, CRDTs) & TF grid detector (non-commercial) |
| soldair/node-qrcode | https://github.com/soldair/node-qrcode | Local Wi-Fi QR pairing for companion phones + 4-digit table PIN (`MIT`) |
| IvanMathy/diecast-companion | https://github.com/IvanMathy/diecast-companion | Companion screen mirroring |
| brian-gates/dnd-digital-companion | https://github.com/brian-gates/dnd-digital-companion | Mobile sheet sync |
| jrmi/airboardgame | https://github.com/jrmi/airboardgame | Turn sync |
| repeated-pleasant-games/tabletop | https://github.com/repeated-pleasant-games/tabletop | P2P state sync |
| bengo501/GameMasterCompanionApp | https://github.com/bengo501/GameMasterCompanionApp | Companion app sync |
| Nolat/virtual-dnd-next | https://github.com/Nolat/virtual-dnd-next | Socket room state |

---

## 8. DESKTOP RUNTIME & PERSISTENCE

| Repository | URL | Primary Role |
|------------|-----|--------------|
| tauri-apps/tauri | https://github.com/tauri-apps/tauri | Lightweight Rust desktop wrapper & IPC bridge (`MIT` / `Apache-2.0`; Graywood's primary desktop target) |
| phenomen/flc | https://github.com/phenomen/flc | Svelte + Tauri lightweight VTT desktop client (~5 MB binary) & macOS/WebKit WebView caveats (`MIT`) |
| electron/electron | https://github.com/electron/electron | Alternative desktop wrapper (superseded by Tauri in Graywood) |
| sql-js/sql.js | https://github.com/sql-js/sql.js | SQLite Wasm offline database |
| dexie/Dexie.js | https://github.com/dexie/Dexie.js | IndexedDB wrapper |
| leeoniya/uFuzzy | https://github.com/leeoniya/uFuzzy | Fast client fuzzy search |
| krisk/Fuse | https://github.com/krisk/Fuse | Fuzzy search |
| chroma-core/chroma | https://github.com/chroma-core/chroma | Local vector DB (external Python server; optional vs. SQLite FTS5) |
| remarkjs/remark | https://github.com/remarkjs/remark | Markdown AST processor |

---

## 9. UI CONTROLS, MACROS, SHORTCUTS & ONBOARDING

| Repository | URL | Primary Role |
|------------|-----|--------------|
| immerjs/immer | https://github.com/immerjs/immer | Immutable state & lightweight undo/redo ring buffer |
| taye/interact.js | https://github.com/taye/interact.js | Draggable floating panels |
| jamiebuilds/tinykeys | https://github.com/jamiebuilds/tinykeys | Key shortcuts |
| jaywcjlove/hotkeys-js | https://github.com/jaywcjlove/hotkeys-js | Hotkeys |
| ccampbell/mousetrap | https://github.com/ccampbell/mousetrap | Scoped keybindings |
| fantasycalendar/FoundryVTT-Sequencer | https://github.com/fantasycalendar/FoundryVTT-Sequencer | Sequencing token animations, FX, sounds & hotbar macros (`MIT`) |
| kamranahmedse/driver.js | https://github.com/kamranahmedse/driver.js | Lightweight spotlight/walkthrough onboarding tours (`MIT`) |
| juditdidit/dm-screen | https://github.com/juditdidit/dm-screen | DM screen layout (card-based layout reference) |
| jaltepeter/dm-screen | https://github.com/jaltepeter/dm-screen | DM screen layout (collapsible reference tables) |
| elymsyr/dungeon-master-tool | https://github.com/elymsyr/dungeon-master-tool | Dockable tools |
| kunkristoffer/dnd-misc-tools | https://github.com/kunkristoffer/dnd-misc-tools | Quick utility modals |
| TajwarSaiyeed/smart-todo | https://github.com/TajwarSaiyeed/smart-todo | Task tracking |
| gillesdemey/dnd.banner | https://github.com/gillesdemey/dnd.banner | UI banners |
| R-Rudolph/OmegaRPG | https://github.com/R-Rudolph/OmegaRPG | RPG interface design |

---

## 10. COMBAT, ENCOUNTERS & INITIATIVE TRACKING

| Repository | URL | Primary Role |
|------------|-----|--------------|
| M-ybeme/Initiative-Tracker | https://github.com/M-ybeme/Initiative-Tracker | Initiative order tracker |
| ElmiMage/encounter-builder-2024 | https://github.com/ElmiMage/encounter-builder-2024 | 2024 DMG per-character XP budgets, hoards & Minion/Boss scaling (`MIT`) |
| Gurumi-glitch/war-table-5e | https://github.com/Gurumi-glitch/war-table-5e | Battlefield manager |
| pspeter3/monster-stadium | https://github.com/pspeter3/monster-stadium | Multi-monster combat |
| ivorisoutdoors/dwight-discord-bot | https://github.com/ivorisoutdoors/dwight-discord-bot | Combat state machine |
| AdamxSimon/ReQuest | https://github.com/AdamxSimon/ReQuest | Encounter progression |
| Andrea-Bertarione/Project-Dungeon | https://github.com/Andrea-Bertarione/Project-Dungeon | Dungeon combat sequencing |
| andyed/wyrdforge | https://github.com/andyed/wyrdforge | Action resource tracking |
| darthinvader/borealis | https://github.com/darthinvader/borealis | Tactical overlays |

---

## 11. AUDIO & SOUNDSCAPES

| Repository | URL | Primary Role |
|------------|-----|--------------|
| goldfire/howler.js | https://github.com/goldfire/howler.js | Multi-channel audio mixer |
| Tonejs/Tone.js | https://github.com/Tonejs/Tone.js | Procedural sound synthesis |
| resonance-audio/resonance-audio-web-sdk | https://github.com/resonance-audio/resonance-audio-web-sdk | 3D spatial audio |
| michaelgrosman/soundboard | https://github.com/michaelgrosman/soundboard | Soundboard interface |
| owlbear-rodeo/kenku-fm | https://github.com/owlbear-rodeo/kenku-fm | Web Audio mixing + HTTP remote control API (`GPL-3.0`; pairs with `kenku-fm-stream-deck`) |
| bbc/waveform-data.js | https://github.com/bbc/waveform-data.js | Waveform rendering |

---

## 12. FULL VTT ARCHITECTURES, PLUGIN SDKS, LOCAL AI & DEPLOYMENT

| Repository | URL | Primary Role |
|------------|-----|--------------|
| atlas-vtt/atlas-vtt | https://github.com/atlas-vtt/atlas-vtt | Local-first PixiJS v8 VTT, schema-version guardrails, Vitest/GPU Playwright split (`AGPL-3.0`) |
| Lebbitheplow/open-game-master | https://github.com/Lebbitheplow/open-game-master | Local AI 5e (Ollama/llama.cpp/LM Studio, clamped audit-logged server tools, encrypted SQLite, Pixels dice, `MIT`; formerly `open-dungeon-master`) |
| Gravewright/gravewright | https://github.com/Gravewright/gravewright | Modular PixiJS VTT (alpha v0.4.1), server-side GM note filtering, `.uvtt` warnings, Smart Objects, Independent Module Permission (`GPL-3.0-only` core) |
| RPTools/maptool | https://github.com/RPTools/maptool | Mature wall topology, per-token vision, projector play & hidden-control UX (`AGPL-3.0`) |
| samcf/ogres | https://github.com/samcf/ogres | Lightweight, zero-signup, self-hosted browser VTT (`ogres.app`, Clojure/CLJS, native IndexedDB, Docker Compose; `AGPL-3.0`) |
| Durtur/Dungeoneer | https://github.com/Durtur/Dungeoneer | Full 5e VTT (JS/Electron) with dynamic lighting, Dungeondraft wall import, mass token importer, encounter builder & initiative (`AGPL-3.0`) |
| ArnoldSmith86/virtualtabletop | https://github.com/ArnoldSmith86/virtualtabletop | Self-hosted browser tabletop: URL-as-room sync, private zones, JSON widget editor, `--nolibrary` lean packaging, Docker + Nginx WebSocket proxy |
| jaxankey/Virtual-Game-Table | https://github.com/jaxankey/Virtual-Game-Table | Ultra-minimal, zero-build synchronized game table with private viewing zones & zero hard-coded rules (`GPL-3.0`; `?mode=barebones` benchmark) |
| Rolisteam (KDE) | https://invent.kde.org/kde/rolisteam | Long-running open-source VTT (C++/Qt): shared maps, handout push, dice & multi-channel audio (architecture/UX reference) |
| owlbear-rodeo/sdk | https://github.com/owlbear-rodeo/sdk | Minimal TypeScript extension SDK contract for comparing against `pluginHost.svelte.ts` (`MIT`) |
| rayners/foundryvtt-simple-calendar-compat | https://github.com/rayners/foundryvtt-simple-calendar-compat | Adapter/shim boundary decoupling plugin backends (0-based ↔ 1-based conversion, hook translation) |
| VTTaleTeam/VTTale | https://github.com/VTTaleTeam/VTTale | Headless micro-kernel / hexagonal plugin boundary (`platform → api ← kernel ← module/gamesystem`, typed EventBus; Java, `TBD License`—concept only) |
| felddy/foundryvtt-docker | https://github.com/felddy/foundryvtt-docker | Benchmark OCI/Docker packaging: persistent `/data` volumes, secrets, stable hostnames & major tags (`MIT`) |
| dungeon-revealer/dungeon-revealer | https://github.com/dungeon-revealer/dungeon-revealer | Lean DM/PC route split, optional passwords, LAN phone/tablet support & `ghcr.io` image (`ISC`) |
| hawsen-the-first/Fluxam-Graag | https://github.com/hawsen-the-first/Fluxam-Graag | Overhead webcam/Kinect + OpenCV/YOLOv8 CV physical-token tracking concept (C#/.NET + React, WIP, **unlicensed**—concept only) |

---

## ARCHIVED / SUPERSEDED REFERENCES

| Repository | URL | Status & Replacement |
|------------|-----|----------------------|
| 5e-bits/5e-database | https://github.com/5e-bits/5e-database | **Archived Oct 2, 2026** (read-only). Merged into `5e-bits/5e-srd-api` (Sec. 3). |

---

## MAPPED CHECKLIST: KEY REPOSITORY UTILIZATION

### 1. Tactical Canvas, Vector Drawing & Weather VFX
- `pixijs/pixijs`, `Lee-Martin/Pixi-VTT`, `davidfig/pixi-viewport`, `amishne/mipui`, `rough-stuff/rough`, `doodlezucc/dungeonclub`
- `pixijs-userland/particle-emitter`, `gambit07/fxmaster` — Weather particles & filters
- `encounterplus/web-client`, `beaurancourt/local-tabletop-map`, `cdaters/RetroRealm-Tabletop` — TV/projector displays & grid calibration
- `drwhut/tabletop-club`, `skyloutyr/VTT` — Optional 3D viewport references

### 2. Dynamic 2D Line of Sight, Multi-Floor Layers & Permanent Fog of War
- `sruffle/2d-visibility`, `martindevans/Canvas-Fog-Of-War`, `mfogel/polygon-clipping`, `w8r/martinez`, `mourner/rbush`, `bgrins/javascript-astar`, `flauwekeul/honeycomb`, `madbence/node-bresenham`, `ondras/rot.js`
- `Kruptein/PlanarAlly`, `grandseiken/foundryvtt-multilevel-tokens`, `RPTools/maptool`

### 3. D&D 5e / 2024 Rules, Progression, Encounters & Compendiums
- `foundryvtt/dnd5e`, `foundryvtt/pf2e`, `5e-bits/5e-srd-api`, `downfallx/dnd-5e-srd-markdown`, `SpikeTheDragon40k/DaybreakBuilder`
- `ElmiMage/encounter-builder-2024`, `M-ybeme/Initiative-Tracker`, `Gurumi-glitch/war-table-5e`, `andyed/wyrdforge`
- `avrae/avrae`, `Kreozot/dnd5e-spells`, `andreafra/dnd-spellbook`, `DovarFalcone/bag-of-holding`, `manuartero/dnd-beginner-character-sheet-5e-2024`, `volnuttz/5.5e-companion`, `TheGiddyLimit/5etools-utils`, `josdejong/mathjs`

### 4. Dice, 3D Rolling & Physical Hardware
- `avrae/d20`, `dice-roller/rpg-dice-roller`, `fullpipe/ts-dice-math`, `3d-dice/dice-box`, `Major-Muff/teal-dice`, `2BAD/dice`, `MoPaMo/open-rolls`
- `atlas-vtt/atlas-dice` — External D&D Beyond / Demiplane rolling
- `GameWithPixels/PixelsWebDemo`, `foundryvtt/pixels`, `hawsen-the-first/Fluxam-Graag` (CV concept only)

### 5. Client-Side PDF, UVTT & Compendium Ingestion
- `mozilla/pdf.js`, `DSPaul/COMPASS`, `hunter-read/grimoire`, `UniversalVTT/UniversalVTT`, `PSPDFKit/pdf-to-markdown`, `sindresorhus/file-type`
- `crowbartools/TokenStamp`, `RPTools/TokenTool`, `foundryvtt/foundryvtt-cli`, `M-ybeme/Worldbinder`, `Gravewright/gravewright`

### 6. Calendar, Procedural Atlas, Lore & Macros
- `solmsted/harptos`, `rayners/fvtt-seasons-and-stars`, `vigoren/foundryvtt-simple-calendar`, `rayners/foundryvtt-simple-calendar-compat`
- `Leaflet/Leaflet`, `Azgaar/Fantasy-Map-Generator`, `halftheopposite/graph-dungeon-generator`, `domasx2/dungeon-generator`, `watabou/TownGeneratorOS`
- `fantasycalendar/FoundryVTT-Sequencer`, `immerjs/immer`, `kamranahmedse/driver.js`, `jamiebuilds/tinykeys`

### 7. Multi-Device Sync, Desktop Runtime, Persistence & Audio
- `boardgameio/boardgame.io`, `yjs/yjs`, `automerge/automerge`, `peers/peerjs`, `webrtc/samples`, `sjbrown/togetherness`, `owlbear-rodeo/owlbear-rodeo-legacy`, `soldair/node-qrcode`
- `tauri-apps/tauri`, `phenomen/flc`, `sql-js/sql.js`, `dexie/Dexie.js`, `leeoniya/uFuzzy`, `remarkjs/remark`
- `goldfire/howler.js`, `Tonejs/Tone.js`, `resonance-audio/resonance-audio-web-sdk`, `michaelgrosman/soundboard`, `owlbear-rodeo/kenku-fm`, `bbc/waveform-data.js`

### 8. Barebones Core, Addon SDK Boundaries, Local AI & Self-Hosting
- `atlas-vtt/atlas-vtt`, `samcf/ogres`, `Durtur/Dungeoneer`, `ArnoldSmith86/virtualtabletop`, `jaxankey/Virtual-Game-Table`, `luiscastilho/dungeoneering`, `Rolisteam (KDE)`
- `owlbear-rodeo/sdk`, `VTTaleTeam/VTTale` (micro-kernel boundary concept), `Lebbitheplow/open-game-master` (clamped local AI tool execution)
- `felddy/foundryvtt-docker`, `dungeon-revealer/dungeon-revealer`

---

## ADOPTION STATUS (GRAYWOOD VTT)

| Capability | Adopted Reference | License Scope | Implementation |
|---|---|---|---|
| Expanded SRD 5e baseline | `5e-bits/5e-srd-api`, `downfallx/dnd-5e-srd-markdown` | MIT | `srdCompendiumSeed.json`, `srdSeedService.ts` |
| LAN QR pairing + PIN auth | `soldair/node-qrcode` | MIT | `qrcode.ts`, `PairingModal.svelte`, `/api/companion/*` |
| Upload magic-byte checks | `sindresorhus/file-type` | MIT | `fileTypeMagic.ts`, `src-tauri/src/api/assets.rs` |
| Battlemat Undo/Redo history | `immerjs/immer` ring-buffer pattern | MIT pattern | `undoRedoRingBuffer.ts`, `historyStore.svelte.ts` |
| Barebones core isolation | `jaxankey/Virtual-Game-Table` | Concept benchmark | `?mode=barebones` (`pluginHost.svelte.ts`), lazy routes/modals |
| Local AI tool guardrails | `Lebbitheplow/open-game-master` | MIT pattern | `llmGuardrails.ts`, `ollamaBridge.svelte.ts` |