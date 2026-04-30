<script lang="ts">
  import { tick } from 'svelte';
  import { search, type IndexEntry } from '../lib/index.svelte';
  import { loadEntity } from '../lib/entity';
  import { selectEntity } from '../lib/store.svelte';

  let { open = $bindable(false) }: { open?: boolean } = $props();

  let query = $state('');
  let cursor = $state(0);
  let inputEl: HTMLInputElement | undefined = $state();

  let results = $derived.by(() => {
    if (!query.trim()) return [];
    return search(query, 30);
  });

  $effect(() => {
    if (open) {
      query = '';
      cursor = 0;
      // Focus on next tick so the input exists in the DOM.
      void tick().then(() => inputEl?.focus());
    }
  });

  $effect(() => {
    // Clamp cursor when results change.
    if (cursor >= results.length) cursor = Math.max(0, results.length - 1);
  });

  async function pick(e: IndexEntry) {
    open = false;
    const fresh = await loadEntity(e.path);
    if (fresh) selectEntity(fresh);
  }

  function onKey(ev: KeyboardEvent) {
    if (ev.key === 'Escape') { ev.preventDefault(); open = false; }
    else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      cursor = Math.min(results.length - 1, cursor + 1);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      cursor = Math.max(0, cursor - 1);
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      const r = results[cursor];
      if (r) void pick(r);
    }
  }

  function typeColor(t: string): string {
    if (t === 'feature') return '#3a8fb7';
    if (t === 'character') return '#b07da8';
    if (t === 'decision') return '#d4af37';
    if (t === 'canon') return '#8a7322';
    if (t === 'region') return '#5e8c5b';
    if (t === 'faction') return '#b03030';
    if (t === 'lore') return '#9b8455';
    return '#888';
  }
</script>

{#if open}
  <div class="overlay" onclick={() => (open = false)} role="presentation">
    <div class="palette" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
      <div class="head">
        <input
          bind:this={inputEl}
          bind:value={query}
          onkeydown={onKey}
          placeholder="Search by id, title, tag, or body…"
          autocomplete="off"
        />
        <span class="hint">↑↓ navigate · Enter open · Esc close</span>
      </div>
      <div class="results">
        {#if !query.trim()}
          <div class="empty">Type to search across all entity types.</div>
        {:else if results.length === 0}
          <div class="empty">No matches.</div>
        {:else}
          {#each results as e, i}
            <button
              class="row"
              class:active={i === cursor}
              onclick={() => pick(e)}
              onmouseenter={() => (cursor = i)}
            >
              <span class="dot" style:background={typeColor(e.type)}></span>
              <span class="type">{e.type}</span>
              <span class="title">{e.title}</span>
              <span class="path">{e.path}</span>
            </button>
          {/each}
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 12vh;
    z-index: 5500;
    backdrop-filter: blur(2px);
  }
  .palette {
    width: 720px;
    max-width: 92vw;
    background: var(--bg-2);
    border: 1px solid var(--border);
    border-radius: 6px;
    overflow: hidden;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.7);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.5rem 0.75rem;
    border-bottom: 1px solid var(--border);
  }
  .head input {
    flex: 1;
    background: transparent;
    border: none;
    color: var(--fg);
    font-size: 1rem;
    outline: none;
    padding: 0.4rem 0;
  }
  .hint { font-size: 0.7rem; color: var(--fg-dim); }
  .results { max-height: 60vh; overflow-y: auto; padding: 0.3rem; }
  .empty { padding: 1rem; text-align: center; color: var(--fg-dim); }
  .row {
    display: grid;
    grid-template-columns: auto 80px 1fr auto;
    gap: 0.6rem;
    align-items: center;
    width: 100%;
    text-align: left;
    background: transparent;
    border: 1px solid transparent;
    color: var(--fg);
    padding: 0.4rem 0.6rem;
    border-radius: 4px;
    cursor: pointer;
  }
  .row.active { background: var(--bg-3); border-color: var(--accent-dim); }
  .dot { width: 8px; height: 8px; border-radius: 50%; }
  .type {
    font-size: 0.68rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--fg-dim);
  }
  .title { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .path {
    font-family: ui-monospace, monospace;
    font-size: 0.7rem;
    color: var(--fg-dim);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 220px;
  }
</style>
