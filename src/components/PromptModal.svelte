<script lang="ts">
  import { promptState, answerPrompt } from '../lib/prompt.svelte';

  let value = $state('');
  let inputEl: HTMLInputElement | undefined = $state();

  // Reset the field whenever a new prompt opens.
  $effect(() => {
    const a = promptState.active;
    if (a) {
      value = a.initial ?? '';
      // Focus on the next tick so the input exists.
      queueMicrotask(() => inputEl?.focus());
    }
  });

  function onKey(ev: KeyboardEvent) {
    if (!promptState.active) return;
    if (ev.key === 'Escape') { ev.preventDefault(); answerPrompt(null); }
    else if (ev.key === 'Enter') { ev.preventDefault(); answerPrompt(value); }
  }
</script>

<svelte:window onkeydown={onKey} />

{#if promptState.active}
  {@const a = promptState.active}
  <div class="overlay" onclick={() => answerPrompt(null)} role="presentation">
    <div class="modal" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
      <div class="title">{a.title}</div>
      {#if a.body}
        <div class="body">{a.body}</div>
      {/if}
      <input
        bind:this={inputEl}
        bind:value
        type="text"
        placeholder={a.placeholder ?? ''}
      />
      <div class="actions">
        <button onclick={() => answerPrompt(null)}>{a.cancelLabel ?? 'Cancel'}</button>
        <button class="ok" onclick={() => answerPrompt(value)}>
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
    min-width: 360px;
    max-width: 480px;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.6);
  }
  .title { font-weight: 600; font-size: 1rem; margin-bottom: 0.4rem; }
  .body {
    font-size: 0.85rem;
    color: var(--fg-dim);
    margin-bottom: 0.6rem;
    white-space: pre-line;
    line-height: 1.4;
  }
  input {
    width: 100%;
    padding: 0.45rem 0.6rem;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
    color: var(--fg);
    font-size: 0.9rem;
    margin-bottom: 1rem;
    box-sizing: border-box;
  }
  input:focus {
    outline: none;
    border-color: var(--accent);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
  }
  button.ok { background: var(--accent-dim); color: #fff; border-color: var(--accent); }
</style>
