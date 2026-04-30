<script lang="ts">
  import { toast } from '../lib/toast.svelte';
  import { confirmDialog } from '../lib/confirm.svelte';
  import { buildIndex } from '../lib/index.svelte';
  import { invalidateConfigCaches } from '../lib/config';

  let open = $state(false);
  let menuEl: HTMLDivElement | undefined = $state();
  let fileInputEl: HTMLInputElement | undefined = $state();

  function close() { open = false; }

  function onDocClick(ev: MouseEvent) {
    if (!open || !menuEl) return;
    if (!menuEl.contains(ev.target as Node)) open = false;
  }

  async function exportZip() {
    close();
    try {
      const r = await fetch('/api/export');
      if (!r.ok) throw new Error(`export ${r.status}`);
      const cd = r.headers.get('content-disposition') ?? '';
      const fname = cd.match(/filename="([^"]+)"/)?.[1] ?? 'campaign.zip';
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fname;
      a.click();
      URL.revokeObjectURL(url);
      toast.ok(`Exported ${fname}`);
    } catch (e) {
      toast.err(`Export failed: ${(e as Error).message}`);
    }
  }

  function pickFile() { close(); fileInputEl?.click(); }

  async function onFile(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    // Check current state — refuse overwrite without confirmation.
    let stats = { entities: 0, assets: 0 };
    try {
      const s = await fetch('/api/stats');
      if (s.ok) stats = await s.json();
    } catch { /* if stats fail, fall through to confirm */ }
    if (stats.entities > 0 || stats.assets > 0) {
      const ok = await confirmDialog({
        title: 'Overwrite existing campaign?',
        body: `This will merge the imported zip into your current data/ and assets/. Existing files with the same path will be overwritten. ${stats.entities} entities and ${stats.assets} assets are currently in this planner.`,
        okLabel: 'Import (merge)',
        danger: true
      });
      if (!ok) return;
    }
    try {
      const buf = await file.arrayBuffer();
      const r = await fetch('/api/import', {
        method: 'POST',
        headers: { 'content-type': 'application/zip' },
        body: buf
      });
      if (!r.ok) throw new Error(`import ${r.status} ${await r.text()}`);
      const j = await r.json() as { entities: number; assets: number; configs: number; refused: string[] };
      if (j.refused.length) toast.err(`Refused ${j.refused.length} unsafe entries — see console`);
      if (j.refused.length) console.warn('refused entries:', j.refused);
      invalidateConfigCaches();
      window.dispatchEvent(new CustomEvent('config:changed'));
      window.dispatchEvent(new CustomEvent('map:refresh'));
      await buildIndex();
      toast.ok(`Imported ${j.entities} entities, ${j.assets} assets, ${j.configs} configs`);
    } catch (e) {
      toast.err(`Import failed: ${(e as Error).message}`);
    }
  }

  async function importDemo() {
    close();
    let stats = { entities: 0, assets: 0 };
    try {
      const s = await fetch('/api/stats');
      if (s.ok) stats = await s.json();
    } catch {}
    if (stats.entities > 0) {
      const ok = await confirmDialog({
        title: 'Import demo over your existing data?',
        body: `You currently have ${stats.entities} entities. The demo merges into data/ — files with matching names get overwritten.`,
        okLabel: 'Import demo',
        danger: true
      });
      if (!ok) return;
    }
    try {
      const r = await fetch('/api/import-demo', { method: 'POST' });
      if (!r.ok) throw new Error(`import-demo ${r.status} ${await r.text()}`);
      const j = await r.json() as { entities: number; assets: number };
      window.dispatchEvent(new CustomEvent('config:changed'));
      window.dispatchEvent(new CustomEvent('map:refresh'));
      await buildIndex();
      toast.ok(`Demo imported: ${j.entities} entities, ${j.assets} assets`);
    } catch (e) {
      toast.err(`Demo import failed: ${(e as Error).message}`);
    }
  }
</script>

<svelte:window onmousedown={onDocClick} />

<div class="ie" bind:this={menuEl}>
  <button onclick={() => (open = !open)} title="Import / export campaign">
    Import / Export ▾
  </button>
  {#if open}
    <div class="menu" role="menu">
      <button onclick={exportZip}>⬇ Export campaign (.zip)</button>
      <button onclick={pickFile}>⬆ Import campaign (.zip)…</button>
      <hr />
      <button onclick={importDemo}>★ Import demo campaign</button>
    </div>
  {/if}
  <input
    bind:this={fileInputEl}
    type="file"
    accept=".zip,application/zip"
    style="display: none"
    onchange={onFile}
  />
</div>

<style>
  .ie { position: relative; display: inline-block; }
  .menu {
    position: absolute; top: calc(100% + 4px); right: 0;
    background: var(--bg-2);
    border: 1px solid var(--border);
    border-radius: 5px;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5);
    z-index: 4500;
    min-width: 220px;
    padding: 0.3rem;
  }
  .menu button {
    display: block; width: 100%; text-align: left;
    padding: 0.4rem 0.7rem;
    background: none; border: none; color: var(--fg);
    font-size: 0.82rem;
    cursor: pointer;
    border-radius: 3px;
  }
  .menu button:hover { background: var(--bg); }
  hr {
    border: none;
    border-top: 1px solid var(--border);
    margin: 0.3rem 0;
  }
</style>
