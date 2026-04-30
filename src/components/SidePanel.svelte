<script lang="ts">
  import { tick, onMount, onDestroy } from 'svelte';
  import { selected, selectEntity } from '../lib/store.svelte';
  import { saveEntity, deleteEntity, uploadAsset, loadEntity, displayName, makeSlug } from '../lib/entity';
  import { fmtCoords } from '../lib/world';
  import BulkChildrenModal from './BulkChildrenModal.svelte';
  import { toast } from '../lib/toast.svelte';
  import { confirmDialog } from '../lib/confirm.svelte';
  import { suggestRefs, backlinksTo, resolveRef, type RefMatch, type IndexEntry } from '../lib/index.svelte';
  import { getAvailableMaps, refreshMapsList, type MapEntity } from '../lib/activeMap.svelte';
  import { openSettings, settings } from '../lib/settings.svelte';
  import { getSceneTypes, type SceneTypeDef } from '../lib/config';

  let dirty = $state(false);
  let saving = $state(false);
  let bodyDraft = $state('');
  let statusDraft = $state<'stub' | 'drafted' | 'locked'>('stub');
  let nameDraft = $state('');
  let tagsDraft = $state('');
  let colorDraft = $state('');
  let roleDraft = $state('');
  let mapDraft = $state('');
  let childMapDraft = $state('');
  let mapsList: MapEntity[] = $state([]);

  // Scene-specific drafts (storyboard tab). Comma-separated arrays are kept
  // as strings during edit and split on save — same pattern as `tagsDraft`.
  // sceneTypeDraft is a plain string because the valid set comes from
  // config/scene_types.yaml at runtime, not a const literal union.
  let sceneTypeDraft = $state('discovery');
  let summaryDraft = $state('');
  let leadsToDraft = $state('');
  let branchesToDraft = $state('');
  let sceneLocationsDraft = $state('');
  let sceneNpcsDraft = $state('');
  let sceneFeaturesDraft = $state('');
  // Loaded scene_types — drives the dropdown options. Refreshed on
  // `config:changed` so SceneTypesEditor edits propagate immediately.
  let sceneTypesList = $state<SceneTypeDef[]>([]);

  // [[ref]] autocomplete state
  let bodyEl: HTMLTextAreaElement | undefined = $state();
  let acOpen = $state(false);
  let acQuery = $state('');
  let acStart = 0;     // caret position of the opening "[[" (after the brackets)
  let acCursor = $state(0);
  let acResults: RefMatch[] = $state([]);

  const supportsColor = $derived(
    selected.entity?.frontmatter.type === 'feature' ||
    selected.entity?.frontmatter.type === 'character'
  );
  const isCharacter = $derived(selected.entity?.frontmatter.type === 'character');
  const isScene = $derived(selected.entity?.frontmatter.type === 'scene');
  // A "pin" entity is anything stored under data/locations/ (so it has a
  // map placement). Map / child_map fields only render for these.
  const isPin = $derived(!!selected.entity?.path?.startsWith('locations/'));
  // Bulk-children makes sense for hierarchical types (one parent, many children).
  const supportsBulkChildren = $derived.by(() => {
    const t = selected.entity?.frontmatter.type;
    return t === 'feature' || t === 'region' || t === 'faction' || t === 'character';
  });
  let bulkOpen = $state(false);

  let backlinks = $derived.by<IndexEntry[]>(() => {
    if (!selected.entity) return [];
    return backlinksTo(selected.entity.path);
  });

  $effect(() => {
    const e = selected.entity;
    if (e) {
      bodyDraft = e.body;
      statusDraft = (e.frontmatter.status as 'stub' | 'drafted' | 'locked') ?? 'stub';
      // Editable display name; id is the immutable slug shown as a subtitle.
      nameDraft = displayName(e.frontmatter);
      tagsDraft = (e.frontmatter.tags ?? []).join(', ');
      colorDraft = ((e.frontmatter as Record<string, unknown>).color as string) ?? '';
      roleDraft = ((e.frontmatter as Record<string, unknown>).role as string) ?? '';
      mapDraft = ((e.frontmatter as Record<string, unknown>).map as string) ?? '';
      childMapDraft = ((e.frontmatter as Record<string, unknown>).child_map as string) ?? '';
      // Scene drafts. Default scene_type guards against legacy / hand-edited
      // files that drop the field — we still want a valid value in the
      // dropdown so the user can pick one without seeing an empty option.
      const fm = e.frontmatter as Record<string, unknown>;
      const st = (fm.scene_type as string | undefined)?.trim() ?? '';
      // Accept whatever's in the file, even if not in the loaded list — the
      // template adds it as an "(unknown: foo)" option so the user doesn't
      // see their value silently rewritten on first save.
      sceneTypeDraft = st || 'discovery';
      summaryDraft = (fm.summary as string | undefined) ?? '';
      leadsToDraft = ((fm.leads_to as string[] | undefined) ?? []).join(', ');
      branchesToDraft = ((fm.branches_to as string[] | undefined) ?? []).join(', ');
      sceneLocationsDraft = ((fm.locations as string[] | undefined) ?? []).join(', ');
      sceneNpcsDraft = ((fm.npcs as string[] | undefined) ?? []).join(', ');
      sceneFeaturesDraft = ((fm.features as string[] | undefined) ?? []).join(', ');
      dirty = false;
      acOpen = false;
      // Refresh maps list lazily so the dropdowns are populated.
      if (e.path?.startsWith('locations/')) {
        void refreshMapsList().then(() => { mapsList = getAvailableMaps(); });
      }
    }
  });

  // Reload the maps dropdown + the selected pin's frontmatter when a map is
  // added/removed elsewhere (Settings → Maps). The "+ New" sub-map flow auto-
  // wires child_map on the parent pin server-side; without this listener the
  // SidePanel still shows the stale value until the user clicks away and back.
  async function onMapRefresh() {
    if (!selected.entity) return;
    await refreshMapsList();
    mapsList = getAvailableMaps();
    if (selected.entity.path?.startsWith('locations/')) {
      const fresh = await loadEntity(selected.entity.path);
      if (fresh && !dirty) {
        // Only re-hydrate from disk if the user hasn't started editing —
        // never blow away unsaved work.
        selectEntity(fresh);
      } else if (fresh) {
        // User has unsaved edits. Just update the child_map dropdown so the
        // newly-linked sub-map shows up.
        const cm = (fresh.frontmatter as Record<string, unknown>).child_map as string | undefined;
        if (cm && !childMapDraft) childMapDraft = cm;
      }
    }
  }

  async function refreshSceneTypes() {
    try {
      sceneTypesList = await getSceneTypes();
    } catch (e) {
      console.warn('SidePanel: scene_types load failed', (e as Error).message);
      sceneTypesList = [];
    }
  }

  onMount(() => {
    window.addEventListener('map:refresh', onMapRefresh);
    window.addEventListener('config:changed', refreshSceneTypes);
    void refreshSceneTypes();
  });
  onDestroy(() => {
    window.removeEventListener('map:refresh', onMapRefresh);
    window.removeEventListener('config:changed', refreshSceneTypes);
  });

  function markDirty() { dirty = true; }

  async function save() {
    const e = selected.entity;
    if (!e) return;
    saving = true;
    try {
      e.body = bodyDraft;
      e.frontmatter.status = statusDraft;
      // Persist name (kept separate from id, which is the immutable slug).
      const trimmedName = nameDraft.trim();
      if (trimmedName) e.frontmatter.name = trimmedName;
      else delete (e.frontmatter as Record<string, unknown>).name;
      e.frontmatter.tags = tagsDraft
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      const fm = e.frontmatter as Record<string, unknown>;
      if (supportsColor) {
        if (colorDraft) fm.color = colorDraft;
        else delete fm.color;
      }
      if (isCharacter) {
        const r = roleDraft.trim();
        if (r) fm.role = r;
        else delete fm.role;
      }
      if (isPin) {
        const m = mapDraft.trim();
        if (m) fm.map = m; else delete fm.map;
        const cm = childMapDraft.trim();
        if (cm) fm.child_map = cm; else delete fm.child_map;
      }
      if (isScene) {
        fm.scene_type = sceneTypeDraft;
        const s = summaryDraft.trim();
        if (s) fm.summary = s; else delete fm.summary;
        // Comma-separated → trimmed slug list. Empty entries dropped so
        // YAML round-trips clean and an LLM reading the file doesn't see
        // bogus refs like `leads_to: ["", "tavern"]`.
        const parseList = (raw: string) =>
          raw.split(',').map((x) => x.trim()).filter(Boolean);
        fm.leads_to = parseList(leadsToDraft);
        fm.branches_to = parseList(branchesToDraft);
        fm.locations = parseList(sceneLocationsDraft);
        fm.npcs = parseList(sceneNpcsDraft);
        fm.features = parseList(sceneFeaturesDraft);
      }
      await saveEntity(e);
      dirty = false;
      toast.ok(`Saved ${e.path}`);
    } catch (err) {
      toast.err(`Save failed: ${(err as Error).message}`);
    } finally {
      saving = false;
    }
  }

  async function remove() {
    const e = selected.entity;
    if (!e) return;
    const ok = await confirmDialog({
      title: `Delete ${e.frontmatter.id}?`,
      body: `Removes data/${e.path} from disk.`,
      okLabel: 'Delete',
      danger: true
    });
    if (!ok) return;
    try {
      await deleteEntity(e.path);
      toast.ok(`Deleted ${e.path}`);
      selectEntity(null);
    } catch (err) {
      toast.err(`Delete failed: ${(err as Error).message}`);
    }
  }

  async function onImageDrop(ev: DragEvent) {
    ev.preventDefault();
    const e = selected.entity;
    if (!e || !ev.dataTransfer) return;
    const subdir = e.path.replace(/\.md$/, '').replace(/^[^/]+\//, '');
    const typeDir = e.path.split('/')[0];
    const images: string[] = (e.frontmatter.images as string[]) ?? [];
    for (const file of Array.from(ev.dataTransfer.files)) {
      if (!file.type.startsWith('image/')) continue;
      const dest = `${typeDir}/${subdir}/${safeAssetName(file.name)}`;
      await uploadAsset(dest, file);
      const ref = `assets/${dest}`;
      if (!images.includes(ref)) images.push(ref);
    }
    e.frontmatter.images = images;
    markDirty();
  }

  // Sanitise a user-supplied filename for use as a path segment. Spaces,
  // unicode, and ".." segments would all break the asset path or escape the
  // assets dir on the server side. Preserves the extension; slugifies the
  // stem; falls back to a timestamp if the stem slugifies to empty.
  function safeAssetName(name: string): string {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '') : '';
    const slug = makeSlug(stem) || `upload-${Date.now()}`;
    return ext ? `${slug}.${ext}` : slug;
  }

  // --- [[ref]] autocomplete ---

  function onBodyInput() {
    markDirty();
    if (!bodyEl) return;
    const pos = bodyEl.selectionStart ?? 0;
    // Find the most recent "[[" before the cursor with no closing "]]" or whitespace between.
    const upto = bodyDraft.slice(0, pos);
    const lastOpen = upto.lastIndexOf('[[');
    if (lastOpen === -1) { acOpen = false; return; }
    const between = upto.slice(lastOpen + 2);
    if (between.includes(']') || between.includes('\n')) { acOpen = false; return; }
    // We're inside an unclosed [[ bracket — open the popover.
    acStart = lastOpen + 2;
    acQuery = between;
    acResults = suggestRefs(acQuery, 10);
    acCursor = 0;
    acOpen = acResults.length > 0;
  }

  async function pickRef(r: RefMatch) {
    if (!bodyEl) return;
    const before = bodyDraft.slice(0, acStart - 2); // strip the [[
    const after = bodyDraft.slice(bodyEl.selectionStart ?? bodyDraft.length);
    const insert = `[[${r.ref}]]`;
    bodyDraft = before + insert + after;
    acOpen = false;
    markDirty();
    await tick();
    const newPos = before.length + insert.length;
    bodyEl.focus();
    bodyEl.setSelectionRange(newPos, newPos);
  }

  function onBodyKey(ev: KeyboardEvent) {
    if (!acOpen) return;
    if (ev.key === 'ArrowDown') { ev.preventDefault(); acCursor = Math.min(acResults.length - 1, acCursor + 1); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); acCursor = Math.max(0, acCursor - 1); }
    else if (ev.key === 'Enter' || ev.key === 'Tab') {
      const r = acResults[acCursor];
      if (r) { ev.preventDefault(); void pickRef(r); }
    }
    else if (ev.key === 'Escape') { acOpen = false; }
  }

  // --- AI export ---
  // Bundle the current entity + every entity referenced by its `related:` plus
  // every entity that backlinks to it. Output is one MD blob you can paste to
  // me without further curation.
  async function exportContextPack() {
    const e = selected.entity;
    if (!e) return;
    const lines: string[] = [];
    lines.push(`# Context pack: ${e.path}`);
    lines.push('');
    lines.push(`Generated ${new Date().toISOString()}.`);
    lines.push('');
    lines.push('## Primary entity');
    lines.push('');
    lines.push('```yaml');
    lines.push(JSON.stringify(e.frontmatter, null, 2));
    lines.push('```');
    lines.push('');
    lines.push(e.body);
    lines.push('');

    // 1-hop forward (related)
    const related = (e.frontmatter.related as string[]) ?? [];
    const seenPaths = new Set<string>([e.path]);
    if (related.length) {
      lines.push('## Forward links (related)');
      lines.push('');
      for (const r of related) {
        const path = resolveRef(r);
        if (!path || seenPaths.has(path)) continue;
        seenPaths.add(path);
        const f = await loadEntity(path);
        if (!f) {
          lines.push(`### ${r} — *broken ref* (no file at ${path})`);
          lines.push('');
          continue;
        }
        lines.push(`### ${r} (${path})`);
        lines.push(`- type: ${f.frontmatter.type ?? '?'}`);
        lines.push(`- status: ${f.frontmatter.status ?? '?'}`);
        lines.push('');
        lines.push(f.body.trim());
        lines.push('');
      }
    }

    // 1-hop backward (backlinks)
    const back = backlinks;
    if (back.length) {
      lines.push('## Backlinks (entities that reference this)');
      lines.push('');
      for (const b of back) {
        if (seenPaths.has(b.path)) continue;
        seenPaths.add(b.path);
        const f = await loadEntity(b.path);
        if (!f) continue;
        lines.push(`### ${f.frontmatter.type}:${f.frontmatter.id} (${b.path})`);
        lines.push(`- status: ${f.frontmatter.status ?? '?'}`);
        lines.push('');
        lines.push(f.body.trim());
        lines.push('');
      }
    }

    const blob = lines.join('\n');
    try {
      await navigator.clipboard.writeText(blob);
      toast.ok(`Copied context pack (${blob.length.toLocaleString()} chars)`);
    } catch {
      // Fallback: open in a new tab so the user can copy manually
      const w = window.open('', '_blank');
      w?.document.write(`<pre>${blob.replace(/[<>&]/g, (c) => ({'<':'&lt;','>':'&gt;','&':'&amp;'}[c]!))}</pre>`);
      toast.info('Clipboard blocked — opened in new tab');
    }
  }

  async function jumpTo(path: string) {
    const fresh = await loadEntity(path);
    if (fresh) selectEntity(fresh);
  }
</script>

<aside ondragover={(e) => e.preventDefault()} ondrop={onImageDrop}>
  <header>
    <div class="title">
      <span class="type">{selected.entity?.frontmatter.type ?? '?'}</span>
      <input
        class="name-input"
        bind:value={nameDraft}
        oninput={markDirty}
        placeholder="display name (with spaces)"
      />
    </div>
    {#if supportsBulkChildren}
      <button onclick={() => (bulkOpen = true)} title="Bulk-create child entities by pasting a list">+ Children…</button>
    {/if}
    <button onclick={exportContextPack} title="Copy entity + 1-hop neighbours as MD for AI context">📋 AI</button>
    <button onclick={() => selectEntity(null)} title="Close">×</button>
  </header>
  {#if selected.entity?.frontmatter.id}
    <div class="id-row" title="Immutable slug used in cross-refs and the file path. Edit the name above instead.">
      <span class="id-label">id</span>
      <code>{selected.entity.frontmatter.id}</code>
    </div>
  {/if}

  <div class="meta">
    <label>
      Status
      <select bind:value={statusDraft} onchange={markDirty}>
        <option value="stub">stub</option>
        <option value="drafted">drafted</option>
        <option value="locked">locked</option>
      </select>
    </label>
    {#if selected.entity?.frontmatter.coords}
      <div class="coords">{fmtCoords(selected.entity.frontmatter.coords as [number, number])}</div>
    {/if}
    {#if isPin}
      {@const subMaps = mapsList.filter((m) => m.parent_pin === selected.entity?.frontmatter.id)}
      <label class="map">
        Map
        <select bind:value={mapDraft} onchange={markDirty}>
          {#if mapsList.length === 0}
            <option value="">(no maps yet)</option>
          {/if}
          {#each mapsList as m (m.id)}
            <option value={m.id}>{m.parent_map ? '↳ ' : ''}{m.name}</option>
          {/each}
        </select>
      </label>
      <label class="child-map">
        Sub-map (drill-down)
        <span class="child-map-row">
          <select bind:value={childMapDraft} onchange={markDirty}>
            <option value="">(none)</option>
            {#each mapsList as m (m.id)}
              <option value={m.id}>{m.name}</option>
            {/each}
          </select>
          <button
            class="add-submap"
            type="button"
            onclick={() => {
              const id = selected.entity?.frontmatter.id as string | undefined;
              if (id) openSettings('maps', { parentPin: id });
            }}
            title="Open Settings → Maps and pre-fill this pin as the parent"
          >+ New</button>
        </span>
        {#if subMaps.length > 0 && !childMapDraft}
          <span class="child-hint">
            {subMaps.length} sub-map{subMaps.length === 1 ? '' : 's'} reference this pin —
            <button class="link" onclick={() => { childMapDraft = subMaps[0].id; markDirty(); }}>
              link {subMaps[0].name}?
            </button>
          </span>
        {/if}
      </label>
    {/if}
    {#if supportsColor}
      <label class="color">
        Colour
        <span class="color-row">
          <input type="color" bind:value={colorDraft} oninput={markDirty} />
          {#if colorDraft}
            <button class="clear" onclick={() => { colorDraft = ''; markDirty(); }} title="Clear">×</button>
          {/if}
        </span>
      </label>
    {/if}
  </div>

  {#if isCharacter}
    <label class="full">
      Role
      <input bind:value={roleDraft} oninput={markDirty} placeholder="ally / antagonist / questgiver / npc / merchant" />
    </label>
  {/if}

  {#if isScene}
    <div class="scene-grid">
      <label>
        Scene type
        <select bind:value={sceneTypeDraft} onchange={markDirty}>
          {#each sceneTypesList as t (t.id)}
            <option value={t.id}>{t.emoji} {t.label}</option>
          {/each}
          {#if sceneTypeDraft && !sceneTypesList.some((t) => t.id === sceneTypeDraft)}
            <!-- Stranded value — show it so the user can see what's stored
                 instead of having it silently rewritten on first save. -->
            <option value={sceneTypeDraft}>(unknown: {sceneTypeDraft})</option>
          {/if}
        </select>
      </label>
      <label class="full">
        Summary <span class="hint-inline">— one line shown on the storyboard card</span>
        <input
          bind:value={summaryDraft}
          oninput={markDirty}
          maxlength="180"
          placeholder="What happens in this scene, in one line."
        />
      </label>
    </div>
    <label class="full">
      Leads to <span class="hint-inline">— scene slugs, comma-separated · solid arrows on the board</span>
      <input bind:value={leadsToDraft} oninput={markDirty} placeholder="docks, confrontation" />
    </label>
    <label class="full">
      Branches to <span class="hint-inline">— scene slugs, comma-separated · dashed arrows (conditional / optional)</span>
      <input bind:value={branchesToDraft} oninput={markDirty} placeholder="investigate-thief" />
    </label>
    <div class="scene-refs">
      <label>
        Locations <span class="hint-inline">— pin slugs</span>
        <input bind:value={sceneLocationsDraft} oninput={markDirty} placeholder="riverhold, old-keep" />
      </label>
      <label>
        NPCs <span class="hint-inline">— character slugs</span>
        <input bind:value={sceneNpcsDraft} oninput={markDirty} placeholder="seraphine" />
      </label>
      <label>
        Features <span class="hint-inline">— feature slugs</span>
        <input bind:value={sceneFeaturesDraft} oninput={markDirty} placeholder="thieves-guild" />
      </label>
    </div>
  {/if}

  <label class="full">
    Tags (comma-separated)
    <input bind:value={tagsDraft} oninput={markDirty} placeholder="capital, fortified, river" />
  </label>

  <label class="full body-wrap">
    Body
    <textarea
      bind:this={bodyEl}
      bind:value={bodyDraft}
      oninput={onBodyInput}
      onkeydown={onBodyKey}
      onblur={() => setTimeout(() => (acOpen = false), 100)}
      rows={20}
      placeholder="Free-form markdown. Use [[type:slug]] for cross-refs — autocompletes as you type."
    ></textarea>
    {#if acOpen}
      <div class="ac" role="listbox">
        {#each acResults as r, i}
          <button
            class="ac-item"
            class:active={i === acCursor}
            onmousedown={(e) => { e.preventDefault(); void pickRef(r); }}
            onmouseenter={() => (acCursor = i)}
          >
            <span class="ac-type">{r.type}</span>
            <span class="ac-id">{r.id}</span>
          </button>
        {/each}
      </div>
    {/if}
  </label>

  {#if backlinks.length > 0}
    <div class="backlinks">
      <div class="bk-head">Backlinks ({backlinks.length})</div>
      {#each backlinks as b}
        <button class="bk" onclick={() => jumpTo(b.path)} title={b.path}>
          <span class="bk-type">{b.type}</span>
          <span class="bk-id">{b.id}</span>
          <span class="bk-status" data-s={b.status}>{b.status}</span>
        </button>
      {/each}
    </div>
  {/if}

  {#if (selected.entity?.frontmatter.images as string[] | undefined)?.length}
    <div class="images">
      <div class="label">Images</div>
      {#each selected.entity!.frontmatter.images as string[] as img}
        <div class="img-row">
          <img src={'/' + img} alt={img} />
          <code>{img}</code>
        </div>
      {/each}
    </div>
  {:else}
    <div class="hint">Drop images anywhere on this panel to attach.</div>
  {/if}

  <footer>
    <button class="danger" onclick={remove}>Delete</button>
    <div class="path">{selected.entity?.path}</div>
    <button class="save" disabled={!dirty || saving} onclick={save}>
      {saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
    </button>
  </footer>
</aside>

<BulkChildrenModal bind:open={bulkOpen} parent={selected.entity} />

<style>
  aside {
    position: absolute;
    top: 0;
    right: 0;
    height: 100%;
    width: 480px;
    background: var(--bg-2);
    border-left: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 0.75rem;
    overflow-y: auto;
    z-index: 1000;
  }
  header {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding-bottom: 0.4rem;
    border-bottom: 1px solid var(--border);
  }
  .title { display: flex; gap: 0.5rem; align-items: center; flex: 1; min-width: 0; }
  .type {
    font-size: 0.7rem;
    text-transform: uppercase;
    color: var(--fg-dim);
    letter-spacing: 0.06em;
    flex-shrink: 0;
  }
  .name-input {
    flex: 1;
    min-width: 0;
    font-weight: 600;
    color: var(--accent);
    background: transparent;
    border: 1px solid transparent;
    padding: 0.2rem 0.4rem;
    border-radius: 3px;
    font-size: 0.95rem;
  }
  .name-input:hover, .name-input:focus {
    border-color: var(--border);
    background: var(--bg);
  }
  .id-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.65rem;
    color: var(--fg-dim);
    margin-bottom: 0.4rem;
    cursor: help;
  }
  .id-label {
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .id-row code {
    background: var(--bg);
    padding: 0.05rem 0.35rem;
    border-radius: 3px;
    font-family: ui-monospace, monospace;
  }
  .meta { display: flex; gap: 0.6rem; align-items: end; }
  .coords { font-family: ui-monospace, monospace; font-size: 0.8rem; color: var(--fg-dim); }
  .color { width: auto; }
  .color-row { display: flex; align-items: center; gap: 0.3rem; }
  .map { width: auto; min-width: 140px; }
  .child-map { width: auto; min-width: 200px; }
  .child-map-row { display: flex; align-items: center; gap: 0.3rem; }
  .add-submap {
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--accent);
    border-radius: 3px;
    padding: 0.25rem 0.45rem;
    font-size: 0.72rem;
    cursor: pointer;
    white-space: nowrap;
  }
  .add-submap:hover { border-color: var(--accent); }
  .child-hint {
    display: block;
    font-size: 0.7rem;
    color: var(--fg-dim);
    margin-top: 0.3rem;
  }
  .child-hint .link {
    background: none;
    border: none;
    color: var(--accent);
    cursor: pointer;
    padding: 0;
    font-size: 0.7rem;
    text-decoration: underline;
  }
  .color input[type="color"] {
    width: 32px;
    height: 28px;
    padding: 0;
    border: 1px solid var(--border);
    background: transparent;
    cursor: pointer;
  }
  .clear { padding: 0 0.4rem; font-size: 0.85rem; }
  label { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.78rem; color: var(--fg-dim); }
  label.full { width: 100%; }
  .body-wrap { position: relative; }
  textarea { width: 100%; }
  .ac {
    position: absolute;
    left: 4px;
    bottom: -4px;
    transform: translateY(100%);
    background: var(--bg-2);
    border: 1px solid var(--accent-dim);
    border-radius: 4px;
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.6);
    z-index: 1100;
    min-width: 240px;
    max-height: 240px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
  }
  .ac-item {
    text-align: left;
    background: transparent;
    border: none;
    color: var(--fg);
    padding: 0.3rem 0.6rem;
    cursor: pointer;
    display: grid;
    grid-template-columns: 80px 1fr;
    gap: 0.5rem;
    align-items: center;
    border-radius: 0;
  }
  .ac-item.active { background: var(--bg-3); }
  .ac-type {
    font-size: 0.65rem;
    text-transform: uppercase;
    color: var(--fg-dim);
    letter-spacing: 0.05em;
  }
  .ac-id { font-family: ui-monospace, monospace; font-size: 0.78rem; }

  .backlinks {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding-top: 0.4rem;
    border-top: 1px solid var(--border);
  }
  .bk-head {
    font-size: 0.7rem;
    text-transform: uppercase;
    color: var(--fg-dim);
    letter-spacing: 0.06em;
    margin-bottom: 0.2rem;
  }
  .bk {
    display: grid;
    grid-template-columns: 80px 1fr auto;
    gap: 0.5rem;
    align-items: center;
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--fg);
    padding: 0.3rem 0.5rem;
    border-radius: 3px;
    cursor: pointer;
    text-align: left;
    font-size: 0.78rem;
  }
  .bk:hover { border-color: var(--accent-dim); background: var(--bg-3); }
  .bk-type {
    font-size: 0.65rem;
    text-transform: uppercase;
    color: var(--fg-dim);
    letter-spacing: 0.05em;
  }
  .bk-id { font-family: ui-monospace, monospace; }
  .bk-status {
    font-size: 0.6rem;
    text-transform: uppercase;
    background: var(--bg-3);
    color: var(--fg-dim);
    padding: 0.05rem 0.3rem;
    border-radius: 3px;
  }
  .bk-status[data-s="locked"] { background: rgba(212,175,55,0.2); color: #d4af37; }
  .bk-status[data-s="drafted"] { background: rgba(58,143,183,0.2); color: #69b8e0; }

  .scene-grid {
    display: grid;
    grid-template-columns: 140px 1fr;
    gap: 0.4rem 0.6rem;
    align-items: end;
  }
  .scene-grid label.full { grid-column: 1 / -1; }
  .scene-refs {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 0.4rem 0.6rem;
  }
  .hint-inline {
    font-size: 0.65rem;
    color: var(--fg-dim);
    font-style: italic;
    margin-left: 0.25rem;
  }
  .images { display: flex; flex-direction: column; gap: 0.4rem; }
  .images .label { font-size: 0.78rem; color: var(--fg-dim); }
  .img-row {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    padding: 0.3rem;
    background: var(--bg);
    border-radius: 4px;
  }
  .img-row img { max-width: 80px; max-height: 80px; border-radius: 3px; }
  .img-row code { font-size: 0.72rem; color: var(--fg-dim); word-break: break-all; }
  .hint {
    font-size: 0.78rem;
    color: var(--fg-dim);
    padding: 0.6rem;
    background: var(--bg);
    border-radius: 4px;
    border: 1px dashed var(--border);
  }
  footer {
    margin-top: auto;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding-top: 0.6rem;
    border-top: 1px solid var(--border);
  }
  .path {
    font-family: ui-monospace, monospace;
    font-size: 0.72rem;
    color: var(--fg-dim);
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
