<script lang="ts">
  import { Handle, Position, NodeResizer, useSvelteFlow } from '@xyflow/svelte';
  import { loadEntity, saveEntity } from '../lib/entity';
  import { selectEntity } from '../lib/store.svelte';
  import { graphFlags } from '../lib/featuresGraphState.svelte';

  interface Data {
    label: string;
    status: 'stub' | 'drafted' | 'locked';
    color?: string;
    size?: { width: number; height: number };
  }

  let { id, data, selected }: { id: string; data: Data; selected?: boolean } = $props();

  // Soft graph-wide flags pulled from the shared store so xyflow's bound
  // `nodes` array stays pristine (only carries position + label/status/color).
  const dimmed = $derived(graphFlags.dimmed.has(id));
  const orphan = $derived(graphFlags.orphans.has(id));
  const inCycle = $derived(graphFlags.cycles.has(id));
  const flow = useSvelteFlow();
  let nodeEl: HTMLDivElement | undefined = $state();
  // Live size from a ResizeObserver — updates *during* a drag-resize, not just
  // after persistResize fires. Falls back to persisted data.size for the first
  // render before the observer attaches.
  let liveSize: { width: number; height: number } | null = $state(null);

  // Status -> default border colour. Used as fallback when no per-node colour set.
  const statusColor = $derived(
    data.status === 'locked' ? '#d4af37' : data.status === 'drafted' ? '#3a8fb7' : '#7d7d86'
  );

  const accent = $derived(data.color ?? statusColor);

  // Strong tint — 0.55 alpha + a subtle dark base behind so contrast holds on any bg.
  const tint = $derived(toRgba(accent, 0.55));
  const tintEdge = $derived(toRgba(accent, 0.85));

  // Font-size scales with the live rendered size. Anchored on the smaller
  // dimension so wide-flat or tall-thin nodes stay legible. 0.18 of min-dim
  // clamped to [11, 48] px gives "compact label" up to "huge readable banner".
  const fontPx = $derived.by(() => {
    const w = liveSize?.width ?? data.size?.width ?? 180;
    const h = liveSize?.height ?? data.size?.height ?? 80;
    const min = Math.min(w, h);
    return Math.max(11, Math.min(48, Math.round(min * 0.18)));
  });

  $effect(() => {
    if (!nodeEl) return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const r = e.contentRect;
        liveSize = { width: r.width, height: r.height };
      }
    });
    ro.observe(nodeEl);
    return () => ro.disconnect();
  });

  function toRgba(hex: string, a: number): string {
    const v = hex.replace('#', '');
    const r = parseInt(v.substring(0, 2), 16);
    const g = parseInt(v.substring(2, 4), 16);
    const b = parseInt(v.substring(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  async function persistResize(width: number, height: number) {
    const e = await loadEntity(id);
    if (!e) return;
    const w = Math.round(width);
    const h = Math.round(height);
    const fm = e.frontmatter as Record<string, unknown>;
    const prev = fm.size as { width: number; height: number } | undefined;
    if (prev && prev.width === w && prev.height === h) return; // no-op
    fm.size = { width: w, height: h };
    await saveEntity(e);
    flow.updateNodeData(id, { ...data, size: { width: w, height: h } });
  }

  // Debounced live save during resize so a paused-mid-resize still persists,
  // matching the drag auto-save pattern in FeaturesTab.
  let resizeSaveTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleResizeSave(width: number, height: number) {
    if (resizeSaveTimer) clearTimeout(resizeSaveTimer);
    resizeSaveTimer = setTimeout(() => {
      resizeSaveTimer = null;
      void persistResize(width, height);
    }, 300);
  }
  function flushResizeSave() {
    if (resizeSaveTimer) {
      clearTimeout(resizeSaveTimer);
      resizeSaveTimer = null;
    }
  }

  async function openInPanel() {
    const fresh = await loadEntity(id);
    if (fresh) selectEntity(fresh);
  }
</script>

<NodeResizer
  isVisible={selected}
  minWidth={200}
  minHeight={90}
  onResize={(_e, params) => scheduleResizeSave(params.width, params.height)}
  onResizeEnd={(_e, params) => { flushResizeSave(); void persistResize(params.width, params.height); }}
  lineStyle="stroke: {accent}; stroke-width: 2;"
  handleStyle="background: {accent}; border-color: #fff;"
/>

<!-- Four handles per side. With connectionMode="loose" on SvelteFlow each one
     acts as both source and target — drag-out creates an edge from this side,
     drag-in lets another node's edge land here. The edge router in
     FeaturesTab picks the appropriate handle pair based on relative node
     positions, so visual routing stays clean even if the user dragged from a
     different handle than the optimal one. -->
<Handle id="top"    type="source" position={Position.Top} />
<Handle id="right"  type="source" position={Position.Right} />
<Handle id="bottom" type="source" position={Position.Bottom} />
<Handle id="left"   type="source" position={Position.Left} />

<div
  bind:this={nodeEl}
  class="feature-node"
  class:dimmed
  class:in-cycle={inCycle}
  style:border-color={accent}
  style:background="linear-gradient(180deg, {tint} 0%, {tintEdge} 100%)"
  style:font-size="{fontPx}px"
  ondblclick={openInPanel}
  role="button"
  tabindex="0"
>
  <div class="status-dot" style:background={statusColor} title={data.status}></div>
  {#if orphan}
    <div class="badge orphan" title="No links — orphan">⌀</div>
  {:else if inCycle}
    <div class="badge cycle" title="Part of a depends_on cycle">⟳</div>
  {/if}
  <span class="label">{data.label}</span>
</div>

<style>
  .feature-node {
    position: relative;
    width: 100%;
    height: 100%;
    min-width: 220px;
    min-height: 100px;
    border: 2px solid;
    border-radius: 6px;
    padding: 0.6em 0.8em;            /* em-based so padding scales with font */
    color: #fff;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.7);
    font-weight: 600;
    line-height: 1.2;
    /* Centred label, status dot pinned to top-left corner so it doesn't fight
       the centre alignment. */
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    cursor: pointer;
    user-select: none;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
    overflow: hidden;
  }
  .feature-node:hover { filter: brightness(1.1); }
  .feature-node.dimmed {
    opacity: 0.18;
    filter: saturate(0.4);
  }
  .feature-node.dimmed:hover { opacity: 0.5; }
  .feature-node.in-cycle {
    box-shadow: 0 0 0 2px #cf4040, 0 2px 8px rgba(0, 0, 0, 0.4);
  }
  .badge {
    position: absolute;
    top: 0.3em;
    right: 0.3em;
    width: 1em;
    height: 1em;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 0.7em;
    font-weight: 700;
    line-height: 1;
    background: rgba(0, 0, 0, 0.55);
    border: 1px solid rgba(255, 255, 255, 0.6);
    color: #fff;
  }
  .badge.orphan { color: #ffd28a; }
  .badge.cycle { color: #ff8080; border-color: #cf4040; }
  .label {
    /* Allow long labels with spaces to wrap onto multiple lines once the node
       is tall enough; tight nodes ellipsis-clip via overflow on the parent. */
    overflow-wrap: anywhere;
    word-break: normal;
    max-width: 100%;
  }
  .status-dot {
    position: absolute;
    top: 0.4em;
    left: 0.4em;
    width: 0.55em;
    height: 0.55em;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, 0.6);
  }
</style>
