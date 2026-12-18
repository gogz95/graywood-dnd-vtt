# VTT Architectural References

Catalog of open-source references organized by architectural role for **Graywood VTT** (Svelte 5 Runes, TypeScript, PixiJS v8, Tauri 2 / Axum `:4242..=4252` + Vite `:5173`, SQLite / Dexie).

> **Standardized Column Legend:**
> - **License / Reuse Tier:** `Adopt w/ Credit` (permissive `MIT` / `Apache-2.0` / `ISC` / `BSD-3-Clause`), `Concept-Only` (`AGPL-3.0` / `GPL-3.0` / `Non-commercial` / `TBD` / Unlicensed — architectural/UX comparison only, **NO code copy**), `Archived` (read-only / superseded / pruned), or `Unverified / Check Repo` (license/link not recorded in catalog; verify before reuse).
> - **Status:** `Active`, `Maintenance`, or `Archived`.
> - **Graywood Target:** `Core`, plugin ID (`tactical-3d`, `calendar`, `tabletop-hardware`, `ai-copilot`, `combat-automation`, `map-importers`), or `Ops/CI`.
> - **Action:** `Adopted`, `Next Up`, `Backlog`, or `Skip`.

---

## 1. TACTICAL CANVAS, RENDERING & VFX

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `pixijs/pixijs` | https://github.com/pixijs/pixijs | WebGL 2D rendering core (`pixi.js ^8.21.0`) | `MIT` — Adopt w/ Credit | Active | Core | Adopted |
| `Lee-Martin/Pixi-VTT` | https://github.com/Lee-Martin/Pixi-VTT | VTT Pixi architecture | Unverified / Check Repo | Active | Core | Backlog |
| `davidfig/pixi-viewport` | https://github.com/davidfig/pixi-viewport | Pan/zoom camera | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `konvajs/konva` | https://github.com/konvajs/konva | Scene graph & canvas events | Unverified / Check Repo | Active | Core | Skip |
| `fabricjs/fabric.js` | https://github.com/fabricjs/fabric.js | Canvas object model & SVG parsing | Unverified / Check Repo | Active | Core | Skip |
| `anvaka/panzoom` | https://github.com/anvaka/panzoom | DOM/SVG pan & zoom | Unverified / Check Repo | Active | Core | Skip |
| `andyaiken/dojo` | https://github.com/andyaiken/dojo | Multi-window sync | Unverified / Check Repo | Active | Core | Backlog |
| `doodlezucc/dungeonclub` | https://github.com/doodlezucc/dungeonclub | Drawing tools & cursors | Unverified / Check Repo | Active | Core | Backlog |
| `amishne/mipui` | https://github.com/amishne/mipui | Collaborative grid editor & exclusion clipping | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `tarrasqueapp/tarrasqueapp` | https://github.com/tarrasqueapp/tarrasqueapp | Grid alignment & plugin/core org layout | Unverified / Check Repo | Active | Core | Backlog |
| `two-shots-later/vitruvian-vtt` | https://github.com/two-shots-later/vitruvian-vtt | Canvas layouts | Unverified / Check Repo | Active | Core | Backlog |
| `CheekyChinchilla/CozyVTT` | https://github.com/CheekyChinchilla/CozyVTT | Minimalist mobile companion (see [`cdaters/RetroRealm-Tabletop`](https://github.com/cdaters/RetroRealm-Tabletop)) | Unverified / Check Repo | Active | Core | Backlog |
| `cdaters/RetroRealm-Tabletop` | https://github.com/cdaters/RetroRealm-Tabletop | GM/PLAYER/SPECTATOR roles, keyed maps, calibrated display | `AGPL-3.0` — Concept-Only | Active | Core | Skip |
| `cr-lolo/VeilCast-VTT` | https://github.com/cr-lolo/VeilCast-VTT | Dual-screen setup | Unverified / Check Repo | Active | Core | Backlog |
| `spuentesp/monitor_dm_system` | https://github.com/spuentesp/monitor_dm_system | DM/Player monitor sync | Unverified / Check Repo | Active | Core | Backlog |
| `PapiPatJr/Aure-Relics-Grid` | https://github.com/PapiPatJr/Aure-Relics-Grid | Grid overlays | Unverified / Check Repo | Active | Core | Backlog |
| `Khazlor/Open-VTT` | https://github.com/Khazlor/Open-VTT | Layered canvas architecture | Unverified / Check Repo | Active | Core | Backlog |
| `Touisse/Drag_Drop_App` | https://github.com/Touisse/Drag_Drop_App | Drag and drop collisions | Unverified / Check Repo | Active | Core | Skip |
| `luiscastilho/dungeoneering` | https://github.com/luiscastilho/dungeoneering | Barebones local combat grid scope benchmark | `GPL-3.0` — Concept-Only | Active | Core | Skip |
| `skyloutyr/VTT` | https://github.com/skyloutyr/VTT | 2D/3D deferred lighting concepts (C#/OpenGL) | Unverified / Check Repo | Active | tactical-3d | Skip |
| `drwhut/tabletop-club` | https://github.com/drwhut/tabletop-club | Physics-based 3D tabletop environment (Godot) | Unverified / Check Repo | Active | tactical-3d | Backlog |
| `pixijs-userland/particle-emitter` | https://github.com/pixijs-userland/particle-emitter | Rain/Flame/Smoke particle presets (check Pixi v8 compat) | `MIT` — Adopt w/ Credit | Maintenance | Core | Backlog |
| `gambit07/fxmaster` | https://github.com/gambit07/fxmaster | Weather particles & elevation/POV suppression (Foundry module) | Unverified / Check Repo | Active | Core | Backlog |
| `rough-stuff/rough` | https://github.com/rough-stuff/rough | Hand-drawn ink vector aesthetic | `MIT` — Adopt w/ Credit | Active | Core | Backlog |

---

## 2. LINE OF SIGHT, LIGHTING & GEOMETRY

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `sruffle/2d-visibility` | https://github.com/sruffle/2d-visibility | Radial raycasting field of view (`visibility-polygon@1.1.0`) | `MIT` — Adopt w/ Credit | Active | Core | Adopted |
| `martindevans/Canvas-Fog-Of-War` | https://github.com/martindevans/Canvas-Fog-Of-War | Canvas fog cutouts | Unverified / Check Repo | Active | Core | Backlog |
| `mfogel/polygon-clipping` | https://github.com/mfogel/polygon-clipping | Boolean polygon clipping (`polygon-clipping ^0.15.7`) | `ISC` — Adopt w/ Credit | Active | Core | Adopted |
| `w8r/martinez` | https://github.com/w8r/martinez | High-speed polygon clipping | `MIT` — Adopt w/ Credit | Active | Core | Skip |
| `Kruptein/PlanarAlly` | https://github.com/Kruptein/PlanarAlly | Dynamic lighting, doors & multi-floor balcony visibility | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `mourner/rbush` | https://github.com/mourner/rbush | 2D R-Tree spatial indexing (`rbush ^4.0.1`) | `MIT` — Adopt w/ Credit | Active | Core | Adopted |
| `bgrins/javascript-astar` | https://github.com/bgrins/javascript-astar | 2D A* pathfinding | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `flauwekeul/honeycomb` | https://github.com/flauwekeul/honeycomb | Axial/cube hex grid math | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `madbence/node-bresenham` | https://github.com/madbence/node-bresenham | Bresenham line of sight | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `ondras/rot.js` | https://github.com/ondras/rot.js | FOV shadowcasting & procgen dungeons | `BSD-3-Clause` — Adopt w/ Credit | Active | Core | Backlog |
| `grandseiken/foundryvtt-multilevel-tokens` | https://github.com/grandseiken/foundryvtt-multilevel-tokens | Multi-floor region teleport/cloning concepts | Unverified / Check Repo | Active | Core | Backlog |

---

## 3. D&D 5E / TTRPG RULES, SCHEMAS & COMPENDIUMS

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `foundryvtt/dnd5e` | https://github.com/foundryvtt/dnd5e | 5e schema, progression & 2024 Bastion mechanics (`MIT` code; assets vary) | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `foundryvtt/pf2e` | https://github.com/foundryvtt/pf2e | Strict TypeScript rule-element schema benchmark | `Apache-2.0` — Adopt w/ Credit | Active | Core | Backlog |
| `5e-bits/5e-srd-api` | https://github.com/5e-bits/5e-srd-api | **Canonical** SRD 5e REST/JSON data & Zod schemas (replaces archived `5e-bits/5e-database`; distinct from `ironmonk33/5e-srd-api`) | `MIT` — Adopt w/ Credit | Active | Core | Adopted |
| `downfallx/dnd-5e-srd-markdown` | https://github.com/downfallx/dnd-5e-srd-markdown | Complete 2024 SRD 5.2.1 in GFM Markdown tables | `MIT` — Adopt w/ Credit | Active | Core | Adopted |
| `ElmiMage/encounter-builder-2024` | https://github.com/ElmiMage/encounter-builder-2024 | 2024 DMG per-character XP budgets & Minion/Boss scaling | `MIT` — Adopt w/ Credit | Active | combat-automation | Next Up |
| `avrae/avrae` | https://github.com/avrae/avrae | Combat automation & sheet sync | Unverified / Check Repo | Active | combat-automation | Backlog |
| `Kreozot/dnd5e-spells` | https://github.com/Kreozot/dnd5e-spells | Spell dataset | Unverified / Check Repo | Active | Core | Skip |
| `andreafra/dnd-spellbook` | https://github.com/andreafra/dnd-spellbook | Spellbook UI | Unverified / Check Repo | Active | Core | Backlog |
| `DovarFalcone/bag-of-holding` | https://github.com/DovarFalcone/bag-of-holding | Inventory & encumbrance | Unverified / Check Repo | Active | Core | Backlog |
| `manuartero/dnd-beginner-character-sheet-5e-2024` | https://github.com/manuartero/dnd-beginner-character-sheet-5e-2024 | 2024 character sheet | Unverified / Check Repo | Active | Core | Backlog |
| `Zero-AI-Hub/dnd5e-character-manager` | https://github.com/Zero-AI-Hub/dnd5e-character-manager | Character sheet API | Unverified / Check Repo | Active | Core | Backlog |
| `gabrielaraujof/char-manager-api` | https://github.com/gabrielaraujof/char-manager-api | CRUD actor state | Unverified / Check Repo | Active | Core | Skip |
| `volnuttz/5.5e-companion` | https://github.com/volnuttz/5.5e-companion | 2024/5.5e revisions | Unverified / Check Repo | Active | Core | Backlog |
| `SpikeTheDragon40k/DaybreakBuilder` | https://github.com/SpikeTheDragon40k/DaybreakBuilder | 2024 builder/GM toolkit, 512 px token export & rest tracking | Unverified / Check Repo | Active | Core | Backlog |
| `ryanfp/otm.5etools-homebrew` | https://github.com/ryanfp/otm.5etools-homebrew | Homebrew schemas | Unverified / Check Repo | Active | Core | Backlog |
| `TheGiddyLimit/5etools-utils` | https://github.com/TheGiddyLimit/5etools-utils | Data parsing utilities | Unverified / Check Repo | Active | Core | Backlog |
| `kgevans3rd/byo-rulebook` | https://github.com/kgevans3rd/byo-rulebook | Rulebook presentation | Unverified / Check Repo | Active | Core | Backlog |
| `rodrigues-joaog/rpgSheet` | https://github.com/rodrigues-joaog/rpgSheet | Reactive sheets | Unverified / Check Repo | Active | Core | Backlog |
| `FernDragonborn/charnik` | https://github.com/FernDragonborn/charnik | Character builder | Unverified / Check Repo | Active | Core | Backlog |
| `NatsumeAoii/dnd5e-quickref` | https://github.com/NatsumeAoii/dnd5e-quickref | Rules quick-reference | Unverified / Check Repo | Active | Core | Backlog |
| `ironmonk33/5e-srd-api` | https://github.com/ironmonk33/5e-srd-api | **Alternative** Express rules API (distinct from canonical `5e-bits/5e-srd-api`) | Unverified / Check Repo | Active | Core | Skip |
| `IamFlowZ/dnd-graphql` | https://github.com/IamFlowZ/dnd-graphql | GraphQL RPG schema | Unverified / Check Repo | Active | Core | Skip |
| `josdejong/mathjs` | https://github.com/josdejong/mathjs | Safe math formula evaluation | `Apache-2.0` — Adopt w/ Credit | Active | Core | Backlog |

---

## 4. DICE & 3D ROLLING

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `avrae/d20` | https://github.com/avrae/d20 | D20 dice parser | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `dice-roller/rpg-dice-roller` | https://github.com/dice-roller/rpg-dice-roller | Full 5e RPG dice notation engine (`kh`, `dl`, `!`, `r`) | `MIT` — Adopt w/ Credit | Active | Core | Next Up |
| `fullpipe/ts-dice-math` | https://github.com/fullpipe/ts-dice-math | Dice math evaluation | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `3d-dice/dice-box` | https://github.com/3d-dice/dice-box | 3D Three.js dice roller | `MIT` — Adopt w/ Credit | Active | tactical-3d | Backlog |
| `Major-Muff/teal-dice` | https://github.com/Major-Muff/teal-dice | Three.js/Cannon dice | Unverified / Check Repo | Active | tactical-3d | Skip |
| `2BAD/dice` | https://github.com/2BAD/dice | Canvas 2D dice | Unverified / Check Repo | Active | Core | Skip |
| `adiletbtrv/dicera` | https://github.com/adiletbtrv/dicera | Notation parser | Unverified / Check Repo | Active | Core | Skip |
| `MoPaMo/open-rolls` | https://github.com/MoPaMo/open-rolls | Roll auditing | Unverified / Check Repo | Active | Core | Backlog |
| `atlas-vtt/atlas-dice` | https://github.com/atlas-vtt/atlas-dice | External D&D Beyond / Demiplane sheet rolling bridge | `AGPL-3.0` — Concept-Only | Active | Core | Skip |

---

## 5. INGESTION, FILE PARSING & ASSETS

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `hunter-read/grimoire` | https://github.com/hunter-read/grimoire | Directory crawling & asset hashing | Unverified / Check Repo | Active | Core | Backlog |
| `DSPaul/COMPASS` | https://github.com/DSPaul/COMPASS | TTRPG book/PDF/map resource manager (PDF metadata & folder-to-tag mapping) | Unverified / Check Repo | Active | Core | Backlog |
| `UniversalVTT/UniversalVTT` | https://github.com/UniversalVTT/UniversalVTT | UVTT/dd2vtt schema specification | Unverified / Check Repo | Active | map-importers | Backlog |
| `mozilla/pdf.js` | https://github.com/mozilla/pdf.js | Client-side PDF parsing & worker runtime (`pdfjs-dist ^6.3.289`) | `Apache-2.0` — Adopt w/ Credit | Active | Core | Adopted |
| `sindresorhus/file-type` | https://github.com/sindresorhus/file-type | Magic-byte upload validation pattern | `MIT` — Adopt w/ Credit | Active | Core | Adopted |
| `crowbartools/TokenStamp` | https://github.com/crowbartools/TokenStamp | Token rim generation | Unverified / Check Repo | Active | Core | Backlog |
| `RPTools/TokenTool` | https://github.com/RPTools/TokenTool | Token border mask, PSD overlays & bulk PDF image extraction | `AGPL-3.0` — Concept-Only | Active | Core | Skip |
| `foundryvtt/foundryvtt-cli` | https://github.com/foundryvtt/foundryvtt-cli | CLI for packing/unpacking LevelDB compendium packs | `MIT` — Adopt w/ Credit | Active | Ops/CI | Backlog |
| `M-ybeme/Worldbinder` | https://github.com/M-ybeme/Worldbinder | Asset tagging | Unverified / Check Repo | Active | Core | Backlog |

---

## 6. CAMPAIGN ATLAS, CALENDARS, TRAVEL & PROCEDURAL GENERATION

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `Leaflet/Leaflet` | https://github.com/Leaflet/Leaflet | Interactive world atlas | Unverified / Check Repo | Active | Core | Backlog |
| `Azgaar/Fantasy-Map-Generator` | https://github.com/Azgaar/Fantasy-Map-Generator | World atlas separation (`settings → generators → data → renderer`) | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `solmsted/harptos` | https://github.com/solmsted/harptos | Calendar of Harptos, tendays, festivals & moon phases | Unverified / Check Repo | Active | calendar | Backlog |
| `rayners/fvtt-seasons-and-stars` | https://github.com/rayners/fvtt-seasons-and-stars | Modular calendar widget & JSON schema validator | `MIT` — Adopt w/ Credit | Active | calendar | Next Up |
| `vigoren/foundryvtt-simple-calendar` | https://github.com/vigoren/foundryvtt-simple-calendar | Intercalary days, sunrise/sunset math & recurring notes | `MIT` — Adopt w/ Credit | Active | calendar | Next Up |
| `halftheopposite/graph-dungeon-generator` | https://github.com/halftheopposite/graph-dungeon-generator | TypeScript graph-to-dungeon split | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `domasx2/dungeon-generator` | https://github.com/domasx2/dungeon-generator | Seeded dungeon generator | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `watabou/TownGeneratorOS` | https://github.com/watabou/TownGeneratorOS | Procedural medieval town/vector layout (Haxe reference) | Unverified / Check Repo | Active | Core | Skip |
| `tzoorlee/DM-Second-Brain` | https://github.com/tzoorlee/DM-Second-Brain | Markdown campaign wiki | Unverified / Check Repo | Active | Core | Backlog |
| `jfdubois/Obsidian_TTRPG_Journal` | https://github.com/jfdubois/Obsidian_TTRPG_Journal | Session logging | Unverified / Check Repo | Active | Core | Backlog |
| `thomascgray/fantasy-content-generator` | https://github.com/thomascgray/fantasy-content-generator | Procedural generators | Unverified / Check Repo | Active | Core | Backlog |
| `opendnd/genetica` | https://github.com/opendnd/genetica | Character traits pipeline (companion to `opendnd/nomina`, `opendnd/personae`) | Unverified / Check Repo | Active | Core | Backlog |
| `opendnd/nomina` | https://github.com/opendnd/nomina | Fantasy name pipeline (companion to `opendnd/genetica`, `opendnd/personae`) | Unverified / Check Repo | Active | Core | Backlog |
| `opendnd/personae` | https://github.com/opendnd/personae | Character persona pipeline (companion to `opendnd/genetica`, `opendnd/nomina`) | Unverified / Check Repo | Active | Core | Backlog |
| `Tawe/NPC-generator` | https://github.com/Tawe/NPC-generator | NPC generator (companion to `Tawe/ArcaneForge`) | Unverified / Check Repo | Active | Core | Backlog |
| `Tawe/ArcaneForge` | https://github.com/Tawe/ArcaneForge | Magic item generator (companion to `Tawe/NPC-generator`) | Unverified / Check Repo | Active | Core | Backlog |
| `Multarix/DnD-NPC` | https://github.com/Multarix/DnD-NPC | Statblock generator | Unverified / Check Repo | Active | Core | Backlog |
| `paulinadupin/the-dms-marketplace` | https://github.com/paulinadupin/the-dms-marketplace | Shop inventories | Unverified / Check Repo | Active | Core | Backlog |
| `alex-c-s/markov-namegen` | https://github.com/alex-c-s/markov-namegen | Markov phonetic names | Unverified / Check Repo | Active | Core | Backlog |
| `Renddslow/theogony` | https://github.com/Renddslow/theogony | Pantheon generation | Unverified / Check Repo | Active | Core | Backlog |
| `Bryan-Legend/stonetop-wiki-generator` | https://github.com/Bryan-Legend/stonetop-wiki-generator | Wiki generator | Unverified / Check Repo | Active | Core | Skip |
| `benwebber/tiddlywiki-dnd` | https://github.com/benwebber/tiddlywiki-dnd | Micro-wiki | Unverified / Check Repo | Active | Core | Skip |
| `jsnee/vscode-dmbinder` | https://github.com/jsnee/vscode-dmbinder | DM binder structures | Unverified / Check Repo | Active | Core | Backlog |
| `Cthomp7/QuestBase` | https://github.com/Cthomp7/QuestBase | Quest DAG tracking | Unverified / Check Repo | Active | Core | Backlog |
| `lonelog/lonelog` | https://github.com/lonelog/lonelog | Timeline trackers | Unverified / Check Repo | Active | calendar | Backlog |
| `Tenebrie/neverkin` | https://github.com/Tenebrie/neverkin | Setting traits | Unverified / Check Repo | Active | Core | Skip |
| `datashaman/fable` | https://github.com/datashaman/fable | Narrative quest hooks | Unverified / Check Repo | Active | Core | Backlog |

---

## 7. NETWORKING, SYNC & MULTI-DEVICE PAIRING

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `boardgameio/boardgame.io` | https://github.com/boardgameio/boardgame.io | Turn/phase state & centralized per-player `playerView` secret stripping | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `yjs/yjs` | https://github.com/yjs/yjs | CRDT real-time sync | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `automerge/automerge` | https://github.com/automerge/automerge | Local-first state sync | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `peers/peerjs` | https://github.com/peers/peerjs | WebRTC P2P networking | Unverified / Check Repo | Active | Core | Skip |
| `webrtc/samples` | https://github.com/webrtc/samples | WebRTC P2P networking samples | Unverified / Check Repo | Active | Core | Skip |
| `owlbear-rodeo/owlbear-rodeo-legacy` | https://github.com/owlbear-rodeo/owlbear-rodeo-legacy | Operational post-mortem (Safari 7-day IndexedDB eviction, VPN WebRTC issues) | `Non-commercial` — Concept-Only | Archived | Core | Skip |
| `soldair/node-qrcode` | https://github.com/soldair/node-qrcode | Local Wi-Fi QR pairing + 4-digit table PIN pattern | `MIT` — Adopt w/ Credit | Active | Core | Adopted |
| `IvanMathy/diecast-companion` | https://github.com/IvanMathy/diecast-companion | Companion screen mirroring | Unverified / Check Repo | Active | Core | Backlog |
| `brian-gates/dnd-digital-companion` | https://github.com/brian-gates/dnd-digital-companion | Mobile sheet sync | Unverified / Check Repo | Active | Core | Backlog |
| `jrmi/airboardgame` | https://github.com/jrmi/airboardgame | Turn & socket room sync | Unverified / Check Repo | Active | Core | Backlog |
| `Nolat/virtual-dnd-next` | https://github.com/Nolat/virtual-dnd-next | Turn & socket room sync | Unverified / Check Repo | Active | Core | Backlog |
| `repeated-pleasant-games/tabletop` | https://github.com/repeated-pleasant-games/tabletop | Companion app state sync | Unverified / Check Repo | Active | Core | Backlog |
| `bengo501/GameMasterCompanionApp` | https://github.com/bengo501/GameMasterCompanionApp | Companion app state sync | Unverified / Check Repo | Active | Core | Backlog |

---

## 8. DESKTOP RUNTIME & PERSISTENCE

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `tauri-apps/tauri` | https://github.com/tauri-apps/tauri | Rust desktop wrapper & IPC bridge | `MIT` / `Apache-2.0` — Adopt w/ Credit | Active | Core | Adopted |
| `phenomen/flc` | https://github.com/phenomen/flc | Slim Svelte + Tauri VTT & macOS WebKit WebView quirks | `MIT` — Adopt w/ Credit | Active | Ops/CI | Next Up |
| `sql-js/sql.js` | https://github.com/sql-js/sql.js | SQLite Wasm offline DB | `MIT` — Adopt w/ Credit | Active | Core | Skip |
| `dexie/Dexie.js` | https://github.com/dexie/Dexie.js | IndexedDB reactive wrapper (`dexie ^4.4.6`) | `Apache-2.0` — Adopt w/ Credit | Active | Core | Adopted |
| `leeoniya/uFuzzy` | https://github.com/leeoniya/uFuzzy | Typo-tolerant ~6 KB client fuzzy search | `MIT` — Adopt w/ Credit | Active | Core | Next Up |
| `krisk/Fuse` | https://github.com/krisk/Fuse | Fuzzy search | `Apache-2.0` — Adopt w/ Credit | Active | Core | Skip |
| `remarkjs/remark` | https://github.com/remarkjs/remark | AST Markdown processor | `MIT` — Adopt w/ Credit | Active | Core | Backlog |

---

## 9. UI CONTROLS, MACROS, SHORTCUTS & ONBOARDING

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `immerjs/immer` | https://github.com/immerjs/immer | Immutable Undo/Redo ring-buffer pattern | `MIT` — Adopt w/ Credit | Active | Core | Adopted |
| `taye/interact.js` | https://github.com/taye/interact.js | Draggable floating panels | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `jamiebuilds/tinykeys` | https://github.com/jamiebuilds/tinykeys | Keybinding patterns (`F9`/`Ctrl+B`, `Ctrl+K`, `Alt+B`, `Ctrl+I`, `Ctrl+J`, `F1`/`?`, `Ctrl+Shift+N/M/C/Q`) | Unverified / Check Repo | Active | Core | Backlog |
| `jaywcjlove/hotkeys-js` | https://github.com/jaywcjlove/hotkeys-js | Keybinding patterns | Unverified / Check Repo | Active | Core | Backlog |
| `ccampbell/mousetrap` | https://github.com/ccampbell/mousetrap | Keybinding patterns | Unverified / Check Repo | Active | Core | Skip |
| `fantasycalendar/FoundryVTT-Sequencer` | https://github.com/fantasycalendar/FoundryVTT-Sequencer | Sequencing animations, FX, sounds & macros | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `kamranahmedse/driver.js` | https://github.com/kamranahmedse/driver.js | Lightweight spotlight onboarding tours | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `juditdidit/dm-screen` | https://github.com/juditdidit/dm-screen | Collapsible DM reference screen (distinct from `jaltepeter/dm-screen`) | Unverified / Check Repo | Active | Core | Backlog |
| `jaltepeter/dm-screen` | https://github.com/jaltepeter/dm-screen | Collapsible DM reference screen (distinct from `juditdidit/dm-screen`) | Unverified / Check Repo | Active | Core | Backlog |
| `elymsyr/dungeon-master-tool` | https://github.com/elymsyr/dungeon-master-tool | Dockable utility modals | Unverified / Check Repo | Active | Core | Backlog |
| `kunkristoffer/dnd-misc-tools` | https://github.com/kunkristoffer/dnd-misc-tools | Dockable utility modals | Unverified / Check Repo | Active | Core | Backlog |
| `gillesdemey/dnd.banner` | https://github.com/gillesdemey/dnd.banner | RPG banner UI reference | Unverified / Check Repo | Active | Core | Skip |
| `R-Rudolph/OmegaRPG` | https://github.com/R-Rudolph/OmegaRPG | RPG task/UI reference | Unverified / Check Repo | Active | Core | Backlog |

---

## 10. COMBAT, ENCOUNTERS & INITIATIVE TRACKING

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `M-ybeme/Initiative-Tracker` | https://github.com/M-ybeme/Initiative-Tracker | Initiative order tracker | Unverified / Check Repo | Active | combat-automation | Backlog |
| `Gurumi-glitch/war-table-5e` | https://github.com/Gurumi-glitch/war-table-5e | Multi-monster battlefield manager | Unverified / Check Repo | Active | combat-automation | Backlog |
| `pspeter3/monster-stadium` | https://github.com/pspeter3/monster-stadium | Multi-monster battlefield manager | Unverified / Check Repo | Active | combat-automation | Backlog |
| `ivorisoutdoors/dwight-discord-bot` | https://github.com/ivorisoutdoors/dwight-discord-bot | Encounter & turn progression state machine | Unverified / Check Repo | Active | combat-automation | Skip |
| `AdamxSimon/ReQuest` | https://github.com/AdamxSimon/ReQuest | Encounter & turn progression state machine | Unverified / Check Repo | Active | combat-automation | Backlog |
| `Andrea-Bertarione/Project-Dungeon` | https://github.com/Andrea-Bertarione/Project-Dungeon | Encounter & turn progression state machine | Unverified / Check Repo | Active | combat-automation | Backlog |
| `andyed/wyrdforge` | https://github.com/andyed/wyrdforge | Action resource tracking & tactical overlays | Unverified / Check Repo | Active | combat-automation | Backlog |
| `darthinvader/borealis` | https://github.com/darthinvader/borealis | Action resource tracking & tactical overlays | Unverified / Check Repo | Active | combat-automation | Backlog |

---

## 11. AUDIO & SOUNDSCAPES

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `goldfire/howler.js` | https://github.com/goldfire/howler.js | Multi-channel audio mixer | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `Tonejs/Tone.js` | https://github.com/Tonejs/Tone.js | Procedural sound synthesis | `MIT` — Adopt w/ Credit | Active | Core | Backlog |
| `resonance-audio/resonance-audio-web-sdk` | https://github.com/resonance-audio/resonance-audio-web-sdk | 3D spatial audio | `Apache-2.0` — Adopt w/ Credit | Active | Core | Backlog |
| `michaelgrosman/soundboard` | https://github.com/michaelgrosman/soundboard | Soundboard interface | Unverified / Check Repo | Active | Core | Backlog |
| `owlbear-rodeo/kenku-fm` | https://github.com/owlbear-rodeo/kenku-fm | Web Audio mixing + HTTP remote control API | `GPL-3.0` — Concept-Only | Active | Core | Skip |
| `bbc/waveform-data.js` | https://github.com/bbc/waveform-data.js | Waveform rendering | `MIT` — Adopt w/ Credit | Active | Core | Backlog |

---

## 12. FULL VTTs & PLUGIN SDKs

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `atlas-vtt/atlas-vtt` | https://github.com/atlas-vtt/atlas-vtt | PixiJS v8 VTT, schema guardrails, Vitest/Playwright CI split | `AGPL-3.0` — Concept-Only | Active | Core | Skip |
| `Gravewright/gravewright` | https://github.com/Gravewright/gravewright | Server-side GM note stripping & `.uvtt` warnings | `GPL-3.0-only` — Concept-Only | Active | Core | Skip |
| `RPTools/maptool` | https://github.com/RPTools/maptool | Wall topology, per-token vision, projector play | `AGPL-3.0` — Concept-Only | Active | Core | Skip |
| `samcf/ogres` | https://github.com/samcf/ogres | Self-hosted IndexedDB / 5e VTT UX | `AGPL-3.0` — Concept-Only | Active | Core | Skip |
| `Durtur/Dungeoneer` | https://github.com/Durtur/Dungeoneer | Self-hosted IndexedDB / 5e VTT UX | `AGPL-3.0` — Concept-Only | Active | Core | Skip |
| `jaxankey/Virtual-Game-Table` | https://github.com/jaxankey/Virtual-Game-Table | `?mode=barebones` zero-addon scope benchmark | `GPL-3.0` — Concept-Only | Active | Core | Skip |
| `Rolisteam (KDE)` | https://invent.kde.org/kde/rolisteam | Shared maps, handout push & multi-channel audio | Concept-Only (Unverified / Check Repo) | Active | Core | Skip |
| `owlbear-rodeo/sdk` | https://github.com/owlbear-rodeo/sdk | Minimal typed plugin SDK contract | `MIT` — Adopt w/ Credit | Active | Core | Next Up |
| `rayners/fvtt-simple-calendar-compat` | https://github.com/rayners/foundryvtt-simple-calendar-compat | Adapter/shim boundary decoupling plugin backends | Unverified / Check Repo | Active | calendar | Backlog |
| `VTTaleTeam/VTTale` | https://github.com/VTTaleTeam/VTTale | Hexagonal micro-kernel plugin boundary | `TBD License` — Concept-Only | Active | Core | Skip |
| `dungeon-revealer/dungeon-revealer` | https://github.com/dungeon-revealer/dungeon-revealer | Lean DM/PC route split & LAN mobile support | `ISC` — Adopt w/ Credit | Active | Core | Backlog |

---

## 13. HARDWARE, TOUCH & COMPUTER VISION

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `GameWithPixels/PixelsWebDemo` | https://github.com/GameWithPixels/PixelsWebDemo | Web Bluetooth demo for `@systemic-games/pixels-web-connect` | `MIT` — Adopt w/ Credit | Active | tabletop-hardware | Next Up |
| `foundryvtt/pixels` | https://github.com/foundryvtt/pixels | Official Pixels Bluetooth dice integration | `MIT` — Adopt w/ Credit | Active | tabletop-hardware | Next Up |
| `beaurancourt/local-tabletop-map` | https://github.com/beaurancourt/local-tabletop-map | Local TV display, PPI grid calibration & fog brush | Unverified / Check Repo | Active | tabletop-hardware | Backlog |
| `encounterplus/web-client` | https://github.com/encounterplus/web-client | Decoupled PixiJS ticker, `runMode=tv`, physical touch tokens | Unverified / Check Repo | Active | tabletop-hardware | Backlog |
| `hawsen-the-first/Fluxam-Graag` | https://github.com/hawsen-the-first/Fluxam-Graag | Overhead webcam CV physical-mini tracking | `Unlicensed` — Concept-Only | Active | tabletop-hardware | Skip |

---

## 14. LOCAL AI, MCP & RAG

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `Lebbitheplow/open-game-master` | https://github.com/Lebbitheplow/open-game-master | Clamped local AI endpoints & prompt/tool guardrails pattern | `MIT` — Adopt w/ Credit | Active | ai-copilot | Adopted |
| `justinritchie/dnd-rules-mcp-server` | https://github.com/justinritchie/dnd-rules-mcp-server | MCP rules server | Unverified / Check Repo | Active | ai-copilot | Backlog |
| `sergekostenchuk/LLM-WIKI-RAG` | https://github.com/sergekostenchuk/LLM-WIKI-RAG | Local markdown RAG | Unverified / Check Repo | Active | ai-copilot | Backlog |

---

## 15. BUILD, TESTING, DEPLOYMENT & CI

| Repository | URL | Primary Role | License / Reuse Tier | Status | Graywood Target | Action |
|---|---|---|---|---|---|---|
| `felddy/foundryvtt-docker` | https://github.com/felddy/foundryvtt-docker | Multi-stage OCI packaging, `/data` persistent volume & `/api/health` pattern | `MIT` — Adopt w/ Credit | Active | Ops/CI | Adopted |
| `ArnoldSmith86/virtualtabletop` | https://github.com/ArnoldSmith86/virtualtabletop | Browser VTT, Docker + Nginx WS proxy (`/` + `/ws`) | Unverified / Check Repo | Active | Ops/CI | Backlog |
| `sjbrown/togetherness` | https://github.com/sjbrown/togetherness | CRDT + IndexedDB + Dockerized Playwright E2E | `AGPL-3.0` — Concept-Only | Active | Ops/CI | Skip |

> Cross-references for Build/CI: `phenomen/flc` (Sec. 8, `MIT` — macOS WebKit WebView quirks / `tauri` Cargo feature-gate) and `atlas-vtt/atlas-vtt` (Sec. 12, `AGPL-3.0` Concept-Only — Vitest/Playwright CI split).

---

## ARCHIVED, SUPERSEDED & PRUNED REFERENCES

| Repository | URL | License / Reuse Tier | Status | Reason & Replacement |
|---|---|---|---|---|
| `5e-bits/5e-database` | https://github.com/5e-bits/5e-database | Archived | Archived | **Archived Oct 2, 2026** (read-only). Replaced everywhere by `5e-bits/5e-srd-api` (`MIT`, Sec. 3). Do **not** cite or target `5e-database`. |
| `electron/electron` | Unverified / Check Repo | Unverified / Check Repo | Archived | **Superseded stack choice.** Replaced by `tauri-apps/tauri` (`MIT` / `Apache-2.0`, Sec. 8) for Graywood's Rust desktop wrapper & IPC bridge. |
| `PSPDFKit/pdf-to-markdown` | Unverified / Check Repo | Unverified / Check Repo | Archived | **Superseded stack choice.** Replaced by `mozilla/pdf.js` (`Apache-2.0`, Sec. 5) and `pdf_importer.rs` / `pdfRuleExtractor.ts`. |
| `chroma-core/chroma` | https://github.com/chroma-core/chroma | Unverified / Check Repo | Archived | **Superseded stack choice.** Heavy local vector DB superseded by SQLite FTS5 / lightweight local search. |
| `videojs/video.js` | https://github.com/videojs/video.js | Unverified / Check Repo | Archived | **Superseded stack choice.** Animated map playback superseded by native `<video>` / PixiJS textures. |
| `TajwarSaiyeed/smart-todo` | Unverified / Check Repo | Unverified / Check Repo | Archived | **Pruned (Non-VTT Noise).** Generic todo app removed from active Sec. 9 references. |

---

## CANDIDATE BACKLOG (`MIT` / `Apache-2.0` / `ISC` WITH CREDIT)

| Target Area | Candidate Reference | License | Graywood Target | Concrete Part to Borrow |
|---|---|---|---|---|
| Instant fuzzy search (`Ctrl+K`, Compendium) | `leeoniya/uFuzzy` | `MIT` | Core | Replace `.includes()` filtering in `CommandPalette.svelte` & `CompendiumBrowser.svelte` |
| Complete SRD classes & monsters | `5e-bits/5e-srd-api` | `MIT` | Core | Add SRD classes & expand bundled `srdCompendiumSeed.json` |
| Full 5e dice notation | `dice-roller/rpg-dice-roller` | `MIT` | Core | Support `4d6dl1`, `2d20kh1`, exploding `!`, reroll `r` in `diceEngine.ts` |
| Centralized secret state filter | `boardgameio/boardgame.io` | `MIT` | Core | Unify `stripSecretState(snapshot, role, ownedIds)` across `ws.rs` / `companion_hub.rs` |
| Calendar & daylight schema | `rayners/fvtt-seasons-and-stars`, `vigoren/foundryvtt-simple-calendar` | `MIT` | calendar | JSON calendar validation, intercalary festivals, moon phases in `plugins/calendar/` |
| Pixels Web Bluetooth smart dice | `GameWithPixels/PixelsWebDemo`, `foundryvtt/pixels` | `MIT` | tabletop-hardware | Real GATT Bluetooth rolls & Svelte 5 UI in `plugins/tabletop-hardware/` |
| Multi-floor visibility & hex grid | `Kruptein/PlanarAlly`, `flauwekeul/honeycomb` | `MIT` | Core | Floor-stack sight passthrough & axial/cube hex math in `canvasStore` / `gridCalculations.ts` |
| 2024 DMG encounter budgets & lean Docker | `ElmiMage/encounter-builder-2024`, `owlbear-rodeo/sdk`, `phenomen/flc` | `MIT` | combat-automation / Core / Ops/CI | Optional 2024 XP budgets; typed addon SDK manifest; Cargo `tauri` feature-gate |

---

## ADOPTED ATTRIBUTION (`CREDITS.md` / `README.md`)

| Repo | License | Graywood File(s) | Credit Line |
|---|---|---|---|
| `pixijs/pixijs` | `MIT` | `frontend/package.json`, `TacticalCanvasContainer.svelte`, `canvasStore.svelte.ts` | PixiJS (`pixijs/pixijs`) — MIT License |
| `mourner/rbush` | `MIT` | `frontend/package.json`, `TacticalCanvasContainer.svelte`, `canvasStore.svelte.ts` | RBush (`mourner/rbush`) — MIT License |
| `mfogel/polygon-clipping` | `ISC` | `frontend/package.json`, `TacticalCanvasContainer.svelte`, `canvasStore.svelte.ts` | polygon-clipping (`mfogel/polygon-clipping`) — ISC License |
| `sruffle/2d-visibility` | `MIT` | `frontend/package.json`, `TacticalCanvasContainer.svelte`, `canvasStore.svelte.ts` | 2d-visibility / `visibility-polygon` (`sruffle/2d-visibility`) — MIT License |
| `mozilla/pdf.js` | `Apache-2.0` | `pdfRuleExtractor.ts` | PDF.js (`mozilla/pdf.js`, `pdfjs-dist`) — Apache-2.0 License |
| `dexie/Dexie.js` | `Apache-2.0` | `compendiumDb.ts`, `mapsDb.ts`, `sourceStore.ts` | Dexie.js (`dexie/Dexie.js`) — Apache-2.0 License |
| `tauri-apps/tauri` | `MIT` / `Apache-2.0` | `src-tauri/` | Tauri (`tauri-apps/tauri`) — MIT / Apache-2.0 License |
| `5e-bits/5e-srd-api` | `MIT` | `srdCompendiumSeed.json`, `srdSeedService.ts` | 5e SRD API (`5e-bits/5e-srd-api`) — MIT License |
| `downfallx/dnd-5e-srd-markdown` | `MIT` | `srdCompendiumSeed.json`, `srdSeedService.ts` | D&D 5e SRD Markdown (`downfallx/dnd-5e-srd-markdown`) — MIT License |
| `soldair/node-qrcode` | `MIT` (pattern) | `frontend/src/lib/utils/qrcode.ts`, `PairingModal.svelte`, `/api/companion/*` | QR pairing pattern inspired by node-qrcode (`soldair/node-qrcode`) — MIT License |
| `sindresorhus/file-type` | `MIT` (pattern) | `fileTypeMagic.ts`, `src-tauri/src/api/assets.rs` | Magic-byte validation pattern inspired by file-type (`sindresorhus/file-type`) — MIT License |
| `immerjs/immer` | `MIT` (pattern) | `undoRedoRingBuffer.ts`, `historyStore.svelte.ts` | Immutable Undo/Redo ring-buffer pattern inspired by Immer (`immerjs/immer`) — MIT License |
| `Lebbitheplow/open-game-master` | `MIT` (pattern) | `llmGuardrails.ts`, `ollamaBridge.svelte.ts` | Local AI guardrail pattern inspired by open-game-master (`Lebbitheplow/open-game-master`) — MIT License |
| `felddy/foundryvtt-docker` | `MIT` (pattern) | `Dockerfile`, `docker-compose.yml`, `deploy/nginx/graywood.conf`, `graywood_server.rs` | OCI packaging & `/api/health` pattern inspired by foundryvtt-docker (`felddy/foundryvtt-docker`) — MIT License |

> Architectural Benchmark (Concept-Only, no code copied): `jaxankey/Virtual-Game-Table` (`GPL-3.0`) informed `?mode=barebones` isolation in `pluginHost.svelte.ts` (`0` addon/modal chunks on boot, `0` `[data-addon]` nodes).
