<script lang="ts">
  import type { Action } from 'svelte/action';
  import { pluginHost, type ActiveSlotBinding } from '../../services/pluginHost.svelte';
  import type { PluginSlot } from '../../types/plugin';

  let {
    slot,
    className = '',
    itemClass = ''
  }: {
    slot: PluginSlot;
    className?: string;
    itemClass?: string;
  } = $props();

  let bindings = $derived(pluginHost.getSlotBindings(slot));

  const mountSlot: Action<HTMLElement, ActiveSlotBinding> = (node, binding) => {
    let instance: { destroy?: () => void } | void;
    let cleaned = false;

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (instance && typeof instance.destroy === 'function') {
        try {
          instance.destroy();
        } catch (err) {
          console.warn(`[AddonSlotHost] Addon "${binding.pluginId}" destroy failed:`, err);
        }
      }
      instance = undefined;
      node.innerHTML = '';
    };

    $effect(() => {
      cleaned = false;
      node.innerHTML = '';
      try {
        instance = binding.mount(node, pluginHost.createContext(binding.pluginId));
      } catch (err) {
        node.innerHTML = '';
        instance = undefined;
        pluginHost.reportAddonError(binding.pluginId, `slot:${slot}`, err);
      }
      return cleanup;
    });

    return {
      destroy() {
        cleanup();
      }
    };
  };
</script>

{#if bindings.length > 0}
  <div class={className} data-addon-slot={slot}>
    {#each bindings as binding (`${binding.pluginId}:${binding.title}`)}
      <div class={itemClass} data-addon={binding.pluginId} title={binding.title} use:mountSlot={binding}></div>
    {/each}
  </div>
{/if}
