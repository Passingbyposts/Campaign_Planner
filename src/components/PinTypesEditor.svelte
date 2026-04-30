<script lang="ts">
  import { onMount } from 'svelte';
  import { getCategories, invalidateConfigCaches, type PinCategory } from '../lib/config';
  import { saveConfig } from '../lib/entity';
  import { toast } from '../lib/toast.svelte';

  let { onchanged }: { onchanged?: () => void } = $props();

  let rows = $state<PinCategory[]>([]);
  let loaded = $state(false);

  onMount(async () => {
    const cats = await getCategories();
    rows = cats.map(c => ({ ...c, group: c.group ?? '' }));
    loaded = true;
  });

  function add() {
    rows.push({
      id: `type-${rows.length + 1}`,
      label: 'New type',
      dir: 'locations',
      color: '#888888',
      icon: '',
      group: ''
    });
    rows = rows;
  }

  function remove(i: number) {
    rows.splice(i, 1);
    rows = rows;
  }

  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    const tmp = rows[i];
    rows[i] = rows[j];
    rows[j] = tmp;
    rows = rows;
  }

  async function save() {
    // Validate ids: non-empty, unique, slug-shape
    const ids = rows.map(r => r.id.trim());
    if (ids.some(id => !id)) { toast.err('Every pin type needs an id'); return; }
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) { toast.err(`Duplicate id: ${id}`); return; }
      seen.add(id);
      if (!/^[a-z0-9_-]+$/i.test(id)) { toast.err(`Invalid id: ${id} — use letters, numbers, _ or -`); return; }
    }
    try {
      // Strip empty `group` and empty `icon` so the yaml stays clean — and
      // so a blank icon doesn't trip the marker renderer (it'd try to call
      // toUpperCase on `""[0]` which is undefined).
      const out = rows.map(r => {
        const o: Record<string, unknown> = { id: r.id, label: r.label, dir: r.dir, color: r.color };
        if (r.icon && r.icon.trim()) o.icon = r.icon.trim();
        if (r.group && r.group.trim()) o.group = r.group.trim();
        return o;
      });
      await saveConfig('categories.yaml', { categories: out });
      invalidateConfigCaches();
      onchanged?.();
      toast.ok(`Saved ${out.length} pin types`);
    } catch (e) {
      toast.err(`Save failed: ${(e as Error).message}`);
    }
  }
</script>

<h3>Pin types</h3>
<p class="hint">
  Each entry becomes a button in the Map tab toolbar. <code>id</code> is the entity type
  written into frontmatter — keep it stable once pins exist that use it. <code>dir</code>
  is the subfolder under <code>data/</code> (usually <code>locations</code>). <code>group</code>
  organises types in the picker (e.g. "Settlements", "Adventure sites").
</p>

{#if !loaded}
  <div class="hint">Loading…</div>
{:else}
  <table class="rows">
    <thead>
      <tr>
        <th></th>
        <th>id</th>
        <th>label</th>
        <th>dir</th>
        <th>group</th>
        <th>colour</th>
        <th></th>
      </tr>
    </thead>
    <tbody>
      {#each rows as r, i}
        <tr>
          <td class="reorder">
            <button class="del" onclick={() => move(i, -1)} disabled={i === 0} title="Move up">↑</button>
            <button class="del" onclick={() => move(i, 1)} disabled={i === rows.length - 1} title="Move down">↓</button>
          </td>
          <td><input type="text" bind:value={r.id} /></td>
          <td><input type="text" bind:value={r.label} /></td>
          <td><input type="text" bind:value={r.dir} /></td>
          <td><input type="text" bind:value={r.group} placeholder="(none)" /></td>
          <td><input type="color" bind:value={r.color} /></td>
          <td><button class="del" onclick={() => remove(i)} title="Remove">✕</button></td>
        </tr>
      {/each}
    </tbody>
  </table>
  <div class="actions">
    <button onclick={add}>+ Add pin type</button>
    <button class="ok" onclick={save}>Save</button>
  </div>
{/if}

<style>
  td.reorder { white-space: nowrap; }
  td.reorder button { padding: 0.1rem 0.35rem; font-size: 0.7rem; }
  button:disabled { opacity: 0.3; cursor: not-allowed; }
  .actions {
    display: flex; gap: 0.5rem; justify-content: flex-end;
    margin-top: 1rem;
  }
  button.ok { background: var(--accent-dim); color: #fff; border-color: var(--accent); }
  button.del {
    background: transparent; border: none; color: var(--fg-dim);
    cursor: pointer; padding: 0.2rem 0.4rem; font-size: 0.85rem;
  }
  button.del:hover:not(:disabled) { color: var(--fg); }
</style>
