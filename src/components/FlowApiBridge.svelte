<script lang="ts">
  // Drops `useSvelteFlow()` into the SvelteFlowProvider context (the parent
  // <SvelteFlow> wraps its children in one) and bubbles the returned handle
  // back to the parent via a $bindable. Lets FeaturesTab.svelte call
  // imperative APIs (fitView / setCenter) without needing to wrap itself in
  // a provider.

  import { useSvelteFlow } from '@xyflow/svelte';
  type Api = ReturnType<typeof useSvelteFlow>;

  let { api = $bindable<Api | null>(null) }: { api?: Api | null } = $props();
  api = useSvelteFlow();
</script>
