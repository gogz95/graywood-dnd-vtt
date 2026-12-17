<script lang="ts">
  import FloatingPanel from '$lib/components/ui/FloatingPanel.svelte';
  import DualChatPanel from '$lib/components/ai/DualChatPanel.svelte';
</script>

<div data-addon="ai-copilot-panels">
  <FloatingPanel id="copilot" title="AI DM Co-Pilot Terminal" icon="🤖">
    <DualChatPanel initialMode="copilot" />
  </FloatingPanel>

  <FloatingPanel id="archivist" title="Rules Archivist (SRD & Lore RAG)" icon="📖">
    <DualChatPanel initialMode="archivist" />
  </FloatingPanel>
</div>
