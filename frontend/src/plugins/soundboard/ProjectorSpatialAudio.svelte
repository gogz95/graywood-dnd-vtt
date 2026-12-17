<script lang="ts">
  import { canvasStore } from '../../stores/canvasStore.svelte';
  import { spatialAudioEngine } from '$lib/services/spatialAudioEngine.svelte';

  $effect(() => {
    // Projector tracks the active player token position for positional audio
    const players = canvasStore.tokens.filter((t) => t.isPlayer);
    if (players.length > 0) {
      const active = players.find((t) => t.id === canvasStore.activeTokenId) || players[0];
      const gSize = canvasStore.gridSize || 60;
      spatialAudioEngine.setListener(
        (active.x + 0.5) * gSize,
        (active.y + 0.5) * gSize,
        gSize
      );
    }
  });
</script>

<span data-addon="projector-spatial-audio" class="hidden"></span>
