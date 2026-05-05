<script lang="ts">
  import { onMount } from 'svelte';
  import MapTab from './components/MapTab.svelte';
  import FeaturesTab from './components/FeaturesTab.svelte';
  import StoryboardTab from './components/StoryboardTab.svelte';
  import CharactersTab from './components/CharactersTab.svelte';
  import SidePanel from './components/SidePanel.svelte';
  import Toast from './components/Toast.svelte';
  import ConfirmModal from './components/ConfirmModal.svelte';
  import PromptModal from './components/PromptModal.svelte';
  import CommandPalette from './components/CommandPalette.svelte';
  import ValidationModal from './components/ValidationModal.svelte';
  import SettingsModal from './components/SettingsModal.svelte';
  import ImportExportMenu from './components/ImportExportMenu.svelte';
  import { selected } from './lib/store.svelte';
  import { buildIndex, attachListeners, idx } from './lib/index.svelte';
  import { toast } from './lib/toast.svelte';
  import { appConfig } from './lib/config';
  import { openSettings } from './lib/settings.svelte';

  let brand = $state(appConfig().name);

  function onConfigChanged() {
    brand = appConfig().name;
  }

  let tab: 'map' | 'features' | 'storyboard' | 'characters' = $state('map');
  let paletteOpen = $state(false);
  let validationOpen = $state(false);
  // Server-stopped overlay state. Set after a successful POST /api/quit so
  // the user can't keep clicking and silently hitting a dead backend.
  let stopped = $state(false);

  async function quitServer() {
    if (!confirm('Stop the planner? This shuts down both the API and dev servers — closing this tab is safe afterward.')) return;
    try {
      // Fire-and-forget: the server replies, then exits ~100ms later. We
      // don't `await` the response because once the server kills itself
      // mid-flight we'd see a network error anyway.
      void fetch('/api/quit', { method: 'POST' }).catch(() => {});
      stopped = true;
      // Try to close the tab if the browser permits (only works for tabs
      // opened via JS — launch.bat uses `start http://...` which counts).
      setTimeout(() => { try { window.close(); } catch { /* noop */ } }, 600);
    } catch (e) {
      toast.err(`Quit failed: ${(e as Error).message}`);
    }
  }

  function onGlobalKey(ev: KeyboardEvent) {
    // Cmd/Ctrl+K opens the command palette from anywhere.
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      paletteOpen = !paletteOpen;
    }
  }

  onMount(async () => {
    attachListeners();
    window.addEventListener('config:changed', onConfigChanged);
    await buildIndex();
  });
</script>

<svelte:window onkeydown={onGlobalKey} />

<div class="layout">
  <header>
    <div class="brand">{brand}</div>
    <nav>
      <button class:active={tab === 'map'} onclick={() => (tab = 'map')}>Map</button>
      <button class:active={tab === 'features'} onclick={() => (tab = 'features')}>Features</button>
      <button class:active={tab === 'storyboard'} onclick={() => (tab = 'storyboard')}>Storyboard</button>
      <button class:active={tab === 'characters'} onclick={() => (tab = 'characters')}>Characters</button>
    </nav>
    <div class="tools">
      <button onclick={() => (paletteOpen = true)} title="Cmd/Ctrl+K — search any entity">
        <span class="kbd">⌘K</span> Search
      </button>
      <button onclick={() => (validationOpen = true)} title="Run validation on all entities">Validate</button>
      <ImportExportMenu />
      <button onclick={() => openSettings()} title="Settings">⚙ Settings</button>
      <span class="count">{idx.entries.length} entities</span>
      <button class="quit" onclick={quitServer} title="Shut down the planner — stops both api and vite, then this tab can be safely closed">⏻ Quit</button>
    </div>
  </header>

  <main>
    <div class="tab" style:display={tab === 'map' ? 'block' : 'none'}>
      <MapTab />
    </div>
    <div class="tab" style:display={tab === 'features' ? 'block' : 'none'}>
      <FeaturesTab />
    </div>
    <div class="tab" style:display={tab === 'storyboard' ? 'block' : 'none'}>
      <StoryboardTab />
    </div>
    <div class="tab" style:display={tab === 'characters' ? 'block' : 'none'}>
      <CharactersTab />
    </div>

    {#if selected.entity}
      <SidePanel />
    {/if}
  </main>

  <CommandPalette bind:open={paletteOpen} />
  <ValidationModal bind:open={validationOpen} />
  <SettingsModal />
  <ConfirmModal />
  <PromptModal />
  <Toast />

  {#if stopped}
    <div class="stopped-overlay" role="dialog" aria-modal="true">
      <div class="stopped-card">
        <h1>Planner stopped</h1>
        <p>Both the API and dev server have been shut down.</p>
        <p>You can close this tab — your data is saved.</p>
        <p class="dim">Relaunch with <code>run.bat</code> (Windows) or <code>./run.sh</code> (macOS/Linux).</p>
      </div>
    </div>
  {/if}
</div>

<style>
  .layout {
    display: grid;
    grid-template-rows: 44px 1fr;
    height: 100dvh;
  }
  header {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0 0.75rem;
    background: var(--bg-2);
    border-bottom: 1px solid var(--border);
  }
  .brand {
    font-weight: 600;
    color: var(--accent);
    letter-spacing: 0.04em;
  }
  nav { display: flex; gap: 0.4rem; }
  .tools {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .tools .count {
    font-size: 0.72rem;
    color: var(--fg-dim);
    margin-left: 0.4rem;
  }
  .kbd {
    font-family: ui-monospace, monospace;
    font-size: 0.7rem;
    background: var(--bg);
    padding: 0.05rem 0.3rem;
    border-radius: 3px;
    margin-right: 0.3rem;
    color: var(--fg-dim);
  }
  main {
    position: relative;
    overflow: hidden;
  }
  .tab {
    width: 100%;
    height: 100%;
  }
  .quit {
    margin-left: 0.4rem;
    background: rgba(176, 48, 48, 0.18);
    border-color: rgba(176, 48, 48, 0.5);
    color: #ff8080;
  }
  .quit:hover {
    background: rgba(176, 48, 48, 0.3);
    border-color: var(--danger);
    color: #fff;
  }
  .stopped-overlay {
    position: fixed;
    inset: 0;
    background: rgba(10, 10, 12, 0.92);
    z-index: 9999;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .stopped-card {
    background: var(--bg-2);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 2rem 2.5rem;
    text-align: center;
    max-width: 460px;
  }
  .stopped-card h1 {
    margin: 0 0 0.5rem;
    color: var(--accent);
    font-size: 1.4rem;
  }
  .stopped-card p {
    margin: 0.5rem 0;
    color: var(--fg);
    font-size: 0.9rem;
    line-height: 1.5;
  }
  .stopped-card .dim {
    color: var(--fg-dim);
    font-size: 0.78rem;
    margin-top: 1rem;
  }
  .stopped-card code {
    background: var(--bg);
    padding: 0.1rem 0.4rem;
    border-radius: 3px;
    font-family: ui-monospace, monospace;
    color: var(--accent);
  }
</style>
