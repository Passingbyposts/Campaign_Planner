<script lang="ts">
  import { validate, type ValidationIssue } from '../lib/index.svelte';
  import { loadEntity } from '../lib/entity';
  import { selectEntity } from '../lib/store.svelte';

  let { open = $bindable(false) }: { open?: boolean } = $props();
  let issues: ValidationIssue[] = $state([]);
  let runAt: string = $state('');

  $effect(() => {
    if (open) refresh();
  });

  function refresh() {
    issues = validate();
    runAt = new Date().toLocaleTimeString();
  }

  async function jumpTo(path: string) {
    open = false;
    const fresh = await loadEntity(path);
    if (fresh) selectEntity(fresh);
  }

  let errorCount = $derived(issues.filter((i) => i.level === 'error').length);
  let warnCount = $derived(issues.filter((i) => i.level === 'warn').length);
</script>

{#if open}
  <div class="overlay" onclick={() => (open = false)} role="presentation">
    <div class="modal" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
      <div class="head">
        <div class="title">Validation</div>
        <div class="counts">
          <span class="badge err">{errorCount} errors</span>
          <span class="badge warn">{warnCount} warnings</span>
          <span class="ts">at {runAt}</span>
        </div>
        <button onclick={refresh} title="Re-run validation">↻ Re-run</button>
        <button onclick={() => (open = false)}>Close</button>
      </div>
      <div class="body">
        {#if issues.length === 0}
          <div class="ok">No issues. All refs resolve, all entities have id + type.</div>
        {:else}
          {#each issues as i}
            <button class="row" data-level={i.level} onclick={() => jumpTo(i.path)}>
              <span class="lvl">{i.level === 'error' ? '⚠' : '·'}</span>
              <span class="path">{i.path}</span>
              <span class="msg">{i.message}</span>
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
    align-items: center;
    justify-content: center;
    z-index: 5500;
    backdrop-filter: blur(2px);
  }
  .modal {
    width: 720px;
    max-width: 92vw;
    max-height: 80vh;
    background: var(--bg-2);
    border: 1px solid var(--border);
    border-radius: 6px;
    display: flex;
    flex-direction: column;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.7);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.6rem 0.8rem;
    border-bottom: 1px solid var(--border);
  }
  .title { font-weight: 600; }
  .counts { display: flex; gap: 0.4rem; align-items: center; flex: 1; }
  .badge {
    font-size: 0.7rem;
    padding: 0.1rem 0.4rem;
    border-radius: 3px;
    background: var(--bg);
    color: var(--fg-dim);
  }
  .badge.err { background: rgba(176, 48, 48, 0.2); color: #ff8080; }
  .badge.warn { background: rgba(212, 175, 55, 0.18); color: #d4af37; }
  .ts { font-size: 0.7rem; color: var(--fg-dim); }
  .body { overflow-y: auto; padding: 0.4rem 0.5rem; }
  .ok { padding: 1.5rem; text-align: center; color: #5eb86b; }
  .row {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 0.6rem;
    text-align: left;
    background: transparent;
    border: 1px solid transparent;
    color: var(--fg);
    padding: 0.35rem 0.5rem;
    border-radius: 3px;
    cursor: pointer;
    width: 100%;
    margin-bottom: 0.15rem;
  }
  .row:hover { background: var(--bg-3); border-color: var(--accent-dim); }
  .row[data-level="error"] .lvl { color: #ff8080; }
  .row[data-level="warn"] .lvl { color: #d4af37; }
  .lvl { font-weight: 700; }
  .path {
    font-family: ui-monospace, monospace;
    font-size: 0.78rem;
    color: var(--fg-dim);
  }
  .msg { font-size: 0.8rem; }
</style>
