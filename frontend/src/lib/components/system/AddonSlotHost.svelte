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

    $effect(() => {
      node.innerHTML = '';
      instance = binding.mount(node, pluginHost.createContext(binding.pluginId));
      return () => {
        if (instance && typeof instance.destroy === 'function') {
          instance.destroy();
        }
        node.innerHTML = '';
      };
    });
  };
</script>

{#if bindings.length > 0}
  <div class={className} data-addon-slot={slot}>
    {#each bindings as binding (`${binding.pluginId}:${binding.title}`)}
      <div class={itemClass} title={binding.title} use:mountSlot={binding}></div>
    {/each}
  </div>
{/if}
