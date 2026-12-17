import { mount, unmount } from 'svelte';
import type { PluginContext, VttPlugin } from '$lib/types/plugin';
import SoundboardDrawer from '$lib/components/audio/SoundboardDrawer.svelte';
import SoundboardHost from './SoundboardHost.svelte';
import ProjectorSpatialAudio from './ProjectorSpatialAudio.svelte';
import { uiStore } from '$lib/stores/uiStore.svelte';
import {
  soundEngine,
  playTurnChime,
  playCritImpact,
  playDiceRoll
} from './services/soundEngine';

export { soundEngine, playTurnChime, playCritImpact, playDiceRoll };

let turnHandler: (() => void) | null = null;
let diceHandler: ((ev: Event) => void) | null = null;

export const soundboardPlugin: VttPlugin = {
  id: 'soundboard',
  name: 'Procedural Audio & Ambience',
  version: '1.0.0',
  description: 'Procedural Web Audio soundboard, turn chimes, spatial audio, and critical hit SFX',
  enabledByDefault: true,
  slots: [
    {
      slot: 'sidebar_tab',
      title: 'Audio & SFX',
      icon: 'volume-2',
      mount(container: HTMLElement, _context: PluginContext) {
        const app = mount(SoundboardDrawer, {
          target: container,
          props: {
            isOpen: true,
            isMinimized: false
          }
        });
        return {
          destroy: () => {
            unmount(app);
          }
        };
      }
    },
    {
      slot: 'modal',
      title: 'Soundboard Drawer',
      icon: 'volume-2',
      mount(container: HTMLElement, _context: PluginContext) {
        const app = mount(SoundboardHost, {
          target: container
        });
        return {
          destroy: () => {
            unmount(app);
          }
        };
      }
    },
    {
      slot: 'projector_overlay',
      title: 'Projector Spatial Audio',
      icon: 'volume-2',
      mount(container: HTMLElement, _context: PluginContext) {
        const app = mount(ProjectorSpatialAudio, {
          target: container
        });
        return {
          destroy: () => {
            unmount(app);
          }
        };
      }
    }
  ],
  onInit(context: PluginContext) {
    context.storage?.set('active', true);
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;

    if (turnHandler) {
      window.removeEventListener('COMBAT_TURN_CHANGED', turnHandler);
      window.removeEventListener('vtt:combat-turn-changed', turnHandler);
    }
    if (diceHandler) {
      window.removeEventListener('vtt:dice-roll', diceHandler);
    }
    window.removeEventListener('DICE_ROLL_CRIT', playCritImpact);

    turnHandler = () => {
      playTurnChime();
    };

    diceHandler = (ev: Event) => {
      const customEv = ev as CustomEvent<{ isCritical?: boolean }>;
      if (customEv.detail?.isCritical) {
        playCritImpact();
      }
    };

    window.addEventListener('COMBAT_TURN_CHANGED', turnHandler);
    window.addEventListener('vtt:combat-turn-changed', turnHandler);
    window.addEventListener('vtt:dice-roll', diceHandler);
    window.addEventListener('DICE_ROLL_CRIT', playCritImpact);
  },
  onDestroy() {
    uiStore.isSoundboardOpen = false;
    soundEngine.dispose();
    if (typeof window === 'undefined' || typeof window.removeEventListener !== 'function') return;
    if (turnHandler) {
      window.removeEventListener('COMBAT_TURN_CHANGED', turnHandler);
      window.removeEventListener('vtt:combat-turn-changed', turnHandler);
      turnHandler = null;
    }
    if (diceHandler) {
      window.removeEventListener('vtt:dice-roll', diceHandler);
      diceHandler = null;
    }
    window.removeEventListener('DICE_ROLL_CRIT', playCritImpact);
  }
};
