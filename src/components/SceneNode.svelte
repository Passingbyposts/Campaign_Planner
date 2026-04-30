<script lang="ts">
  import { Handle, Position } from '@xyflow/svelte';
  import { loadEntity } from '../lib/entity';
  import { selectEntity } from '../lib/store.svelte';
  import type { SceneTypeDef } from '../lib/sceneTypes';

  // `meta` is passed through xyflow `data` rather than imported as a static
  // map, so the user-edited scene_types.yaml drives the rendering. Falling
  // back here (rather than at render time) keeps the template simple — the
  // parent always supplies a meta, even if just a placeholder for an
  // unknown id.
  interface Data {
    label: string;
    status: 'stub' | 'drafted' | 'locked';
    sceneType: string;
    meta: SceneTypeDef;
    summary: string;
    isStart: boolean;     // no incoming edges → highlight as a starting point
    brokenRefs: number;   // count of leads_to + branches_to entries that don't exist
  }

  let { id, data }: { id: string; data: Data } = $props();

  // Status drives the border on the right edge — left border is the
  // scene_type colour, right border is the status colour, so a card carries
  // both signals at a glance.
  const statusColor = $derived(
    data.status === 'locked' ? '#d4af37'
    : data.status === 'drafted' ? '#5b8def'
    : '#7d7d86'
  );

  async function openInPanel() {
    const fresh = await loadEntity(id);
    if (fresh) selectEntity(fresh);
  }
</script>

<!-- Same 4-handle / connection-mode pattern as FeatureNode. With ConnectionMode.Loose
     in StoryboardTab, every handle acts as both source and target so the user can
     drag a connection from any side to any side. -->
<Handle id="top"    type="source" position={Position.Top} />
<Handle id="right"  type="source" position={Position.Right} />
<Handle id="bottom" type="source" position={Position.Bottom} />
<Handle id="left"   type="source" position={Position.Left} />

<div
  class="scene-node"
  class:start={data.isStart}
  class:stub={data.status === 'stub'}
  class:locked={data.status === 'locked'}
  style:--type-color={data.meta.color}
  style:--status-color={statusColor}
  ondblclick={openInPanel}
  role="button"
  tabindex="0"
  onkeydown={(e) => { if (e.key === 'Enter') void openInPanel(); }}
>
  <div class="head">
    <span class="emoji" aria-hidden="true">{data.meta.emoji}</span>
    <span class="name" title={data.label}>{data.label}</span>
    {#if data.brokenRefs > 0}
      <span class="warn" title="{data.brokenRefs} broken outgoing reference{data.brokenRefs === 1 ? '' : 's'}">⚠</span>
    {/if}
  </div>
  <div class="summary" title={data.summary}>
    {data.summary || '— no summary —'}
  </div>
  <div class="foot">
    <span class="chip" style:background={data.meta.color}>{data.meta.label}</span>
    <span class="status" data-s={data.status}>{data.status}</span>
    {#if data.isStart}
      <span class="start-tag" title="No scenes lead here — start of a path">start</span>
    {/if}
  </div>
</div>

<style>
  .scene-node {
    width: 240px;
    min-height: 100px;
    background: var(--bg-2, #1a1a1a);
    border: 1px solid var(--border, #333);
    border-left: 4px solid var(--type-color);
    border-right: 4px solid var(--status-color);
    border-radius: 6px;
    padding: 0.55rem 0.7rem;
    color: var(--fg, #ddd);
    cursor: pointer;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    user-select: none;
  }
  .scene-node:hover { filter: brightness(1.1); }
  .scene-node.start {
    box-shadow: 0 0 0 2px rgba(212, 175, 55, 0.4), 0 2px 8px rgba(0, 0, 0, 0.4);
  }
  .scene-node.stub { opacity: 0.85; }
  .scene-node.stub .name { color: var(--fg-dim, #aaa); }
  .scene-node.locked .name { color: #d4af37; }

  .head {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-weight: 600;
    line-height: 1.15;
  }
  .emoji { font-size: 1rem; line-height: 1; flex-shrink: 0; }
  .name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.92rem;
  }
  .warn {
    color: #ffd28a;
    font-size: 0.85rem;
    cursor: help;
  }
  .summary {
    font-size: 0.74rem;
    color: var(--fg-dim, #aaa);
    line-height: 1.3;
    /* Two-line clamp so summaries stay scannable at a glance. */
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    min-height: 1.9em;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 0.65rem;
  }
  .chip {
    color: #fff;
    padding: 0.1rem 0.45rem;
    border-radius: 99px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    font-weight: 600;
    font-size: 0.62rem;
    text-shadow: 0 1px 1px rgba(0, 0, 0, 0.5);
  }
  .status {
    text-transform: uppercase;
    letter-spacing: 0.05em;
    padding: 0.1rem 0.4rem;
    border-radius: 3px;
    background: var(--bg, #0e0e10);
    color: var(--fg-dim, #aaa);
    font-size: 0.6rem;
  }
  .status[data-s="locked"] { background: rgba(212,175,55,0.2); color: #d4af37; }
  .status[data-s="drafted"] { background: rgba(91,141,239,0.2); color: #8fb5ff; }
  .start-tag {
    margin-left: auto;
    color: #d4af37;
    font-size: 0.62rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
</style>
