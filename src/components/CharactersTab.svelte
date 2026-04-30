<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte';
  import { listEntities, loadEntity, saveEntity, makeSlug, today, displayName, type Entity } from '../lib/entity';
  import { selectEntity, selected } from '../lib/store.svelte';
  import { toast } from '../lib/toast.svelte';
  import { templateFor } from '../lib/templates';

  let entities: Entity[] = $state([]);
  let search = $state('');
  let roleFilter = $state('');
  let creating = $state(false);
  let newName = $state('');
  let newNameInput: HTMLInputElement | undefined = $state();

  async function refresh() {
    const files = await listEntities('characters');
    const loaded: Entity[] = [];
    for (const rel of files) {
      if (!rel.endsWith('.md')) continue;
      const path = `characters/${rel}`;
      const e = await loadEntity(path);
      if (e) loaded.push(e);
    }
    entities = loaded;
  }

  async function startCreate() {
    creating = true;
    newName = '';
    await tick();
    newNameInput?.focus();
  }

  function cancelCreate() {
    creating = false;
    newName = '';
  }

  async function commitCreate() {
    const name = newName.trim();
    if (!name) return;
    const slug = makeSlug(name);
    const path = `characters/${slug}.md`;
    if (entities.some((e) => e.path === path)) {
      toast.err(`${slug} already exists`);
      return;
    }
    const tpl = templateFor('character');
    const e: Entity = {
      path,
      frontmatter: {
        id: slug,
        name,
        type: 'character',
        status: 'stub',
        created: today(),
        updated: today(),
        tags: [],
        related: [],
        ...(tpl.frontmatter ?? {})
      },
      body: tpl.body(name)
    };
    try {
      await saveEntity(e);
      toast.ok(`Created ${path}`);
    } catch (err) {
      toast.err(`Save failed: ${(err as Error).message}`);
      return;
    }
    creating = false;
    newName = '';
    await refresh();
    selectEntity(e);
  }

  function onCreateKey(ev: KeyboardEvent) {
    if (ev.key === 'Enter') { ev.preventDefault(); void commitCreate(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); cancelCreate(); }
  }

  async function openCard(path: string) {
    const fresh = await loadEntity(path);
    if (fresh) selectEntity(fresh);
  }

  function onEntityChanged(_ev: Event) { void refresh(); }

  // Keep the local list in sync if the side panel modifies the active char.
  function onEntitySaved(ev: Event) {
    const path = (ev as CustomEvent<string>).detail;
    if (!path.startsWith('characters/')) return;
    const sel = selected.entity;
    if (!sel) return;
    const i = entities.findIndex((e) => e.path === path);
    if (i >= 0) {
      entities[i] = sel;
      entities = [...entities];
    } else {
      void refresh();
    }
  }

  let roles = $derived.by(() => {
    const s = new Set<string>();
    for (const e of entities) {
      const r = e.frontmatter.role as string | undefined;
      if (r) s.add(r);
    }
    return [...s].sort();
  });

  let filtered = $derived.by(() => {
    const q = search.trim().toLowerCase();
    return entities.filter((e) => {
      if (roleFilter && (e.frontmatter.role as string) !== roleFilter) return false;
      if (!q) return true;
      const id = ((e.frontmatter.id as string) ?? '').toLowerCase();
      const name = displayName(e.frontmatter).toLowerCase();
      const tags = ((e.frontmatter.tags as string[]) ?? []).join(' ').toLowerCase();
      const role = ((e.frontmatter.role as string) ?? '').toLowerCase();
      const body = e.body.toLowerCase();
      return id.includes(q) || name.includes(q) || tags.includes(q) || role.includes(q) || body.includes(q);
    });
  });

  function portraitOf(e: Entity): string | null {
    const imgs = (e.frontmatter.images as string[]) ?? [];
    return imgs[0] ? `/${imgs[0]}` : null;
  }

  onMount(async () => {
    await refresh();
    window.addEventListener('entity:saved', onEntitySaved as EventListener);
    window.addEventListener('entity:deleted', onEntityChanged);
  });

  onDestroy(() => {
    window.removeEventListener('entity:saved', onEntitySaved as EventListener);
    window.removeEventListener('entity:deleted', onEntityChanged);
  });
</script>

<div class="wrap">
  <div class="toolbar">
    {#if creating}
      <input
        bind:this={newNameInput}
        bind:value={newName}
        onkeydown={onCreateKey}
        onblur={() => { if (!newName.trim()) cancelCreate(); }}
        placeholder="character name…"
        class="new-input"
      />
      <button class="ok" onclick={commitCreate} title="Create (Enter)">✓</button>
      <button onclick={cancelCreate} title="Cancel (Esc)">×</button>
    {:else}
      <button onclick={startCreate}>+ New character</button>
    {/if}
    <input
      class="search"
      type="search"
      bind:value={search}
      placeholder="Search name / role / tag / body…"
    />
    <select bind:value={roleFilter}>
      <option value="">All roles</option>
      {#each roles as r}
        <option value={r}>{r}</option>
      {/each}
    </select>
    <span class="count">{filtered.length} / {entities.length}</span>
  </div>

  <div class="grid">
    {#each filtered as e (e.path)}
      {@const fm = e.frontmatter}
      {@const status = (fm.status as string) ?? 'stub'}
      {@const accent = (fm.color as string) ?? (status === 'locked' ? '#d4af37' : status === 'drafted' ? '#3a8fb7' : '#666')}
      {@const portrait = portraitOf(e)}
      {@const dn = displayName(fm)}
      <button class="card" onclick={() => openCard(e.path)} style:--accent={accent}>
        <div class="portrait">
          {#if portrait}
            <img src={portrait} alt={dn} />
          {:else}
            <div class="placeholder">{(dn[0] ?? '?').toUpperCase()}</div>
          {/if}
        </div>
        <div class="meta">
          <div class="name">{dn}</div>
          {#if fm.role}
            <div class="role">{fm.role}</div>
          {/if}
          <div class="badges">
            <span class="badge" data-s={status}>{status}</span>
            {#if (fm.tags as string[])?.length}
              {#each (fm.tags as string[]).slice(0, 3) as t}
                <span class="tag">{t}</span>
              {/each}
            {/if}
          </div>
        </div>
      </button>
    {:else}
      <div class="empty">
        {#if search || roleFilter}
          No matches. Adjust the filter.
        {:else}
          No characters. Click <b>+ New character</b>.
        {/if}
      </div>
    {/each}
  </div>
</div>

<style>
  .wrap {
    display: grid;
    grid-template-rows: auto 1fr;
    height: 100%;
  }
  .toolbar {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    padding: 0.5rem 0.75rem;
    background: var(--bg-2);
    border-bottom: 1px solid var(--border);
  }
  .search { flex: 1; max-width: 400px; }
  .new-input { width: 220px; }
  .ok { background: var(--accent-dim); color: #fff; border-color: var(--accent); }
  .count { margin-left: auto; font-size: 0.78rem; color: var(--fg-dim); }
  .grid {
    overflow-y: auto;
    padding: 0.75rem;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 0.6rem;
    align-content: start;
  }
  .card {
    text-align: left;
    background: var(--bg-2);
    border: 1px solid var(--border);
    border-left: 3px solid var(--accent);
    border-radius: 6px;
    padding: 0.6rem;
    color: var(--fg);
    cursor: pointer;
    display: grid;
    grid-template-columns: 56px 1fr;
    gap: 0.6rem;
    align-items: center;
    min-height: 80px;
  }
  .card:hover { background: var(--bg-3); }
  .portrait {
    width: 56px;
    height: 56px;
    border-radius: 50%;
    overflow: hidden;
    background: var(--bg-3);
    border: 2px solid var(--accent);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .portrait img { width: 100%; height: 100%; object-fit: cover; }
  .placeholder {
    font-size: 1.3rem;
    font-weight: 600;
    color: var(--fg-dim);
  }
  .meta { min-width: 0; display: flex; flex-direction: column; gap: 0.2rem; }
  .name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .role { font-size: 0.75rem; color: var(--fg-dim); text-transform: uppercase; letter-spacing: 0.05em; }
  .badges { display: flex; gap: 0.25rem; flex-wrap: wrap; margin-top: 0.2rem; }
  .badge {
    font-size: 0.62rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    padding: 0.1rem 0.35rem;
    border-radius: 3px;
    background: var(--bg);
    color: var(--fg-dim);
  }
  .badge[data-s="locked"] { background: rgba(212,175,55,0.2); color: #d4af37; }
  .badge[data-s="drafted"] { background: rgba(58,143,183,0.2); color: #69b8e0; }
  .tag { font-size: 0.62rem; background: var(--bg); padding: 0.1rem 0.35rem; border-radius: 3px; color: var(--fg-dim); }
  .empty { grid-column: 1 / -1; padding: 2rem; text-align: center; color: var(--fg-dim); font-size: 0.9rem; }
</style>
