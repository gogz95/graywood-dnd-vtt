import { mount, unmount } from 'svelte';
import type { PluginContext, VttPlugin } from '$lib/types/plugin';
import WeatherOverlay from './WeatherOverlay.svelte';

export const weatherPlugin: VttPlugin = {
  id: 'weather',
  name: 'Dynamic Weather & Environment',
  version: '1.0.0',
  description: 'Procedural weather particle FX (rain, snow, fog, ash) and scene environment controls',
  enabledByDefault: true,
  slots: [
    {
      slot: 'canvas_overlay',
      title: 'Weather & Environment',
      icon: 'cloud-rain',
      mount(container: HTMLElement, context: PluginContext) {
        const app = mount(WeatherOverlay, {
          target: container,
          props: { context }
        });
        return {
          destroy: () => {
            unmount(app);
          }
        };
      }
    }
  ]
};
