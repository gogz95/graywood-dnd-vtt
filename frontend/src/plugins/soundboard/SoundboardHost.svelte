<script lang="ts">
  import { onMount } from 'svelte';
  import SoundboardDrawer from '$lib/components/audio/SoundboardDrawer.svelte';
  import { uiStore } from '$lib/stores/uiStore.svelte';
  import { floatingWindowsStore } from '$lib/stores/floatingWindowsStore.svelte';

  onMount(() => {
    const handleToggleAudio = () => {
      uiStore.isSoundboardOpen = !uiStore.isSoundboardOpen;
      floatingWindowsStore.open('audio');
    };
    window.addEventListener('vtt:toggle-audio', handleToggleAudio);
    return () => {
      window.removeEventListener('vtt:toggle-audio', handleToggleAudio);
    };
  });
</script>

<div data-addon="soundboard-drawer">
  <SoundboardDrawer bind:isOpen={uiStore.isSoundboardOpen} />
</div>
