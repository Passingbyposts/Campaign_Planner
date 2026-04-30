<script lang="ts">
  import { toasts, dismiss, type Toast as T } from '../lib/toast.svelte';

  function iconFor(kind: T['kind']): string {
    return kind === 'ok' ? '✓' : kind === 'err' ? '⚠' : 'ℹ';
  }
</script>

<div class="stack" aria-live="polite">
  {#each toasts.items as t (t.id)}
    <button class="toast" data-kind={t.kind} onclick={() => dismiss(t.id)} title="Dismiss">
      <span class="icon">{iconFor(t.kind)}</span>
      <span class="text">{t.text}</span>
    </button>
  {/each}
</div>

<style>
  .stack {
    position: fixed;
    bottom: 14px;
    right: 14px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    z-index: 5000;
    pointer-events: none;
  }
  .toast {
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    background: var(--bg-2);
    color: var(--fg);
    border: 1px solid var(--border);
    border-left-width: 3px;
    border-radius: 4px;
    padding: 8px 14px 8px 10px;
    font-size: 0.85rem;
    cursor: pointer;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
    text-align: left;
    max-width: 380px;
    animation: slideIn 180ms ease-out;
  }
  .toast[data-kind="ok"] { border-left-color: #5eb86b; }
  .toast[data-kind="ok"] .icon { color: #5eb86b; }
  .toast[data-kind="err"] { border-left-color: #ff6464; }
  .toast[data-kind="err"] .icon { color: #ff8080; }
  .toast[data-kind="info"] { border-left-color: var(--accent); }
  .toast[data-kind="info"] .icon { color: var(--accent); }
  .icon { font-weight: 700; flex-shrink: 0; }
  .text { word-break: break-word; }
  @keyframes slideIn {
    from { transform: translateX(20px); opacity: 0; }
    to   { transform: translateX(0); opacity: 1; }
  }
</style>
