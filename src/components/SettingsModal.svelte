<script lang="ts">
  import { settings, closeSettings, type SettingsTab } from '../lib/settings.svelte';
  import {
    appConfig, worldConfig, mapConfig,
    initApp, initWorldConfig, initMapConfig, invalidateConfigCaches,
    getMovementSpeeds, type MovementSpeed
  } from '../lib/config';
  import { initWorld } from '../lib/world';
  import { saveConfig } from '../lib/entity';
  import { toast } from '../lib/toast.svelte';
  import PinTypesEditor from './PinTypesEditor.svelte';
  import TerrainBrushesEditor from './TerrainBrushesEditor.svelte';
  import MapsEditor from './MapsEditor.svelte';
  import SceneTypesEditor from './SceneTypesEditor.svelte';

  // Snapshot working copies so the user can cancel without saving.
  let appDraft = $state({ name: '', short_name: '', tagline: '' });
  let worldDraft = $state({ size: 0, unit: '', unit_symbol: '', bounds_label: '' });
  let mapDraft = $state({ filename: '', upload_target: '' });
  let speedsDraft = $state<MovementSpeed[]>([]);
  let mapUploadStatus = $state('');

  // Reload drafts whenever the modal opens.
  $effect(() => {
    if (settings.open) {
      const a = appConfig(); appDraft = { ...a };
      const w = worldConfig(); worldDraft = { ...w };
      const m = mapConfig(); mapDraft = { ...m };
      getMovementSpeeds().then((s) => { speedsDraft = s.map(x => ({ ...x })); });
    }
  });

  function notifyChanged() {
    window.dispatchEvent(new CustomEvent('config:changed'));
  }

  async function saveBranding() {
    try {
      await saveConfig('app.yaml', { app: appDraft });
      await initApp();
      notifyChanged();
      toast.ok('Branding saved');
    } catch (e) { toast.err(`Save failed: ${(e as Error).message}`); }
  }

  async function saveWorld() {
    try {
      await saveConfig('world.yaml', { world: worldDraft });
      await initWorldConfig();
      await initWorld();
      notifyChanged();
      toast.ok('World scale saved');
    } catch (e) { toast.err(`Save failed: ${(e as Error).message}`); }
  }

  async function saveMap() {
    try {
      await saveConfig('map.yaml', { map: mapDraft });
      await initMapConfig();
      notifyChanged();
      toast.ok('Map config saved');
    } catch (e) { toast.err(`Save failed: ${(e as Error).message}`); }
  }

  async function uploadMapFile(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    mapUploadStatus = `uploading ${(file.size / 1024).toFixed(0)} KB…`;
    try {
      const target = mapDraft.upload_target || 'regional.png';
      const r = await fetch(`/assets/maps/${target}`, {
        method: 'PUT',
        headers: { 'content-type': file.type || 'image/png' },
        body: file
      });
      if (!r.ok) throw new Error(`upload ${r.status}`);
      mapUploadStatus = `uploaded ${target}`;
      notifyChanged();
    } catch (e) {
      mapUploadStatus = `error: ${(e as Error).message}`;
    } finally {
      input.value = '';
    }
  }

  async function saveSpeeds() {
    try {
      await saveConfig('movement.yaml', { speeds: speedsDraft });
      invalidateConfigCaches();
      notifyChanged();
      toast.ok('Movement speeds saved');
    } catch (e) { toast.err(`Save failed: ${(e as Error).message}`); }
  }

  function addSpeed() {
    speedsDraft.push({ id: `speed-${speedsDraft.length + 1}`, label: 'New', mps: 1, color: '#888888' });
    speedsDraft = speedsDraft;
  }

  function removeSpeed(i: number) {
    speedsDraft.splice(i, 1);
    speedsDraft = speedsDraft;
  }

  const TABS: { id: SettingsTab; label: string }[] = [
    { id: 'maps',     label: 'Maps'         },
    { id: 'world',    label: 'World'        },
    { id: 'map',      label: 'Map'          },
    { id: 'ruler',    label: 'Ruler'        },
    { id: 'branding', label: 'Branding'     },
    { id: 'pins',     label: 'Pin types'    },
    { id: 'terrain',  label: 'Terrain'      },
    { id: 'scenes',   label: 'Scene types'  }
  ];

  function onKey(ev: KeyboardEvent) {
    if (settings.open && ev.key === 'Escape') { ev.preventDefault(); closeSettings(); }
  }
</script>

<svelte:window onkeydown={onKey} />

{#if settings.open}
  <div class="overlay" onclick={closeSettings} role="presentation">
    <div class="modal" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
      <header>
        <h2>Settings</h2>
        <button class="close" onclick={closeSettings} title="Close (Esc)">✕</button>
      </header>
      <div class="body">
        <nav class="tabs">
          {#each TABS as t}
            <button class:active={settings.tab === t.id} onclick={() => (settings.tab = t.id)}>
              {t.label}
            </button>
          {/each}
        </nav>
        <section class="content">
          {#if settings.tab === 'branding'}
            <h3>Branding</h3>
            <p class="hint">Shown in the browser tab title and the top-bar brand. Reload the page after saving to see the title update.</p>
            <label>App name <input type="text" bind:value={appDraft.name} /></label>
            <label>Short name <input type="text" bind:value={appDraft.short_name} /></label>
            <label>Tagline <input type="text" bind:value={appDraft.tagline} /></label>
            <div class="actions"><button class="ok" onclick={saveBranding}>Save</button></div>

          {:else if settings.tab === 'world'}
            <h3>World scale</h3>
            <p class="hint">
              Side length of the square world in game units. Pin coordinates are stored in these units —
              changing <code>size</code> after placing pins moves them on the map. Use
              <code>bun run scripts/rescale-coords.ts</code> to rescale instead.
            </p>
            <label>Size (units per side) <input type="number" min="1" bind:value={worldDraft.size} /></label>
            <label>Unit name <input type="text" bind:value={worldDraft.unit} placeholder="metre, foot, league…" /></label>
            <label>Unit symbol <input type="text" bind:value={worldDraft.unit_symbol} placeholder="m, ft, lg" /></label>
            <label>Bounds label (display only) <input type="text" bind:value={worldDraft.bounds_label} placeholder="12 km × 12 km" /></label>
            <div class="actions"><button class="ok" onclick={saveWorld}>Save</button></div>

          {:else if settings.tab === 'map'}
            <h3>Map backdrop</h3>
            <p class="hint">PNG file in <code>assets/maps/</code> used as the map background. Square aspect recommended.</p>
            <label>Filename <input type="text" bind:value={mapDraft.filename} /></label>
            <label>Upload target <input type="text" bind:value={mapDraft.upload_target} /></label>
            <label class="file">
              Upload replacement <input type="file" accept="image/*" onchange={uploadMapFile} />
            </label>
            {#if mapUploadStatus}<div class="hint">{mapUploadStatus}</div>{/if}
            <div class="actions"><button class="ok" onclick={saveMap}>Save</button></div>

          {:else if settings.tab === 'ruler'}
            <h3>Movement speeds</h3>
            <p class="hint">Reference speeds shown on the ruler tooltip. Values in metres per second.</p>
            <table class="rows">
              <thead><tr><th>id</th><th>label</th><th>m/s</th><th>colour</th><th></th></tr></thead>
              <tbody>
                {#each speedsDraft as sp, i}
                  <tr>
                    <td><input type="text" bind:value={sp.id} /></td>
                    <td><input type="text" bind:value={sp.label} /></td>
                    <td><input type="number" step="0.1" bind:value={sp.mps} /></td>
                    <td><input type="color" bind:value={sp.color} /></td>
                    <td><button class="del" onclick={() => removeSpeed(i)} title="Remove">✕</button></td>
                  </tr>
                {/each}
              </tbody>
            </table>
            <div class="actions">
              <button onclick={addSpeed}>+ Add</button>
              <button class="ok" onclick={saveSpeeds}>Save</button>
            </div>

          {:else if settings.tab === 'pins'}
            <PinTypesEditor onchanged={notifyChanged} />

          {:else if settings.tab === 'terrain'}
            <TerrainBrushesEditor onchanged={notifyChanged} />

          {:else if settings.tab === 'maps'}
            <MapsEditor onchanged={() => { notifyChanged(); window.dispatchEvent(new CustomEvent('map:refresh')); }} />

          {:else if settings.tab === 'scenes'}
            <SceneTypesEditor onchanged={notifyChanged} />
          {/if}
        </section>
      </div>
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: fixed; inset: 0;
    background: rgba(0, 0, 0, 0.55);
    display: flex; align-items: center; justify-content: center;
    z-index: 5500;
    backdrop-filter: blur(2px);
  }
  .modal {
    background: var(--bg-2);
    border: 1px solid var(--border);
    border-radius: 8px;
    width: 760px; max-width: 90vw;
    max-height: 86vh;
    display: flex; flex-direction: column;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.6);
    overflow: hidden;
  }
  header {
    display: flex; align-items: center; justify-content: space-between;
    padding: 0.6rem 1rem;
    border-bottom: 1px solid var(--border);
  }
  header h2 { margin: 0; font-size: 1.05rem; color: var(--accent); font-weight: 600; }
  .close {
    background: none; border: none; color: var(--fg-dim);
    font-size: 1.1rem; cursor: pointer; padding: 0.2rem 0.4rem;
  }
  .close:hover { color: var(--fg); }
  .body {
    flex: 1; min-height: 0;
    display: grid; grid-template-columns: 160px 1fr;
  }
  .tabs {
    display: flex; flex-direction: column;
    background: var(--bg);
    border-right: 1px solid var(--border);
    padding: 0.6rem 0;
  }
  .tabs button {
    text-align: left;
    padding: 0.5rem 1rem;
    background: none; border: none;
    color: var(--fg-dim);
    cursor: pointer;
    font-size: 0.85rem;
  }
  .tabs button.active {
    background: var(--bg-2);
    color: var(--accent);
    border-left: 2px solid var(--accent);
    padding-left: calc(1rem - 2px);
  }
  .tabs button:hover { color: var(--fg); }
  .content {
    padding: 1rem 1.4rem;
    overflow-y: auto;
  }
  .content h3 {
    margin: 0 0 0.4rem;
    font-size: 1rem;
    color: var(--fg);
  }
  .content :global(.hint), .content .hint {
    font-size: 0.78rem; color: var(--fg-dim);
    line-height: 1.4; margin-bottom: 1rem;
  }
  .content :global(label), .content label {
    display: block;
    margin-bottom: 0.7rem;
    font-size: 0.78rem;
    color: var(--fg-dim);
  }
  .content :global(input[type="text"]), .content :global(input[type="number"]),
  .content input[type="text"], .content input[type="number"] {
    display: block;
    margin-top: 0.2rem;
    width: 100%;
    box-sizing: border-box;
    padding: 0.4rem 0.55rem;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
    color: var(--fg);
    font-size: 0.85rem;
  }
  .content input:focus { outline: none; border-color: var(--accent); }
  .content :global(input[type="color"]), .content input[type="color"] {
    width: 38px; height: 26px; padding: 0; border: 1px solid var(--border);
    background: var(--bg); border-radius: 3px; cursor: pointer;
  }
  .content label.file input { display: inline-block; margin-left: 0.4rem; width: auto; }
  .actions {
    display: flex; gap: 0.5rem; justify-content: flex-end;
    margin-top: 1rem;
  }
  button.ok { background: var(--accent-dim); color: #fff; border-color: var(--accent); }
  button.del {
    background: transparent; border: none; color: var(--fg-dim);
    cursor: pointer; padding: 0.2rem 0.4rem; font-size: 0.85rem;
  }
  button.del:hover { color: #ff8080; }
  table.rows {
    width: 100%; border-collapse: collapse;
    font-size: 0.82rem;
  }
  table.rows th {
    text-align: left;
    color: var(--fg-dim);
    font-weight: 500;
    padding: 0.3rem 0.4rem;
    border-bottom: 1px solid var(--border);
  }
  table.rows td { padding: 0.25rem 0.3rem; }
  table.rows td input[type="text"], table.rows td input[type="number"] { margin-top: 0; }
  code {
    font-family: ui-monospace, monospace;
    background: var(--bg);
    padding: 0.05rem 0.3rem;
    border-radius: 3px;
    font-size: 0.74rem;
  }
</style>
