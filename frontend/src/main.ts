import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { initGlobalCrashGuard } from './lib/services/errorBoundary';
import { pluginHost } from './lib/services/pluginHost.svelte';
initGlobalCrashGuard();

pluginHost.registerManifest({
  id: 'calendar',
  name: 'Harptos World Calendar',
  version: '1.0.0',
  category: 'campaign',
  description: 'Faerûn Harptos calendar tracking and universal campaign clock',
  defaultEnabled: true,
  load: () => import('./plugins/calendar').then((m) => ({ default: m.calendarPlugin })),
});
pluginHost.registerManifest({
  id: 'soundboard',
  name: 'Procedural Audio & Ambience',
  version: '1.0.0',
  category: 'audio',
  description: 'Procedural Web Audio soundboard, turn chimes, spatial audio, and critical hit SFX',
  defaultEnabled: true,
  load: () => import('./plugins/soundboard').then((m) => ({ default: m.soundboardPlugin })),
});
pluginHost.registerManifest({
  id: 'lore-wiki',
  name: 'Lore Wiki & Theatrical Handouts',
  version: '1.0.0',
  category: 'content',
  description: 'Bidirectional Markdown Lore Wiki, [[wikilink]] graph, and theatrical handout caster',
  defaultEnabled: true,
  load: () => import('./plugins/lore-wiki').then((m) => ({ default: m.loreWikiPlugin })),
});
pluginHost.registerManifest({
  id: 'map-importers',
  name: 'Universal VTT & Procedural Map Ingest',
  version: '1.0.0',
  category: 'importers',
  description: 'Import Universal VTT (.uvtt / .dd2vtt), Watabou City GeoJSON, and Dungeon Scrawl maps',
  defaultEnabled: true,
  load: () => import('./plugins/map-importers').then((m) => ({ default: m.mapImportersPlugin })),
});
pluginHost.registerManifest({
  id: 'dnd-beyond',
  name: 'D&D Beyond Importer & Sync',
  version: '1.0.0',
  category: 'importers',
  description: 'D&D Beyond character URL/ID sync, schema normalization, and media caching',
  defaultEnabled: true,
  load: () => import('./plugins/dnd-beyond').then((m) => ({ default: m.dndBeyondPlugin })),
});
pluginHost.registerManifest({
  id: 'ai-copilot',
  name: 'Local Ollama Copilot & Rules Archivist',
  version: '1.0.0',
  category: 'ai',
  description: 'Local Ollama AI copilot, tactical battlemat prompts, and 5e SRD rules archivist',
  defaultEnabled: true,
  load: () => import('./plugins/ai-copilot').then((m) => ({ default: m.aiCopilotPlugin })),
});
pluginHost.registerManifest({
  id: 'cover-calculator',
  name: '5e Geometric Cover Calculator',
  version: '1.0.0',
  category: 'rules',
  description: 'Automated 2D 4-corner raycast cover detection for D&D 5e combat',
  defaultEnabled: true,
  load: () => import('./plugins/cover-calculator').then((m) => ({ default: m.coverCalculatorPlugin })),
});
pluginHost.registerManifest({
  id: 'combat-automation',
  name: 'Concentration Watchdog & Rest Engine',
  version: '1.0.0',
  category: 'rules',
  description: 'Automated 5e Concentration DC calculation and Short/Long Rest party restoration',
  defaultEnabled: true,
  load: () => import('./plugins/combat-automation').then((m) => ({ default: m.combatAutomationPlugin })),
});
pluginHost.registerManifest({
  id: 'weather',
  name: 'Dynamic Weather & Environment',
  version: '1.0.0',
  category: 'lighting',
  description: 'Procedural weather particle FX (rain, snow, fog, ash) and scene environment controls',
  defaultEnabled: true,
  load: () => import('./plugins/weather').then((m) => ({ default: m.weatherPlugin })),
});

pluginHost.registerManifest({
  id: 'crafting',
  name: 'Alchemy & Downtime Crafting',
  version: '1.0.0',
  category: 'campaign',
  description: 'Alchemical crafting workbench, essence matrices, and item durability tracking',
  defaultEnabled: false,
  load: () => import('./plugins/crafting').then((m) => ({ default: m.craftingPlugin }))
});

pluginHost.registerManifest({
  id: 'bastions',
  name: 'Bastions & Strongholds',
  version: '1.0.0',
  category: 'campaign',
  description: 'Bastions, Stronghold facilities, and downtime production tracking',
  defaultEnabled: false,
  load: () => import('./plugins/bastions').then((m) => ({ default: m.bastionsPlugin }))
});

pluginHost.registerManifest({
  id: 'tabletop-hardware',
  name: 'Physical Mini Halo & Bluetooth Dice',
  version: '1.0.0',
  category: 'hardware',
  description: 'Physical miniature under-glow halos for TV glass play and Web Bluetooth smart dice',
  defaultEnabled: false,
  load: () => import('./plugins/tabletop-hardware').then((m) => ({ default: m.tabletopHardwarePlugin }))
});

pluginHost.registerManifest({
  id: 'smart-lighting',
  name: 'Smart Room Lighting (Hue / Home Assistant)',
  version: '1.0.0',
  category: 'lighting',
  description: 'Synchronizes physical smart room lighting with in-game scenes and combat events',
  defaultEnabled: false,
  load: () => import('./plugins/smart-lighting').then((m) => ({ default: m.smartLightingPlugin }))
});

const app = mount(App, {
  target: document.getElementById('app')!,
});

export default app;
