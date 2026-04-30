<script lang="ts">
  import { onMount } from 'svelte';
  import {
    refreshMapsList, getAvailableMaps, setActiveMap, activeMap,
    type MapEntity
  } from '../lib/activeMap.svelte';
  import { settings, clearPendingParentPin } from '../lib/settings.svelte';
  import { saveEntity, deleteEntity, loadEntity, makeSlug, today } from '../lib/entity';
  import { listEntities } from '../lib/entity';
  import { templateFor } from '../lib/templates';
  import { worldConfig, mapConfig } from '../lib/config';
  import { toast } from '../lib/toast.svelte';
  import { confirmDialog } from '../lib/confirm.svelte';
  import { promptDialog } from '../lib/prompt.svelte';

  let { onchanged }: { onchanged?: () => void } = $props();

  let rows = $state<MapEntity[]>([]);
  let loaded = $state(false);
  let pinEntries = $state<Array<{ id: string; name: string }>>([]);

  async function reload() {
    await refreshMapsList();
    rows = getAvailableMaps().map((m) => ({ ...m }));
    // Build a quick id→name list for the parent_pin dropdowns. Loading every
    // location's frontmatter is overkill — use the existing index? For
    // simplicity, just list ids. (CommandPalette and the SidePanel already
    // populate the index globally, so id resolution is fine.)
    try {
      const files = await listEntities('locations');
      const out: Array<{ id: string; name: string }> = [];
      for (const rel of files) {
        if (!rel.endsWith('.md')) continue;
        const id = rel.replace(/\.md$/, '');
        const ent = await loadEntity(`locations/${rel}`);
        const name = (ent?.frontmatter.name as string | undefined) ?? id;
        out.push({ id, name });
      }
      out.sort((a, b) => a.name.localeCompare(b.name));
      pinEntries = out;
    } catch (e) {
      console.warn('listEntities locations failed:', (e as Error).message);
      pinEntries = [];
    }
    loaded = true;
  }

  onMount(reload);

  // If the user clicked "+ New sub-map" on the SidePanel, the settings state
  // carries a `pendingParentPin`. On open of this tab we auto-add a fresh
  // map row pre-filled with that parent and clear the hint.
  $effect(() => {
    if (loaded && settings.pendingParentPin) {
      const parent = settings.pendingParentPin;
      clearPendingParentPin();
      void addMapForParent(parent);
    }
  });

  async function addMap() {
    const name = (await promptDialog({
      title: 'New map',
      placeholder: 'World, Riverhold, Crypt of Echoes…',
      okLabel: 'Create'
    }))?.trim();
    if (!name) return;
    await createMap(name, null);
  }

  async function addMapForParent(parentPinId: string) {
    const pin = pinEntries.find((p) => p.id === parentPinId);
    const suggested = pin ? `${pin.name} interior` : '';
    const name = (await promptDialog({
      title: 'New sub-map',
      body: `Sub-map of pin "${pin?.name ?? parentPinId}".`,
      placeholder: suggested || 'Sub-map name',
      initial: suggested,
      okLabel: 'Create'
    }))?.trim();
    if (!name) return;
    await createMap(name, parentPinId);
  }

  async function createMap(name: string, parentPin: string | null) {
    const id = makeSlug(name);
    if (rows.some((r) => r.id === id)) {
      toast.err(`A map with id '${id}' already exists`);
      return;
    }
    const w = worldConfig();
    const parentMap = parentPin ? activeMap.id : null;
    // Sub-maps default to a smaller area than the world default — a city
    // interior, dungeon, or building usually wants 1-2 km², not 144 km².
    // The user can change this in the Settings → Maps row after creating.
    const defaultSize = parentPin ? 1500 : w.size;
    const tpl = templateFor('map');
    try {
      await saveEntity({
        path: `maps/${id}.md`,
        frontmatter: {
          id,
          name,
          type: 'map',
          status: 'drafted',
          created: today(),
          updated: today(),
          image: `${id}.png`,
          size: defaultSize,
          unit: w.unit,
          unit_symbol: w.unit_symbol,
          parent_pin: parentPin,
          parent_map: parentMap
        },
        body: tpl.body(name)
      });
      // If this map was created from a pin's "+ New" shortcut, also wire
      // child_map back into that pin so drill-down works without the user
      // having to manually link them.
      if (parentPin) {
        try {
          const pin = await loadEntity(`locations/${parentPin}.md`);
          if (pin) {
            (pin.frontmatter as Record<string, unknown>).child_map = id;
            await saveEntity(pin);
          }
        } catch (e) {
          console.warn('failed to auto-link child_map on parent pin:', (e as Error).message);
        }
      }
      toast.ok(`Created map '${name}'`);
      await reload();
      onchanged?.();
    } catch (e) {
      toast.err(`Create failed: ${(e as Error).message}`);
    }
  }

  async function saveRow(r: MapEntity) {
    try {
      const ent = (await loadEntity(`maps/${r.id}.md`));
      if (!ent) {
        toast.err(`Map '${r.id}' not found on disk`);
        return;
      }
      ent.frontmatter = {
        ...ent.frontmatter,
        id: r.id,
        type: 'map',
        name: r.name,
        image: r.image,
        size: r.size,
        unit: r.unit,
        unit_symbol: r.unit_symbol,
        parent_pin: r.parent_pin,
        parent_map: r.parent_map
      };
      await saveEntity(ent);
      toast.ok(`Saved ${r.name}`);
      await refreshMapsList();
      onchanged?.();
    } catch (e) {
      toast.err(`Save failed: ${(e as Error).message}`);
    }
  }

  async function deleteRow(r: MapEntity, i: number) {
    // Block if any pin references this map (either as `map` or `child_map`).
    const files = await listEntities('locations');
    const refs: string[] = [];
    for (const rel of files) {
      if (!rel.endsWith('.md')) continue;
      const ent = await loadEntity(`locations/${rel}`);
      if (!ent) continue;
      const m = ent.frontmatter.map as string | undefined;
      const cm = ent.frontmatter.child_map as string | undefined;
      if (m === r.id || cm === r.id) refs.push(ent.frontmatter.id as string ?? rel);
    }
    if (refs.length > 0) {
      toast.err(`Can't delete '${r.name}' — referenced by ${refs.length} pin(s). Reassign them first.`);
      return;
    }
    const ok = await confirmDialog({
      title: `Delete '${r.name}'?`,
      body: `Removes data/maps/${r.id}.md (terrain at data/terrain/${r.id}.geojson is not deleted).`,
      okLabel: 'Delete',
      danger: true
    });
    if (!ok) return;
    try {
      await deleteEntity(`maps/${r.id}.md`);
      rows.splice(i, 1);
      rows = rows;
      await refreshMapsList();
      onchanged?.();
      toast.ok(`Deleted '${r.name}'`);
      // If the active map was deleted, switch to the first remaining one.
      if (activeMap.id === r.id) {
        const remaining = getAvailableMaps();
        if (remaining.length > 0) await setActiveMap(remaining[0].id);
      }
    } catch (e) {
      toast.err(`Delete failed: ${(e as Error).message}`);
    }
  }

  async function uploadImage(ev: Event, r: MapEntity, i: number) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const target = r.image || `${r.id}.png`;
    try {
      const res = await fetch(`/assets/maps/${target}`, {
        method: 'PUT',
        headers: { 'content-type': file.type || 'image/png' },
        body: file
      });
      if (!res.ok) throw new Error(`upload ${res.status}`);
      r.image = target;
      rows[i] = { ...r };
      await saveRow(r);
      toast.ok(`Uploaded ${target}`);
    } catch (e) {
      toast.err(`Upload failed: ${(e as Error).message}`);
    } finally {
      input.value = '';
    }
  }
</script>

<h3>Maps</h3>
<p class="hint">
  Each map is a separate canvas with its own backdrop image and pins. Top-level
  maps have <code>parent_pin: (none)</code>; sub-maps reference a pin on a
  parent map for drill-down navigation.
</p>

{#if !loaded}
  <div class="hint">Loading…</div>
{:else}
  <table class="rows">
    <thead>
      <tr>
        <th>id</th>
        <th>name</th>
        <th>image</th>
        <th>size</th>
        <th>unit</th>
        <th>parent pin</th>
        <th></th>
      </tr>
    </thead>
    <tbody>
      {#each rows as r, i (r.id)}
        <tr>
          <td><code>{r.id}</code></td>
          <td><input type="text" bind:value={r.name} /></td>
          <td>
            <span class="img-cell">
              <input type="text" bind:value={r.image} />
              <label class="up" title="Upload PNG">
                ⬆
                <input type="file" accept="image/*" onchange={(e) => uploadImage(e, r, i)} hidden />
              </label>
            </span>
          </td>
          <td><input type="number" min="100" bind:value={r.size} /></td>
          <td><input type="text" bind:value={r.unit_symbol} /></td>
          <td>
            <select bind:value={r.parent_pin}>
              <option value={null}>(top-level)</option>
              {#each pinEntries as p (p.id)}
                <option value={p.id}>{p.name}</option>
              {/each}
            </select>
          </td>
          <td>
            <button class="del" onclick={() => saveRow(r)} title="Save">💾</button>
            <button class="del" onclick={() => deleteRow(r, i)} title="Delete">✕</button>
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
  <div class="actions">
    <button onclick={addMap}>+ Add map</button>
  </div>
{/if}

<style>
  code {
    font-family: ui-monospace, monospace;
    font-size: 0.78rem;
    color: var(--fg-dim);
  }
  .img-cell { display: flex; gap: 0.3rem; align-items: center; }
  .up {
    cursor: pointer;
    color: var(--fg-dim);
    padding: 0.2rem 0.35rem;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg);
    font-size: 0.85rem;
  }
  .up:hover { color: var(--fg); }
  .actions {
    display: flex; gap: 0.5rem; justify-content: flex-end;
    margin-top: 1rem;
  }
  button.del {
    background: transparent; border: none; color: var(--fg-dim);
    cursor: pointer; padding: 0.2rem 0.4rem; font-size: 0.85rem;
  }
  button.del:hover { color: var(--fg); }
</style>
