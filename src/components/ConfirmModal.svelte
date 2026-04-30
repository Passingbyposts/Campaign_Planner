<script lang="ts">
  import { confirmState, answerConfirm } from '../lib/confirm.svelte';

  function onKey(ev: KeyboardEvent) {
    if (!confirmState.active) return;
    if (ev.key === 'Escape') { ev.preventDefault(); answerConfirm(false); }
    else if (ev.key === 'Enter') { ev.preventDefault(); answerConfirm(true); }
  }
</script>

<svelte:window onkeydown={onKey} />

{#if confirmState.active}
  {@const a = confirmState.active}
  <div class="overlay" onclick={() => answerConfirm(false)} role="presentation">
    <div class="modal" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
      <div class="title">{a.title}</div>
      {#if a.body}
        <div class="body">{a.body}</div>
      {/if}
      <div class="actions">
        <button onclick={() => answerConfirm(false)}>{a.cancelLabel ?? 'Cancel'}</button>
        <button class={a.danger ? 'danger' : 'ok'} onclick={() => answerConfirm(true)} autofocus>
          {a.okLabel ?? 'OK'}
        </button>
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
    z-index: 6000;
    backdrop-filter: blur(2px);
  }
  .modal {
    background: var(--bg-2);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 1rem 1.2rem;
    min-width: 320px;
    max-width: 480px;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.6);
  }
  .title { font-weight: 600; font-size: 1rem; margin-bottom: 0.4rem; }
  .body {
    font-size: 0.85rem;
    color: var(--fg-dim);
    margin-bottom: 1rem;
    white-space: pre-line;
    line-height: 1.4;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
  }
  button.ok { background: var(--accent-dim); color: #fff; border-color: var(--accent); }
  button.danger {
    background: rgba(176, 48, 48, 0.2);
    color: #ff8080;
    border-color: rgba(176, 48, 48, 0.6);
  }
  button.danger:hover { background: rgba(176, 48, 48, 0.35); }
</style>
