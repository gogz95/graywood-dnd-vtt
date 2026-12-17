<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import type { PluginContext } from '$lib/types/plugin';
  import type { WeatherType } from '$lib/types/maps';
  import { WeatherCanvasRenderer } from '$lib/canvas/weatherCanvasRenderer';
  import SceneEnvironmentWidget from '$lib/components/dm/SceneEnvironmentWidget.svelte';

  let { context }: { context?: PluginContext } = $props();

  let weatherCanvasEl = $state<HTMLCanvasElement | null>(null);
  let weatherRenderer: WeatherCanvasRenderer | null = null;
  let resizeObserver: ResizeObserver | null = null;

  function syncSize() {
    if (!weatherCanvasEl) return;
    const parent = weatherCanvasEl.closest('.hud-overlay-wrapper') ?? weatherCanvasEl.parentElement;
    if (!parent) return;
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    if (w > 0 && h > 0 && (weatherCanvasEl.width !== w || weatherCanvasEl.height !== h)) {
      weatherCanvasEl.width = w;
      weatherCanvasEl.height = h;
    }
  }

  function handleWeatherChanged(e: Event) {
    const detail = (e as CustomEvent<{ type: WeatherType; intensity: number }>).detail;
    if (!detail) return;
    weatherRenderer?.setWeatherPreset(detail.type, detail.intensity);
    context?.storage?.set('preset', { type: detail.type, intensity: detail.intensity });
  }

  onMount(() => {
    if (!weatherCanvasEl) return;
    syncSize();
    const parent = weatherCanvasEl.closest('.hud-overlay-wrapper') ?? weatherCanvasEl.parentElement;
    if (parent) {
      resizeObserver = new ResizeObserver(() => syncSize());
      resizeObserver.observe(parent);
    }

    weatherRenderer = new WeatherCanvasRenderer(weatherCanvasEl);
    const saved = context?.storage?.get<{ type: WeatherType; intensity: number }>('preset');
    if (saved?.type) {
      weatherRenderer.setWeatherPreset(saved.type, saved.intensity ?? 0.5);
    }

    window.addEventListener('vtt:weather-changed', handleWeatherChanged);
  });

  onDestroy(() => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('vtt:weather-changed', handleWeatherChanged);
    }
    resizeObserver?.disconnect();
    resizeObserver = null;
    weatherRenderer?.destroy();
    weatherRenderer = null;
    if (weatherCanvasEl) {
      weatherCanvasEl.width = 0;
      weatherCanvasEl.height = 0;
    }
  });
</script>

<canvas
  bind:this={weatherCanvasEl}
  data-addon="weather-canvas"
  class="absolute inset-0 pointer-events-none touch-none select-none z-10"
></canvas>

<div data-addon="weather-controls" class="absolute top-3 right-4 z-20 pointer-events-auto">
  <SceneEnvironmentWidget />
</div>
