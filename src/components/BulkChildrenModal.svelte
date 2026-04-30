<script lang="ts">
  import { tick } from 'svelte';
  import {
    saveEntity,
    loadEntity,
    makeSlug,
    today,
    displayName,
    type Entity
  } from '../lib/entity';
  import { templateFor, type EntityType } from '../lib/templates';
  import { toast } from '../lib/toast.svelte';

  let { open = $bindable(false), parent }: { open?: boolean; parent: Entity | null } = $props();

  let raw = $state('');
  let saving = $state(false);
  let textareaEl: HTMLTextAreaElement | undefined = $state();

  // Split on em-dash, en-dash, double-hyphen, " - " (with spaces), or first colon.
  // First match wins so the parser is predictable when a line has multiple.
  const SEP_RE = /\s+[—–]\s+|\s+--\s+|\s+-\s+|:\s+/;

  interface ParsedLine {
    raw: string;
    name: string;
    desc: string;
    slug: string;
  }

  let parsed = $derived.by<ParsedLine[]>(() => {
    const out: ParsedLine[] = [];
    for (const line of raw.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#') || t.startsWith('//')) continue;
      const m = t.split(SEP_RE);
      const name = (m[0] ?? '').trim();
      const desc = m.length > 1 ? t.slice(t.indexOf(m[1])).trim() : '';
      if (!name) continue;
      out.push({ raw: t, name, desc, slug: makeSlug(name) });
    }
    return out;
  });

  // Filter out duplicates by slug within the same paste so we don't create twice.
  let uniqueParsed = $derived.by(() => {
    const seen = new Set<string>();
    return parsed.filter((p) => {
      if (seen.has(p.slug)) return false;
      seen.add(p.slug);
      return true;
    });
  });

  let typeDir = $derived.by(() => templateFor((parent?.frontmatter.type as EntityType) ?? 'feature').dir);

  $effect(() => {
    if (open) {
      raw = '';
      void tick().then(() => textareaEl?.focus());
    }
  });

  // Position children radially around parent's graph_pos for feature-type
  // entities so the layout reads as a hub-and-spoke immediately.
  function radialPos(i: number, total: number): { x: number; y: number } | undefined {
    if (!parent) return undefined;
    const fm = parent.frontmatter as Record<string, unknown>;
    const pp = fm.graph_pos as { x: number; y: number } | undefined;
    if (!pp) return undefined;
    const radius = 320;
    const angle = (2 * Math.PI * i) / Math.max(total, 1) - Math.PI / 2; // start at top
    return {
      x: Math.round(pp.x + radius * Math.cos(angle)),
      y: Math.round(pp.y + radius * Math.sin(angle))
    };
  }

  async function commit() {
    if (!parent) return;
    if (uniqueParsed.length === 0) return;
    saving = true;

    const parentType = (parent.frontmatter.type as EntityType) ?? 'feature';
    const tpl = templateFor(parentType);
    const dir = tpl.dir;

    // Edge convention: the parent owns the relationship via its `related[]`.
    // Children do NOT back-reference the parent (otherwise the graph draws
    // both edges and renders a tangle). Backlinks-panel still resolves the
    // parent when viewing a child because it scans every entity's related[].
    const createdRefs: string[] = [];
    let skipped = 0;
    let errors = 0;

    for (let i = 0; i < uniqueParsed.length; i++) {
      const { name, desc, slug } = uniqueParsed[i];
      const path = `${dir}/${slug}.md`;
      const existing = await loadEntity(path);
      if (existing) {
        skipped++;
        continue;
      }
      const pos = radialPos(i, uniqueParsed.length);
      const child: Entity = {
        path,
        frontmatter: {
          id: slug,
          name,
          type: parentType,
          status: 'stub',
          created: today(),
          updated: today(),
          tags: [],
          related: [],                   // parent owns the edge — see comment above
          ...(pos ? { graph_pos: pos } : {}),
          ...(tpl.frontmatter ?? {})
        },
        body: desc
          ? `# ${name}\n\n${desc}\n\n## Notes\n\n## Open questions\n`
          : tpl.body(name)
      };
      try {
        await saveEntity(child);
        createdRefs.push(`${parentType}:${slug}`);
      } catch (e) {
        console.error(`bulk: failed to save ${path}`, e);
        errors++;
      }
    }

    // Append every new child to the parent's related[] in one save.
    if (createdRefs.length > 0) {
      const fresh = await loadEntity(parent.path);
      if (fresh) {
        const cur = (fresh.frontmatter.related as string[] | undefined) ?? [];
        const merged = [...cur];
        for (const r of createdRefs) if (!merged.includes(r)) merged.push(r);
        fresh.frontmatter.related = merged;
        try {
          await saveEntity(fresh);
        } catch (e) {
          console.error('bulk: failed to update parent related', e);
        }
      }
    }

    saving = false;
    open = false;
    raw = '';
    if (createdRefs.length > 0) toast.ok(`Created ${createdRefs.length} children of ${displayName(parent.frontmatter)}`);
    if (skipped > 0) toast.info(`Skipped ${skipped} (already exist)`);
    if (errors > 0) toast.err(`${errors} save error(s) — see console`);
  }

  function close() {
    open = false;
    raw = '';
  }

  function onKey(ev: KeyboardEvent) {
    if (ev.key === 'Escape') { ev.preventDefault(); close(); }
    else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); void commit(); }
  }
</script>

<svelte:window onkeydown={onKey} />

{#if open && parent}
  <div class="overlay" onclick={close} role="presentation">
    <div class="modal" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
      <div class="head">
        <div class="title">
          Bulk-create children of <span class="parent">{displayName(parent.frontmatter)}</span>
        </div>
        <span class="hint">type: <code>{parent.frontmatter.type}</code> → <code>data/{typeDir}/</code></span>
      </div>
      <div class="explain">
        Paste one item per line. Each line becomes a child entity with a back-link to this parent.<br/>
        <code>Name — description</code> · <code>Name -- description</code> · <code>Name: description</code> all parse.
      </div>
      <textarea
        bind:this={textareaEl}
        bind:value={raw}
        placeholder={`Streaming — chunk lifecycle FSM, async load/unload, worker threads
Chunking — ChunkCoord system, chunk size, mapping to Terrain3D regions
LOD — terrain clipmap, per-instance visibility ranges`}
        rows={14}
      ></textarea>
      <div class="preview">
        <div class="preview-head">
          {#if uniqueParsed.length === 0}
            <span class="dim">No children parsed yet.</span>
          {:else}
            <strong>{uniqueParsed.length}</strong> children will be created
            {#if uniqueParsed.length !== parsed.length}<span class="dim"> · {parsed.length - uniqueParsed.length} duplicate slug{parsed.length - uniqueParsed.length === 1 ? '' : 's'} skipped</span>{/if}
          {/if}
        </div>
        {#if uniqueParsed.length > 0}
          <div class="preview-list">
            {#each uniqueParsed.slice(0, 8) as p}
              <div class="row">
                <span class="row-name">{p.name}</span>
                <span class="row-slug">{p.slug}</span>
                {#if p.desc}<span class="row-desc">— {p.desc.length > 60 ? p.desc.slice(0, 60) + '…' : p.desc}</span>{/if}
              </div>
            {/each}
            {#if uniqueParsed.length > 8}
              <div class="row dim">…and {uniqueParsed.length - 8} more</div>
            {/if}
          </div>
        {/if}
      </div>
      <div class="actions">
        <span class="kbd-hint">Esc cancel · Ctrl+Enter create</span>
        <button onclick={close}>Cancel</button>
        <button class="ok" onclick={commit} disabled={saving || uniqueParsed.length === 0}>
          {saving ? 'Creating…' : `Create ${uniqueParsed.length || ''} children`}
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
    z-index: 5500;
    backdrop-filter: blur(2px);
  }
  .modal {
    width: 720px;
    max-width: 92vw;
    max-height: 86vh;
    background: var(--bg-2);
    border: 1px solid var(--border);
    border-radius: 6px;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.8rem;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.7);
  }
  .head {
    display: flex;
    align-items: baseline;
    gap: 0.6rem;
    border-bottom: 1px solid var(--border);
    padding-bottom: 0.5rem;
  }
  .title { font-weight: 600; font-size: 0.95rem; flex: 1; }
  .parent { color: var(--accent); }
  .hint { font-size: 0.7rem; color: var(--fg-dim); }
  .hint code, .explain code {
    background: var(--bg);
    padding: 0.05rem 0.35rem;
    border-radius: 3px;
    font-family: ui-monospace, monospace;
  }
  .explain {
    font-size: 0.78rem;
    color: var(--fg-dim);
    line-height: 1.5;
  }
  textarea {
    width: 100%;
    font-family: ui-monospace, "Cascadia Code", "Consolas", monospace;
    font-size: 0.82rem;
    line-height: 1.5;
    resize: vertical;
    min-height: 200px;
  }
  .preview {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 0.5rem;
    font-size: 0.78rem;
    max-height: 220px;
    overflow-y: auto;
  }
  .preview-head { margin-bottom: 0.4rem; }
  .preview-head .dim, .row.dim { color: var(--fg-dim); }
  .preview-list { display: flex; flex-direction: column; gap: 0.2rem; }
  .row {
    display: grid;
    grid-template-columns: minmax(120px, 1fr) auto 2fr;
    gap: 0.5rem;
    align-items: baseline;
  }
  .row-name { font-weight: 500; color: var(--fg); }
  .row-slug {
    font-family: ui-monospace, monospace;
    font-size: 0.7rem;
    color: var(--accent);
    background: var(--bg-3);
    padding: 0.05rem 0.35rem;
    border-radius: 3px;
  }
  .row-desc { color: var(--fg-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    justify-content: flex-end;
    padding-top: 0.4rem;
    border-top: 1px solid var(--border);
  }
  .kbd-hint {
    margin-right: auto;
    font-size: 0.7rem;
    color: var(--fg-dim);
    font-family: ui-monospace, monospace;
  }
  .ok { background: var(--accent-dim); color: #fff; border-color: var(--accent); }
  .ok:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
