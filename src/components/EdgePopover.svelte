<script lang="ts">
  // Floating popover anchored at a screen position. Caller decides what to
  // do on pick / remove — we just render the choices.

  import { EDGE_KINDS, EDGE_STYLE, type EdgeKind } from '../lib/edges';

  interface Props {
    open: boolean;
    x: number;
    y: number;
    currentKind: EdgeKind;
    onPick: (kind: EdgeKind) => void;
    onRemove: () => void;
    onClose: () => void;
  }
  let { open, x, y, currentKind, onPick, onRemove, onClose }: Props = $props();

  function handleBackdrop(ev: MouseEvent) {
    if (ev.target === ev.currentTarget) onClose();
  }
  function onKey(ev: KeyboardEvent) {
    if (ev.key === 'Escape') onClose();
  }
</script>

{#if open}
  <div
    class="backdrop"
    onclick={handleBackdrop}
    onkeydown={onKey}
    role="dialog"
    tabindex="-1"
  >
    <div class="pop" style:left="{x}px" style:top="{y}px">
      <div class="head">Link kind</div>
      {#each EDGE_KINDS as k}
        {@const s = EDGE_STYLE[k]}
        <button
          class="kind"
          class:active={k === currentKind}
          onclick={() => onPick(k)}
        >
          <span class="swatch" style:background={s.color}></span>
          <span class="label">{s.label}</span>
          {#if k === currentKind}<span class="check">●</span>{/if}
        </button>
      {/each}
      <div class="sep"></div>
      <button class="kind danger" onclick={onRemove}>Remove link</button>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 1500;
    background: transparent;
  }
  .pop {
    position: absolute;
    transform: translate(-50%, 8px);
    background: var(--bg-2);
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 0.35rem;
    min-width: 200px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
  }
  .head {
    font-size: 0.65rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--fg-dim);
    padding: 0.2rem 0.4rem 0.3rem;
  }
  .kind {
    display: grid;
    grid-template-columns: 14px 1fr auto;
    gap: 0.5rem;
    align-items: center;
    background: transparent;
    border: 1px solid transparent;
    color: var(--fg);
    text-align: left;
    padding: 0.3rem 0.5rem;
    border-radius: 3px;
    cursor: pointer;
    font-size: 0.82rem;
  }
  .kind:hover { background: var(--bg-3); }
  .kind.active { background: var(--bg-3); border-color: var(--accent-dim); }
  .swatch { width: 10px; height: 10px; border-radius: 2px; }
  .check { color: var(--accent); font-size: 0.7rem; }
  .sep {
    height: 1px;
    background: var(--border);
    margin: 0.25rem 0.2rem;
  }
  .kind.danger { color: #ff8080; }
  .kind.danger:hover { background: rgba(176, 48, 48, 0.18); }
</style>
