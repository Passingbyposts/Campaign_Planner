<script lang="ts">
  import { onMount } from 'svelte';
  import { getTerrainBrushes, invalidateConfigCaches, type TerrainBrush } from '../lib/config';
  import { saveConfig } from '../lib/entity';
  import { toast } from '../lib/toast.svelte';

  let { onchanged }: { onchanged?: () => void } = $props();

  let rows = $state<TerrainBrush[]>([]);
  let loaded = $state(false);

  onMount(async () => {
    const brushes = await getTerrainBrushes();
    rows = brushes.map(b => ({
      ...b,
      kind: b.kind ?? 'polygon',
      width: b.width ?? 20,
      meander: b.meander ?? false,
      meander_amplitude: b.meander_amplitude ?? 80,
      meander_frequency: b.meander_frequency ?? 0.005
    }));
    loaded = true;
  });

  function add() {
    rows.push({
      id: `brush-${rows.length + 1}`,
      label: 'New brush',
      color: '#888888',
      fillOpacity: 0.4,
      kind: 'polygon',
      width: 20,
      meander: false,
      meander_amplitude: 80,
      meander_frequency: 0.005
    });
    rows = rows;
  }

  function remove(i: number) { rows.splice(i, 1); rows = rows; }
  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    const tmp = rows[i]; rows[i] = rows[j]; rows[j] = tmp;
    rows = rows;
  }

  async function save() {
    const ids = rows.map(r => r.id.trim());
    if (ids.some(id => !id)) { toast.err('Every brush needs an id'); return; }
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) { toast.err(`Duplicate id: ${id}`); return; }
      seen.add(id);
      if (!/^[a-z0-9_-]+$/i.test(id)) { toast.err(`Invalid id: ${id}`); return; }
    }
    try {
      const out = rows.map(r => {
        const o: Record<string, unknown> = {
          id: r.id, label: r.label, color: r.color, fillOpacity: r.fillOpacity,
          kind: r.kind ?? 'polygon'
        };
        if (r.kind === 'polyline') {
          o.width = r.width ?? 20;
          o.meander = !!r.meander;
          if (r.meander) {
            o.meander_amplitude = r.meander_amplitude ?? 80;
            o.meander_frequency = r.meander_frequency ?? 0.005;
          }
        }
        return o;
      });
      await saveConfig('terrain.yaml', { brushes: out });
      invalidateConfigCaches();
      onchanged?.();
      toast.ok(`Saved ${out.length} brushes`);
    } catch (e) {
      toast.err(`Save failed: ${(e as Error).message}`);
    }
  }
</script>

<h3>Terrain brushes</h3>
<p class="hint">
  Polygon brushes paint filled regions (water, forest, mountains). Polyline brushes
  draw lines with a configurable width — use these for rivers (turn meander on for an
  organic wobble) and roads.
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
        <th>kind</th>
        <th>colour</th>
        <th>opacity</th>
        <th>width</th>
        <th>meander</th>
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
          <td>
            <select bind:value={r.kind}>
              <option value="polygon">polygon</option>
              <option value="polyline">polyline</option>
            </select>
          </td>
          <td><input type="color" bind:value={r.color} /></td>
          <td><input type="number" min="0" max="1" step="0.05" bind:value={r.fillOpacity} /></td>
          <td>
            {#if r.kind === 'polyline'}
              <input type="number" min="1" bind:value={r.width} />
            {:else}
              <span class="dim">—</span>
            {/if}
          </td>
          <td>
            {#if r.kind === 'polyline'}
              <input type="checkbox" bind:checked={r.meander} />
            {:else}
              <span class="dim">—</span>
            {/if}
          </td>
          <td><button class="del" onclick={() => remove(i)} title="Remove">✕</button></td>
        </tr>
      {/each}
    </tbody>
  </table>
  <div class="actions">
    <button onclick={add}>+ Add brush</button>
    <button class="ok" onclick={save}>Save</button>
  </div>
{/if}

<style>
  td.reorder { white-space: nowrap; }
  td.reorder button { padding: 0.1rem 0.35rem; font-size: 0.7rem; }
  button:disabled { opacity: 0.3; cursor: not-allowed; }
  span.dim { color: var(--fg-dim); }
  select {
    padding: 0.4rem 0.55rem;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
    color: var(--fg);
    font-size: 0.82rem;
  }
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
