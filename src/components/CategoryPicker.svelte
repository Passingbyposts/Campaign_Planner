<script lang="ts" generics="T extends { id: string; label: string; color: string; group?: string }">
  // Generic picker for pin types and terrain brushes. Search + grouped
  // accordion + recents row. Reused by MapTab for both "Pins" and "Terrain"
  // toolbars so the UX is consistent.

  interface Props {
    items: T[];
    selectedId?: string | null;
    onselect: (item: T) => void;
    /** localStorage key for persisting collapsed groups + recents. */
    storageKey: string;
    /** Optional label shown on the picker handle. */
    title?: string;
    /** When true, picker is open. Two-way bindable. */
    open?: boolean;
  }

  let { items, selectedId = null, onselect, storageKey, title = 'Pick', open = $bindable(false) }: Props = $props();

  let query = $state('');
  let recents = $state<string[]>([]);
  let collapsed = $state<Set<string>>(new Set());
  let pickerEl: HTMLDivElement | undefined = $state();

  // Hydrate persisted state on mount.
  $effect(() => {
    try {
      const raw = localStorage.getItem(`${storageKey}.recents`);
      if (raw) recents = JSON.parse(raw);
      const cRaw = localStorage.getItem(`${storageKey}.collapsed`);
      if (cRaw) collapsed = new Set(JSON.parse(cRaw));
    } catch { /* localStorage may be unavailable */ }
  });

  function persistRecents() {
    try { localStorage.setItem(`${storageKey}.recents`, JSON.stringify(recents)); } catch {}
  }
  function persistCollapsed() {
    try { localStorage.setItem(`${storageKey}.collapsed`, JSON.stringify(Array.from(collapsed))); } catch {}
  }

  // Group items by `group` field, preserving insertion order within each group.
  const grouped = $derived.by(() => {
    const buckets = new Map<string, T[]>();
    for (const it of items) {
      const g = (it.group && it.group.trim()) || 'Other';
      if (!buckets.has(g)) buckets.set(g, []);
      buckets.get(g)!.push(it);
    }
    return Array.from(buckets, ([name, items]) => ({ name, items }));
  });

  const filteredGroups = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return grouped;
    return grouped
      .map(g => ({ name: g.name, items: g.items.filter(i => i.label.toLowerCase().includes(q) || i.id.toLowerCase().includes(q)) }))
      .filter(g => g.items.length > 0);
  });

  const recentItems = $derived.by(() => {
    const byId = new Map(items.map(i => [i.id, i]));
    return recents.map(id => byId.get(id)).filter((x): x is T => !!x).slice(0, 5);
  });

  const selectedItem = $derived(items.find(i => i.id === selectedId));

  function pick(item: T) {
    onselect(item);
    // Bump to front of recents.
    recents = [item.id, ...recents.filter(id => id !== item.id)].slice(0, 8);
    persistRecents();
  }

  function toggleGroup(name: string) {
    if (collapsed.has(name)) collapsed.delete(name);
    else collapsed.add(name);
    collapsed = new Set(collapsed);
    persistCollapsed();
  }

  function onDocClick(ev: MouseEvent) {
    if (!open || !pickerEl) return;
    if (!pickerEl.contains(ev.target as Node)) open = false;
  }

  function onKey(ev: KeyboardEvent) {
    if (open && ev.key === 'Escape') { open = false; }
  }
</script>

<svelte:window onmousedown={onDocClick} onkeydown={onKey} />

<div class="picker" bind:this={pickerEl}>
  <button class="handle" class:active={!!selectedItem} onclick={() => (open = !open)} title={title}>
    {#if selectedItem}
      <span class="swatch" style:background={selectedItem.color}></span>
      <span class="label">{selectedItem.label}</span>
    {:else}
      <span class="placeholder">{title}</span>
    {/if}
    <span class="caret">▾</span>
  </button>

  {#if open}
    <div class="dropdown" role="listbox">
      <input
        class="search"
        type="search"
        bind:value={query}
        placeholder="Search…"
        autofocus
      />

      {#if recentItems.length > 0 && !query}
        <div class="section">
          <div class="section-head">Recent</div>
          <div class="row">
            {#each recentItems as it (it.id)}
              <button class="chip" class:selected={it.id === selectedId} onclick={() => pick(it)}>
                <span class="swatch" style:background={it.color}></span>
                {it.label}
              </button>
            {/each}
          </div>
        </div>
      {/if}

      {#if filteredGroups.length === 0}
        <div class="empty">No matches.</div>
      {:else}
        {#each filteredGroups as g (g.name)}
          {@const isCollapsed = collapsed.has(g.name) && !query}
          <div class="section">
            <button class="section-head clickable" onclick={() => toggleGroup(g.name)}>
              <span class="caret-mini">{isCollapsed ? '▸' : '▾'}</span>
              {g.name} <span class="count">({g.items.length})</span>
            </button>
            {#if !isCollapsed}
              <div class="row">
                {#each g.items as it (it.id)}
                  <button class="chip" class:selected={it.id === selectedId} onclick={() => pick(it)}>
                    <span class="swatch" style:background={it.color}></span>
                    {it.label}
                  </button>
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      {/if}
    </div>
  {/if}
</div>

<style>
  .picker { position: relative; display: inline-block; }
  .handle {
    display: flex; align-items: center; gap: 0.4rem;
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--fg);
    border-radius: 4px;
    padding: 0.3rem 0.55rem;
    font-size: 0.8rem;
    cursor: pointer;
    min-width: 130px;
  }
  .handle.active { border-color: var(--accent); color: var(--accent); }
  .handle:hover { border-color: var(--accent-dim); }
  .handle .placeholder { color: var(--fg-dim); }
  .handle .caret { margin-left: auto; font-size: 0.7rem; color: var(--fg-dim); }
  .swatch {
    display: inline-block; width: 12px; height: 12px;
    border-radius: 3px; border: 1px solid rgba(255,255,255,0.15);
  }
  .dropdown {
    position: absolute; top: calc(100% + 4px); left: 0;
    background: var(--bg-2);
    border: 1px solid var(--border);
    border-radius: 6px;
    width: 320px; max-height: 360px; overflow-y: auto;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
    z-index: 4500;
    padding: 0.5rem;
  }
  .search {
    width: 100%; box-sizing: border-box;
    padding: 0.35rem 0.55rem;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
    color: var(--fg);
    font-size: 0.8rem;
    margin-bottom: 0.4rem;
  }
  .search:focus { outline: none; border-color: var(--accent); }
  .section { margin-bottom: 0.5rem; }
  .section-head {
    font-size: 0.7rem; color: var(--fg-dim);
    text-transform: uppercase; letter-spacing: 0.05em;
    padding: 0.2rem 0.1rem;
    background: none; border: none;
    width: 100%; text-align: left;
  }
  .section-head.clickable { cursor: pointer; }
  .section-head.clickable:hover { color: var(--fg); }
  .caret-mini { display: inline-block; width: 10px; }
  .count { color: var(--fg-dim); }
  .row { display: flex; flex-wrap: wrap; gap: 0.3rem; }
  .chip {
    display: inline-flex; align-items: center; gap: 0.3rem;
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--fg);
    border-radius: 3px;
    padding: 0.25rem 0.5rem;
    font-size: 0.78rem;
    cursor: pointer;
  }
  .chip:hover { border-color: var(--accent-dim); }
  .chip.selected { border-color: var(--accent); color: var(--accent); }
  .empty { color: var(--fg-dim); font-size: 0.8rem; padding: 0.4rem; }
</style>
