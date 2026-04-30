<script lang="ts">
  import { onMount } from 'svelte';
  import { getSceneTypes, invalidateConfigCaches, type SceneTypeDef } from '../lib/config';
  import { saveConfig } from '../lib/entity';
  import { toast } from '../lib/toast.svelte';

  let { onchanged }: { onchanged?: () => void } = $props();

  let rows = $state<SceneTypeDef[]>([]);
  let loaded = $state(false);

  onMount(async () => {
    rows = (await getSceneTypes()).map((t) => ({ ...t }));
    loaded = true;
  });

  function add() {
    rows.push({
      id: `type-${rows.length + 1}`,
      label: 'New type',
      emoji: '•',
      color: '#888888'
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
    // Mirror PinTypesEditor's validation: ids non-empty, unique, slug-shape.
    // scene_type ids land in scene frontmatter as `scene_type: <id>`, so
    // anything here must be safe to round-trip through YAML.
    const ids = rows.map((r) => r.id.trim());
    if (ids.some((id) => !id)) { toast.err('Every scene type needs an id'); return; }
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) { toast.err(`Duplicate id: ${id}`); return; }
      seen.add(id);
      if (!/^[a-z0-9_-]+$/i.test(id)) {
        toast.err(`Invalid id: ${id} — use letters, numbers, _ or -`);
        return;
      }
    }
    try {
      const out = rows.map((r) => ({
        id: r.id.trim(),
        label: (r.label ?? '').trim() || r.id.trim(),
        // Allow blank emoji — SceneNode falls back to '•' via sceneTypeMeta.
        emoji: (r.emoji ?? '').trim() || '•',
        color: r.color || '#888888'
      }));
      await saveConfig('scene_types.yaml', { scene_types: out });
      invalidateConfigCaches();
      onchanged?.();
      toast.ok(`Saved ${out.length} scene type${out.length === 1 ? '' : 's'}`);
    } catch (e) {
      toast.err(`Save failed: ${(e as Error).message}`);
    }
  }
</script>

<h3>Scene types</h3>
<p class="hint">
  Drives the Storyboard tab's type dropdown, filter chips, and card colours.
  <code>id</code> is the slug stored in scene frontmatter as <code>scene_type:</code> —
  keep it stable once scenes use it. Renaming an id orphans existing scenes (they'll
  show as "(unknown: …)" in the dropdown until you re-pick a type).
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
        <th>emoji</th>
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
          <td><input class="emoji" type="text" bind:value={r.emoji} maxlength="4" /></td>
          <td><input type="color" bind:value={r.color} /></td>
          <td><button class="del" onclick={() => remove(i)} title="Remove">✕</button></td>
        </tr>
      {/each}
    </tbody>
  </table>
  <div class="actions">
    <button onclick={add}>+ Add scene type</button>
    <button class="ok" onclick={save}>Save</button>
  </div>
{/if}

<style>
  td.reorder { white-space: nowrap; }
  td.reorder button { padding: 0.1rem 0.35rem; font-size: 0.7rem; }
  button:disabled { opacity: 0.3; cursor: not-allowed; }
  input.emoji { width: 3.5rem; text-align: center; font-size: 1rem; }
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
