<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte';
  import {
    SvelteFlow,
    Background,
    Controls,
    MiniMap,
    ConnectionMode,
    useSvelteFlow,
    type Node,
    type Edge,
    type NodeTypes
  } from '@xyflow/svelte';
  import SceneNode from './SceneNode.svelte';
  import { buildSceneTypeMap, sceneTypeMeta, type SceneTypeDef, type SceneTypeMetaMap } from '../lib/sceneTypes';
  import { getSceneTypes, invalidateConfigCaches } from '../lib/config';
  import FlowApiBridge from './FlowApiBridge.svelte';
  import {
    listEntities, loadEntity, saveEntity, deleteEntity, makeSlug, today, displayName,
    type Entity
  } from '../lib/entity';
  import { selectEntity } from '../lib/store.svelte';
  import { toast } from '../lib/toast.svelte';
  import { confirmDialog } from '../lib/confirm.svelte';
  import { promptDialog } from '../lib/prompt.svelte';
  import { templateFor } from '../lib/templates';

  // --- State ----------------------------------------------------------------

  // Source of truth: entity-by-id Map. Nodes/edges are derived from this.
  // Plain Map (not $state) — Svelte 5's $state proxy doesn't track Map
  // mutations, and we don't need it to: every mutation here is paired with
  // an explicit rebuildGraph() that overwrites nodes/rawEdges, both of
  // which ARE $state. Treat `scenes` as a const reference and mutate in
  // place; never reassign (Svelte warns about reassignments to non-$state).
  const scenes = new Map<string, Entity>();

  // Reactive mirror of `scenes` for the sidebar's $derived `filtered`. Kept
  // in sync inside rebuildGraph() so we update both on every mutation.
  let scenesList: Entity[] = $state([]);

  let nodes: Node[] = $state([]);
  let rawEdges: Edge[] = $state([]);
  let inflightWrites = $state(0);
  let lastSaveError = $state('');
  let lastSaveAt = $state(0);

  // Loaded scene_types config (populated in onMount + reloaded on
  // `config:changed`). Drives the SceneNode meta, the SidePanel-style
  // filter chips, and the chip colour map for cards in the sidebar.
  let sceneTypes = $state<SceneTypeDef[]>([]);
  let sceneTypeMap = $derived<SceneTypeMetaMap>(buildSceneTypeMap(sceneTypes));

  // Sidebar / filter state.
  let sidebarOpen = $state(true);
  let search = $state('');
  // Scene-type ids the user wants to see. Plain strings — the loaded
  // sceneTypes list is the validating authority, not a const enum.
  let typeFilter: Set<string> = $state(new Set());
  let statusFilter: Set<'stub' | 'drafted' | 'locked'> = $state(new Set());

  // Inline-create state.
  let creating = $state(false);
  let newName = $state('');
  let newNameInput: HTMLInputElement | undefined = $state();
  let creationError = $state('');

  // Edge popover — opens on edge click, lets user toggle kind or remove.
  // Plain typed-bucket edges (leads_to / branches_to) keep this simpler than
  // FeaturesTab's full kind picker.
  let edgePopover = $state<{
    open: boolean;
    edgeId: string;
    source: string;
    target: string;
    kind: 'leads_to' | 'branches_to';
    x: number;
    y: number;
  }>({ open: false, edgeId: '', source: '', target: '', kind: 'leads_to', x: 0, y: 0 });

  // Track scenes referenced by leads_to / branches_to that don't exist on disk.
  // Surfaced as a sidebar warning so the user can reach in and clean them up.
  let brokenRefs = $state<Array<{ from: string; to: string; kind: 'leads_to' | 'branches_to' }>>([]);

  type FlowApi = ReturnType<typeof useSvelteFlow>;
  let flowApi: FlowApi | null = $state(null);

  const nodeTypes: NodeTypes = { scene: SceneNode as never };

  // --- Save plumbing --------------------------------------------------------

  // Wrap saveEntity so all writes flow through the in-flight counter, the
  // same pattern FeaturesTab uses. The counter drives the "saving…/saved"
  // badge; lastSaveError surfaces the most recent failure.
  async function trackedSave(e: Entity): Promise<void> {
    inflightWrites++;
    try {
      await saveEntity(e);
      lastSaveAt = Date.now();
      lastSaveError = '';
    } catch (err) {
      lastSaveError = (err as Error).message;
      throw err;
    } finally {
      inflightWrites--;
    }
  }

  // --- Loading + graph building --------------------------------------------

  async function loadScenes() {
    const files = await listEntities('scenes');
    scenes.clear();
    for (const rel of files) {
      if (!rel.endsWith('.md')) continue;
      const e = await loadEntity(`scenes/${rel}`);
      if (!e) continue;
      const id = (e.frontmatter.id as string | undefined) ?? rel.replace(/\.md$/, '');
      scenes.set(id, e);
    }
    rebuildGraph();
  }

  // Build xyflow's nodes + edges from the scenes Map. Position falls back to a
  // 4-column grid for any scene without a saved graph_pos. The grid position
  // is also saved back to disk so subsequent loads are stable (no jitter).
  function rebuildGraph() {
    const ids = [...scenes.keys()];
    const cols = 4;
    const newNodes: Node[] = [];
    const needsPositionSave: Entity[] = [];

    // Compute incoming-edge counts so SceneNode can flag "start" scenes
    // (no scene leads to them) — useful for navigating long boards.
    const incomingCount = new Map<string, number>();
    for (const e of scenes.values()) {
      const fm = e.frontmatter as Record<string, unknown>;
      for (const k of ['leads_to', 'branches_to'] as const) {
        const arr = (fm[k] as string[] | undefined) ?? [];
        for (const t of arr) incomingCount.set(t, (incomingCount.get(t) ?? 0) + 1);
      }
    }

    // Broken-ref tally rebuilt every pass.
    const broken: typeof brokenRefs = [];

    ids.forEach((id, i) => {
      const e = scenes.get(id)!;
      const fm = e.frontmatter as Record<string, unknown>;
      const cached = fm.graph_pos as { x: number; y: number } | undefined;
      const sceneTypeRaw = (fm.scene_type as string | undefined) ?? '';
      // No coerce-to-default: pass through whatever the YAML says and let
      // SceneNode render via sceneTypeMeta() so a deleted/renamed type
      // shows as "•" instead of silently relabeling to "discovery".
      const safeType = sceneTypeRaw.trim() || 'discovery';

      let position = cached;
      if (!position) {
        position = { x: (i % cols) * 280, y: Math.floor(i / cols) * 160 };
        // Persist immediately so the next load is stable. Skip if the entity
        // was just created (createScene already set graph_pos).
        fm.graph_pos = position;
        needsPositionSave.push(e);
      }

      // Count broken refs for this card so the badge surfaces in the node UI.
      let nodeBroken = 0;
      for (const k of ['leads_to', 'branches_to'] as const) {
        const arr = (fm[k] as string[] | undefined) ?? [];
        for (const t of arr) {
          if (!scenes.has(t)) {
            nodeBroken++;
            broken.push({ from: id, to: t, kind: k });
          }
        }
      }

      newNodes.push({
        id,
        type: 'scene',
        position,
        data: {
          label: displayName(e.frontmatter),
          status: (fm.status as 'stub' | 'drafted' | 'locked') ?? 'stub',
          sceneType: safeType,
          meta: sceneTypeMeta(sceneTypeMap, safeType),
          summary: (fm.summary as string | undefined) ?? '',
          isStart: (incomingCount.get(id) ?? 0) === 0,
          brokenRefs: nodeBroken
        }
      });
    });

    // Fire-and-forget grid-default saves so the file timestamps stay in sync.
    // No await — UI shouldn't wait on disk for the first paint.
    for (const e of needsPositionSave) {
      void trackedSave(e).catch((err) =>
        console.warn(`grid-default save failed for ${e.path}`, err)
      );
    }

    // Edges: one per (source, target, kind) tuple. Same source can lead to and
    // branch to the same target — render both, since they tell the user
    // different things. xyflow needs unique edge ids; encode kind into the id.
    const newEdges: Edge[] = [];
    for (const [id, e] of scenes) {
      const fm = e.frontmatter as Record<string, unknown>;
      for (const k of ['leads_to', 'branches_to'] as const) {
        const arr = (fm[k] as string[] | undefined) ?? [];
        for (const t of arr) {
          if (!scenes.has(t)) continue; // broken ref — not rendered
          newEdges.push({
            id: `${id}->${t}::${k}`,
            source: id,
            target: t,
            data: { kind: k }
          });
        }
      }
    }

    nodes = newNodes;
    rawEdges = newEdges;
    brokenRefs = broken;
    scenesList = [...scenes.values()];
  }

  // Pick handles based on relative card centres so edges enter/exit the
  // closest sides — avoids long crossing curves. Lifted directly from
  // FeaturesTab.pickHandles().
  function pickHandles(src: Node, tgt: Node): { sourceHandle: string; targetHandle: string } {
    const sw = (src.measured?.width ?? (src.width as number | undefined) ?? 240);
    const sh = (src.measured?.height ?? (src.height as number | undefined) ?? 110);
    const tw = (tgt.measured?.width ?? (tgt.width as number | undefined) ?? 240);
    const th = (tgt.measured?.height ?? (tgt.height as number | undefined) ?? 110);
    const sx = src.position.x + sw / 2;
    const sy = src.position.y + sh / 2;
    const tx = tgt.position.x + tw / 2;
    const ty = tgt.position.y + th / 2;
    const dx = tx - sx;
    const dy = ty - sy;
    if (Math.abs(dx) >= Math.abs(dy)) {
      return dx > 0
        ? { sourceHandle: 'right', targetHandle: 'left' }
        : { sourceHandle: 'left', targetHandle: 'right' };
    }
    return dy > 0
      ? { sourceHandle: 'bottom', targetHandle: 'top' }
      : { sourceHandle: 'top', targetHandle: 'bottom' };
  }

  // Decorated edges fed to SvelteFlow — handle picks + per-kind styling.
  let edges: Edge[] = $derived.by(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    return rawEdges.map((e) => {
      const s = byId.get(e.source);
      const t = byId.get(e.target);
      const kind = ((e.data as { kind?: 'leads_to' | 'branches_to' } | undefined)?.kind ?? 'leads_to');
      const handles = s && t ? pickHandles(s, t) : { sourceHandle: undefined, targetHandle: undefined };
      const isBranch = kind === 'branches_to';
      const color = isBranch ? '#e09556' : '#9ca3af';
      const dash = isBranch ? 'stroke-dasharray: 6 4;' : '';
      return {
        ...e,
        ...handles,
        style: `stroke: ${color}; stroke-width: 2; ${dash}`,
        label: isBranch ? '? branch' : '',
        labelStyle: `fill: ${color}; font-weight: 600; font-size: 11px;`,
        labelBgStyle: `fill: var(--bg-2, #1a1a1a); fill-opacity: 0.85;`,
        labelBgPadding: [4, 2] as [number, number],
        labelBgBorderRadius: 3,
        markerEnd: { type: 'arrowclosed', color, width: 18, height: 18 } as never
      };
    });
  });

  // --- Filtering ------------------------------------------------------------

  let filtered = $derived.by<Entity[]>(() => {
    const q = search.trim().toLowerCase();
    const noType = typeFilter.size === 0;
    const noStatus = statusFilter.size === 0;
    const out: Entity[] = [];
    for (const e of scenesList) {
      const fm = e.frontmatter as Record<string, unknown>;
      const sceneType = (fm.scene_type as string | undefined) ?? 'discovery';
      const status = (fm.status as 'stub' | 'drafted' | 'locked' | undefined) ?? 'stub';
      if (!noType && !typeFilter.has(sceneType)) continue;
      if (!noStatus && !statusFilter.has(status)) continue;
      if (q) {
        const id = ((fm.id as string) ?? '').toLowerCase();
        const name = displayName(e.frontmatter).toLowerCase();
        const summary = ((fm.summary as string) ?? '').toLowerCase();
        const body = e.body.toLowerCase();
        if (!id.includes(q) && !name.includes(q) && !summary.includes(q) && !body.includes(q)) continue;
      }
      out.push(e);
    }
    out.sort((a, b) => displayName(a.frontmatter).localeCompare(displayName(b.frontmatter)));
    return out;
  });

  let filtersActive = $derived(typeFilter.size > 0 || statusFilter.size > 0 || search.trim().length > 0);

  function toggleType(t: string) {
    if (typeFilter.has(t)) typeFilter.delete(t);
    else typeFilter.add(t);
    typeFilter = new Set(typeFilter);
  }
  function toggleStatus(s: 'stub' | 'drafted' | 'locked') {
    if (statusFilter.has(s)) statusFilter.delete(s);
    else statusFilter.add(s);
    statusFilter = new Set(statusFilter);
  }
  function clearFilters() {
    typeFilter = new Set();
    statusFilter = new Set();
    search = '';
  }

  // --- Inline create --------------------------------------------------------

  async function startCreate() {
    creating = true;
    creationError = '';
    newName = '';
    await tick();
    newNameInput?.focus();
  }

  function cancelCreate() {
    creating = false;
    newName = '';
    creationError = '';
  }

  // Find a non-overlapping spawn position to the right of existing scenes so
  // new cards don't pile up on top of the same coordinate.
  function chooseSpawnPosition(): { x: number; y: number } {
    if (scenes.size === 0) return { x: 0, y: 0 };
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const e of scenes.values()) {
      const fm = e.frontmatter as Record<string, unknown>;
      const p = fm.graph_pos as { x: number; y: number } | undefined;
      if (!p) continue;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    if (maxX === -Infinity) return { x: 0, y: 0 };
    return { x: maxX + 280, y: maxY };
  }

  async function commitCreate() {
    const name = newName.trim();
    if (!name) return;
    const slug = makeSlug(name);
    if (scenes.has(slug)) {
      creationError = `"${slug}" already exists.`;
      return;
    }
    await createScene(name, slug);
    creating = false;
    newName = '';
  }

  async function createScene(name: string, slug: string) {
    const tpl = templateFor('scene');
    const e: Entity = {
      path: `scenes/${slug}.md`,
      frontmatter: {
        id: slug,
        name,
        type: 'scene',
        status: 'stub',
        created: today(),
        updated: today(),
        graph_pos: chooseSpawnPosition(),
        ...(tpl.frontmatter ?? {})
      },
      body: tpl.body(name)
    };
    try {
      await trackedSave(e);
      toast.ok(`Created scene '${name}'`);
      await loadScenes();
      const fresh = scenes.get(slug);
      if (fresh) selectEntity(fresh);
    } catch (err) {
      creationError = `Save failed: ${(err as Error).message}`;
      toast.err(creationError);
    }
  }

  // Empty-state primary action — same as inline create but with a nicer
  // dialog because the toolbar isn't always in the user's eyeline yet.
  async function addFirstScene() {
    const name = (await promptDialog({
      title: 'New scene',
      placeholder: 'The Tide & Hammer, Boss fight, Crossing the bridge…',
      okLabel: 'Create'
    }))?.trim();
    if (!name) return;
    const slug = makeSlug(name);
    if (scenes.has(slug)) {
      toast.err(`Scene '${slug}' already exists.`);
      return;
    }
    await createScene(name, slug);
  }

  function onCreateKey(ev: KeyboardEvent) {
    if (ev.key === 'Enter') { ev.preventDefault(); void commitCreate(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); cancelCreate(); }
  }

  // --- Drag-stop persistence ------------------------------------------------

  let dragSaveTimer: ReturnType<typeof setTimeout> | null = null;
  function flushDragSave() {
    if (dragSaveTimer) {
      clearTimeout(dragSaveTimer);
      dragSaveTimer = null;
    }
  }

  async function persistMovedNodes(moved: Node[]): Promise<number> {
    const writes: Promise<void>[] = [];
    for (const node of moved) {
      const e = scenes.get(node.id);
      if (!e) continue;
      const fm = e.frontmatter as Record<string, unknown>;
      const prev = fm.graph_pos as { x: number; y: number } | undefined;
      const next = { x: Math.round(node.position.x), y: Math.round(node.position.y) };
      if (prev && prev.x === next.x && prev.y === next.y) continue;
      fm.graph_pos = next;
      writes.push(
        trackedSave(e).catch((err) => console.error(`drag save failed for ${node.id}`, err))
      );
    }
    await Promise.all(writes);
    return writes.length;
  }

  function onNodeDrag({ targetNode, nodes: dragged }: { targetNode: Node | null; nodes: Node[] }) {
    const moved = dragged && dragged.length > 0 ? dragged : (targetNode ? [targetNode] : []);
    if (moved.length === 0) return;
    flushDragSave();
    dragSaveTimer = setTimeout(() => {
      dragSaveTimer = null;
      void persistMovedNodes(moved);
    }, 300);
  }

  async function onNodeDragStop({ targetNode, nodes: dragged }: { targetNode: Node | null; nodes: Node[] }) {
    flushDragSave();
    const moved = dragged && dragged.length > 0 ? dragged : (targetNode ? [targetNode] : []);
    if (moved.length === 0) return;
    await persistMovedNodes(moved);
  }

  // --- Connect / disconnect / retype ---------------------------------------

  // New connections always start as `leads_to`. The user can promote to
  // `branches_to` (or remove) by clicking the rendered edge afterwards. This
  // mirrors FeaturesTab's "default kind, then click-to-retype" idiom — keeps
  // the connection gesture frictionless and avoids relying on shift detection
  // (xyflow's onconnect doesn't surface modifier keys reliably).
  async function onConnect(c: { source: string; target: string }) {
    if (c.source === c.target) return;
    const src = scenes.get(c.source);
    if (!src) return;
    const fm = src.frontmatter as Record<string, unknown>;
    // De-dupe across both buckets — if it's already linked anywhere, don't
    // double-add (would create a confusing pair of arrows).
    const leads = (fm.leads_to as string[] | undefined) ?? [];
    const branches = (fm.branches_to as string[] | undefined) ?? [];
    if (leads.includes(c.target) || branches.includes(c.target)) return;
    fm.leads_to = [...leads, c.target];
    try {
      await trackedSave(src);
      rebuildGraph();
    } catch (err) {
      toast.err(`Connect failed: ${(err as Error).message}`);
    }
  }

  function onEdgeClick({ edge, event }: { edge: Edge; event: MouseEvent | TouchEvent }) {
    const ev = event as MouseEvent;
    const kind = ((edge.data as { kind?: 'leads_to' | 'branches_to' } | undefined)?.kind ?? 'leads_to');
    edgePopover = {
      open: true,
      edgeId: edge.id,
      source: edge.source,
      target: edge.target,
      kind,
      x: ev.clientX,
      y: ev.clientY
    };
  }

  function closeEdgePopover() {
    edgePopover = { ...edgePopover, open: false };
  }

  // Move the ref from one bucket to the other on the source scene.
  async function setEdgeKind(newKind: 'leads_to' | 'branches_to') {
    const { source, target, kind: prev } = edgePopover;
    closeEdgePopover();
    if (newKind === prev) return;
    const src = scenes.get(source);
    if (!src) return;
    const fm = src.frontmatter as Record<string, unknown>;
    const oldArr = ((fm[prev] as string[] | undefined) ?? []).filter((x) => x !== target);
    const newArr = (fm[newKind] as string[] | undefined) ?? [];
    fm[prev] = oldArr;
    fm[newKind] = newArr.includes(target) ? newArr : [...newArr, target];
    try {
      await trackedSave(src);
      rebuildGraph();
      toast.ok(`→ ${newKind === 'leads_to' ? 'leads to' : 'branches to'}`);
    } catch (err) {
      toast.err(`Save failed: ${(err as Error).message}`);
    }
  }

  async function removeEdge() {
    const { source, target, kind } = edgePopover;
    closeEdgePopover();
    const src = scenes.get(source);
    if (!src) return;
    const fm = src.frontmatter as Record<string, unknown>;
    const arr = ((fm[kind] as string[] | undefined) ?? []).filter((x) => x !== target);
    fm[kind] = arr;
    try {
      await trackedSave(src);
      rebuildGraph();
      toast.ok('Link removed');
    } catch (err) {
      toast.err(`Save failed: ${(err as Error).message}`);
    }
  }

  // --- Click-to-open / sidebar pan -----------------------------------------

  async function onNodeClick({ node }: { node: Node }) {
    const fresh = await loadEntity(`scenes/${node.id}.md`);
    if (fresh) selectEntity(fresh);
  }

  async function openCard(id: string) {
    const fresh = await loadEntity(`scenes/${id}.md`);
    if (fresh) selectEntity(fresh);
    panToNode(id);
  }

  function panToNode(id: string) {
    if (!flowApi) return;
    const n = nodes.find((x) => x.id === id);
    if (!n) return;
    const w = (n.measured?.width ?? 240);
    const h = (n.measured?.height ?? 110);
    const cx = n.position.x + w / 2;
    const cy = n.position.y + h / 2;
    const z = flowApi.getZoom();
    flowApi.setCenter(cx, cy, { zoom: z, duration: 350 });
  }

  // --- Layout helpers -------------------------------------------------------

  // Reset every card to a tidy 4-column grid. Useful escape hatch if the
  // user's manual layout becomes a tangle.
  async function gridLayout() {
    if (scenes.size === 0) return;
    const ok = await confirmDialog({
      title: 'Reset to grid?',
      body: `Repositions all ${scenes.size} scene${scenes.size === 1 ? '' : 's'} into a 4-column grid. You'll lose your current layout.`,
      okLabel: 'Reset',
      danger: false
    });
    if (!ok) return;
    const ids = [...scenes.keys()];
    const cols = 4;
    const writes: Promise<void>[] = [];
    ids.forEach((id, i) => {
      const e = scenes.get(id);
      if (!e) return;
      const fm = e.frontmatter as Record<string, unknown>;
      fm.graph_pos = { x: (i % cols) * 280, y: Math.floor(i / cols) * 160 };
      writes.push(trackedSave(e).catch((err) => console.error(`grid save failed for ${id}`, err)));
    });
    await Promise.all(writes);
    rebuildGraph();
    await tick();
    flowApi?.fitView({ duration: 400, padding: 0.15 });
    toast.ok(`Reset ${scenes.size} scene${scenes.size === 1 ? '' : 's'} to grid`);
  }

  function fitView() {
    flowApi?.fitView({ duration: 400, padding: 0.15 });
  }

  // --- Out-of-band entity events -------------------------------------------

  // Refresh after SidePanel save / external delete so the graph stays current.
  async function onEntitySaved(ev: Event) {
    const path = (ev as CustomEvent<string>).detail;
    if (!path.startsWith('scenes/')) return;
    const fresh = await loadEntity(path);
    if (!fresh) {
      void loadScenes();
      return;
    }
    const id = (fresh.frontmatter.id as string | undefined) ?? path.replace(/^scenes\//, '').replace(/\.md$/, '');
    scenes.set(id, fresh);
    rebuildGraph();
  }

  async function onEntityDeleted(ev: Event) {
    const path = (ev as CustomEvent<string>).detail;
    if (!path.startsWith('scenes/')) return;
    const id = path.replace(/^scenes\//, '').replace(/\.md$/, '');
    if (!scenes.has(id)) return;
    // Cascade: prune the deleted id from every sibling's leads_to / branches_to.
    const writes: Promise<void>[] = [];
    for (const [_, e] of scenes) {
      if ((e.frontmatter.id as string) === id) continue;
      let dirty = false;
      const fm = e.frontmatter as Record<string, unknown>;
      for (const k of ['leads_to', 'branches_to'] as const) {
        const arr = (fm[k] as string[] | undefined) ?? [];
        if (arr.includes(id)) {
          fm[k] = arr.filter((x) => x !== id);
          dirty = true;
        }
      }
      if (dirty) {
        writes.push(trackedSave(e).catch((err) => console.error(`cascade prune failed for ${e.path}`, err)));
      }
    }
    await Promise.all(writes);
    scenes.delete(id);
    rebuildGraph();
  }

  // Full reload after Import (zip / demo).
  async function onMapRefresh() {
    invalidateConfigCaches();
    sceneTypes = await getSceneTypes();
    await loadScenes();
  }

  // Reload scene_types after Settings → Scene types saves so the dropdown,
  // filter chips, and node meta all refresh without a page reload.
  async function onConfigChanged() {
    sceneTypes = await getSceneTypes();
    rebuildGraph();
  }

  onMount(async () => {
    sceneTypes = await getSceneTypes();
    await loadScenes();
    window.addEventListener('entity:saved', onEntitySaved as EventListener);
    window.addEventListener('entity:deleted', onEntityDeleted as EventListener);
    window.addEventListener('map:refresh', onMapRefresh);
    window.addEventListener('config:changed', onConfigChanged);
    tickTimer = setInterval(() => { _tick++; }, 1000);
  });

  onDestroy(() => {
    window.removeEventListener('entity:saved', onEntitySaved as EventListener);
    window.removeEventListener('entity:deleted', onEntityDeleted as EventListener);
    window.removeEventListener('map:refresh', onMapRefresh);
    window.removeEventListener('config:changed', onConfigChanged);
    if (tickTimer) clearInterval(tickTimer);
    flushDragSave();
  });

  // Save badge — same fade-out approach as FeaturesTab. Tick a counter every
  // second so the "saved" label vanishes ~2s after the last write without
  // scheduling per-event timers.
  let _tick = $state(0);
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let saveStatus = $derived.by(() => {
    void _tick;
    if (lastSaveError) return { kind: 'error' as const, text: 'save failed' };
    if (inflightWrites > 0) return { kind: 'saving' as const, text: 'saving…' };
    if (lastSaveAt && Date.now() - lastSaveAt < 2200) return { kind: 'saved' as const, text: 'saved' };
    return null;
  });

  // Sidebar broken-ref summary — collapsed list of missing targets so the
  // user can clean them up without grep-ing the YAML.
  let brokenSummary = $derived.by(() => {
    if (brokenRefs.length === 0) return '';
    const sample = brokenRefs[0];
    const fromName = displayName(scenes.get(sample.from)?.frontmatter ?? { id: sample.from });
    return brokenRefs.length === 1
      ? `1 broken ref: ${fromName} → "${sample.to}"`
      : `${brokenRefs.length} broken refs (e.g. ${fromName} → "${sample.to}")`;
  });
</script>

<div class="layout" class:closed={!sidebarOpen}>
  <aside class="sidebar">
    <div class="sb-head">
      <input
        class="search"
        type="search"
        bind:value={search}
        placeholder="Search scenes…"
      />
      {#if creating}
        <input
          bind:this={newNameInput}
          bind:value={newName}
          onkeydown={onCreateKey}
          onblur={() => { if (!newName.trim()) cancelCreate(); }}
          placeholder="name…"
          class="new-input"
        />
        <button class="ok" onclick={commitCreate} title="Create">✓</button>
        <button onclick={cancelCreate} title="Cancel">×</button>
      {:else}
        <button class="new" onclick={startCreate} title="Create a new scene">+ New</button>
      {/if}
    </div>
    {#if creationError}
      <div class="err">{creationError}</div>
    {/if}

    <div class="filters">
      <span class="filter-label">Type</span>
      {#each sceneTypes as t (t.id)}
        <button
          class="chip"
          class:active={typeFilter.has(t.id)}
          onclick={() => toggleType(t.id)}
          title="Show only {t.label} scenes"
          style:--chip-color={t.color}
        >
          <span class="chip-emoji" aria-hidden="true">{t.emoji}</span>
          {t.label}
        </button>
      {/each}
    </div>
    <div class="filters">
      <span class="filter-label">Status</span>
      {#each (['stub', 'drafted', 'locked'] as const) as s}
        <button
          class="chip status-chip"
          data-s={s}
          class:active={statusFilter.has(s)}
          onclick={() => toggleStatus(s)}
        >{s}</button>
      {/each}
      {#if filtersActive}
        <button class="clear-filters" onclick={clearFilters}>clear</button>
      {/if}
    </div>

    {#if brokenSummary}
      <div class="broken-banner" title={brokenRefs.map((b) => `${b.from} -[${b.kind}]-> ${b.to}`).join('\n')}>
        ⚠ {brokenSummary}
      </div>
    {/if}

    <div class="card-list">
      {#each filtered as e (e.path)}
        {@const fm = e.frontmatter}
        {@const status = (fm.status as string) ?? 'stub'}
        {@const sceneType = (fm.scene_type as string) ?? 'discovery'}
        {@const summary = (fm.summary as string) ?? ''}
        {@const tmeta = sceneTypeMeta(sceneTypeMap, sceneType)}
        <button class="card" onclick={() => openCard((fm.id as string))} style:--type-color={tmeta.color}>
          <div class="card-head">
            <span class="card-name">{displayName(fm)}</span>
            <span class="card-status" data-s={status}>{status}</span>
          </div>
          <div class="card-meta">
            <span class="card-type" style:color={tmeta.color}>
              <span aria-hidden="true">{tmeta.emoji}</span> {tmeta.label}
            </span>
            {#if summary}
              <span class="card-summary">{summary}</span>
            {/if}
          </div>
        </button>
      {:else}
        {#if scenesList.length === 0}
          <div class="empty">
            <p>No scenes yet.</p>
            <button class="add-first" onclick={addFirstScene}>+ Add your first scene</button>
            <p class="empty-hint">Scenes are play beats — a tavern meeting, a dungeon room, a boss fight. Connect them with arrows to lay out your campaign's flow.</p>
          </div>
        {:else}
          <div class="empty">
            <p>No scenes match your filters.</p>
            <button onclick={clearFilters}>Clear filters</button>
          </div>
        {/if}
      {/each}
    </div>
    <div class="sb-foot">
      <div>{filtered.length} / {scenesList.length} shown · click a card to pan to it</div>
      <div class="hint">Drag a card's edge → another card to link. Click an arrow to switch between → leads-to and ?→ branches-to, or remove it.</div>
    </div>
  </aside>

  <button class="toggle" onclick={() => (sidebarOpen = !sidebarOpen)} title="Toggle list">
    {sidebarOpen ? '◀' : '▶'}
  </button>

  <div class="flow">
    <div class="flow-toolbar">
      <button onclick={addFirstScene} title="Create a new scene with a name prompt">+ Add scene</button>
      <button onclick={gridLayout} title="Reset every card to a 4-column grid">▦ Grid</button>
      <button onclick={fitView} title="Fit every card into view">⛶ Fit</button>
      {#if saveStatus}
        <span class="save-status" data-k={saveStatus.kind}>{saveStatus.text}</span>
      {/if}
    </div>

    <SvelteFlow
      bind:nodes
      {edges}
      {nodeTypes}
      fitView
      minZoom={0.1}
      maxZoom={3}
      onnodeclick={onNodeClick}
      onnodedrag={onNodeDrag}
      onnodedragstop={onNodeDragStop}
      onconnect={onConnect}
      onedgeclick={onEdgeClick}
      connectionMode={ConnectionMode.Loose}
      defaultEdgeOptions={{ animated: false }}
    >
      <FlowApiBridge bind:api={flowApi} />
      <Background />
      <Controls />
      <MiniMap pannable zoomable />
    </SvelteFlow>

    {#if scenesList.length === 0}
      <!-- Centred empty-state overlay so the canvas isn't a confusing blank
           grid on first visit. The sidebar's empty-state covers the same
           need but only when the sidebar is open. -->
      <div class="canvas-empty">
        <div class="canvas-empty-card">
          <h2>No scenes yet</h2>
          <p>Lay out your campaign's flow as scene cards on this board. Drag arrows between cards to show the path the party takes.</p>
          <button class="add-first" onclick={addFirstScene}>+ Add your first scene</button>
        </div>
      </div>
    {/if}
  </div>
</div>

{#if edgePopover.open}
  <!-- Click-outside dismiss handled by an invisible scrim layered over the
       whole viewport. Keeps the popover code simple — no global listener. -->
  <div
    class="edge-scrim"
    onclick={closeEdgePopover}
    onkeydown={(e) => { if (e.key === 'Escape') closeEdgePopover(); }}
    role="button"
    tabindex="-1"
    aria-label="Close edge menu"
  ></div>
  <div class="edge-popover" style:left="{edgePopover.x}px" style:top="{edgePopover.y}px">
    <div class="ep-head">Edge: {edgePopover.source} → {edgePopover.target}</div>
    <button
      class="ep-item"
      class:active={edgePopover.kind === 'leads_to'}
      onclick={() => setEdgeKind('leads_to')}
      title="Solid arrow — main forward path"
    >→ leads to</button>
    <button
      class="ep-item branch"
      class:active={edgePopover.kind === 'branches_to'}
      onclick={() => setEdgeKind('branches_to')}
      title="Dashed arrow — conditional / optional branch"
    >?→ branches to</button>
    <button class="ep-item danger" onclick={removeEdge} title="Delete this link">✕ remove</button>
  </div>
{/if}

<style>
  .layout {
    display: grid;
    grid-template-columns: 280px 24px 1fr;
    height: 100%;
  }
  .layout.closed {
    grid-template-columns: 0 24px 1fr;
  }
  .sidebar {
    background: var(--bg-2);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    grid-column: 1;
  }
  .toggle { grid-column: 2; }
  .flow { grid-column: 3; }
  .layout.closed .sidebar { display: none; }
  .sb-head {
    display: flex;
    gap: 0.4rem;
    padding: 0.5rem;
    border-bottom: 1px solid var(--border);
  }
  .search { flex: 1; min-width: 0; }
  .new { white-space: nowrap; }
  .new-input { flex: 1; min-width: 0; }
  .ok { background: var(--accent-dim); color: #fff; border-color: var(--accent); }
  .err {
    margin: 0 0.5rem 0.4rem;
    padding: 0.3rem 0.5rem;
    background: rgba(176, 48, 48, 0.15);
    border: 1px solid rgba(176, 48, 48, 0.4);
    color: #ff8080;
    border-radius: 3px;
    font-size: 0.78rem;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
    padding: 0.35rem 0.5rem;
    border-bottom: 1px solid var(--border);
    align-items: center;
  }
  .filter-label {
    font-size: 0.65rem;
    text-transform: uppercase;
    color: var(--fg-dim);
    letter-spacing: 0.06em;
    margin-right: 0.2rem;
  }
  .chip {
    background: var(--bg-3);
    border: 1px solid var(--border);
    color: var(--fg-dim);
    padding: 0.15rem 0.5rem;
    border-radius: 99px;
    font-size: 0.7rem;
    cursor: pointer;
  }
  .chip:hover { color: var(--fg); }
  .chip.active {
    background: var(--bg);
    color: var(--fg);
    border-color: var(--accent-dim);
  }
  .status-chip[data-s="locked"].active { border-color: #d4af37; color: #d4af37; }
  .status-chip[data-s="drafted"].active { border-color: #5b8def; color: #8fb5ff; }
  .clear-filters {
    margin-left: auto;
    font-size: 0.7rem;
    background: transparent;
    color: var(--fg-dim);
    border: 1px solid transparent;
    text-decoration: underline;
  }
  .clear-filters:hover { color: var(--fg); }
  .broken-banner {
    margin: 0.4rem 0.5rem;
    padding: 0.35rem 0.5rem;
    background: rgba(255, 200, 130, 0.12);
    border: 1px solid rgba(255, 200, 130, 0.35);
    color: #ffd28a;
    border-radius: 3px;
    font-size: 0.72rem;
    cursor: help;
  }
  .card-list {
    flex: 1;
    overflow-y: auto;
    padding: 0.4rem;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .card {
    text-align: left;
    background: var(--bg-3);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 0.5rem 0.6rem;
    color: var(--fg);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .card:hover { background: var(--bg); }
  .card-head {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .card-name {
    font-weight: 600;
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .card-status {
    font-size: 0.62rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    padding: 0.1rem 0.35rem;
    border-radius: 3px;
    background: var(--bg);
    color: var(--fg-dim);
  }
  .card-status[data-s="locked"] { background: rgba(212,175,55,0.2); color: #d4af37; }
  .card-status[data-s="drafted"] { background: rgba(91,141,239,0.2); color: #8fb5ff; }
  .card-meta {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.7rem;
    color: var(--fg-dim);
  }
  .card {
    border-left: 3px solid var(--type-color, var(--accent));
  }
  .card-type {
    font-size: 0.65rem;
    letter-spacing: 0.04em;
    padding: 0.05rem 0.35rem;
    border-radius: 3px;
    background: var(--bg);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .chip-emoji {
    font-size: 0.8rem;
    line-height: 1;
    margin-right: 0.15rem;
  }
  .chip.active {
    border-color: var(--chip-color, var(--accent-dim));
    color: var(--chip-color, var(--fg));
  }
  .card-summary {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .empty {
    padding: 1.2rem 0.8rem;
    color: var(--fg-dim);
    font-size: 0.85rem;
    text-align: center;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    align-items: center;
  }
  .empty p { margin: 0; line-height: 1.45; }
  .empty-hint { font-size: 0.78rem; }
  .add-first {
    background: var(--accent-dim);
    color: #fff;
    border-color: var(--accent);
    padding: 0.4rem 0.8rem;
    font-size: 0.85rem;
  }
  .sb-foot {
    padding: 0.4rem 0.6rem;
    font-size: 0.7rem;
    color: var(--fg-dim);
    border-top: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .sb-foot .hint { font-style: italic; line-height: 1.35; }
  .toggle {
    border-radius: 0;
    border-top: none;
    border-bottom: none;
    border-left: none;
    width: 24px;
    background: var(--bg-2);
    font-size: 0.7rem;
  }
  .flow { width: 100%; height: 100%; position: relative; }
  .flow-toolbar {
    position: absolute;
    top: 12px;
    right: 12px;
    z-index: 700;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
    background: var(--bg-2);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 0.35rem 0.5rem;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.5);
    font-size: 0.78rem;
  }
  .flow-toolbar button { padding: 0.25rem 0.6rem; }
  .save-status {
    font-size: 0.7rem;
    padding: 0.15rem 0.5rem;
    border-radius: 3px;
    font-family: ui-monospace, monospace;
  }
  .save-status[data-k="saving"] { background: rgba(91,141,239,0.2); color: #8fb5ff; }
  .save-status[data-k="saved"]  { background: rgba(58,176,90,0.2); color: #79d090; }
  .save-status[data-k="error"]  { background: rgba(176,48,48,0.2); color: #ff8080; }

  .canvas-empty {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    /* Card has pointer-events: auto so clicks land. */
  }
  .canvas-empty-card {
    pointer-events: auto;
    background: var(--bg-2);
    border: 1px solid var(--accent-dim);
    border-radius: 6px;
    padding: 1.5rem 2rem;
    text-align: center;
    max-width: 420px;
    box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
  }
  .canvas-empty-card h2 {
    margin: 0 0 0.6rem;
    font-size: 1.1rem;
    color: var(--accent);
  }
  .canvas-empty-card p {
    margin: 0 0 1rem;
    color: var(--fg-dim);
    line-height: 1.5;
    font-size: 0.88rem;
  }

  .edge-scrim {
    position: fixed;
    inset: 0;
    z-index: 900;
    background: transparent;
    border: 0;
    cursor: default;
  }
  .edge-popover {
    position: fixed;
    z-index: 901;
    background: var(--bg-2);
    border: 1px solid var(--accent-dim);
    border-radius: 4px;
    padding: 0.4rem;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.6);
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    min-width: 200px;
    transform: translate(-50%, 8px);
  }
  .ep-head {
    font-size: 0.65rem;
    color: var(--fg-dim);
    padding: 0.2rem 0.4rem 0.4rem;
    border-bottom: 1px solid var(--border);
    margin-bottom: 0.2rem;
    font-family: ui-monospace, monospace;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ep-item {
    text-align: left;
    background: transparent;
    color: var(--fg);
    border: 1px solid transparent;
    padding: 0.35rem 0.6rem;
    border-radius: 3px;
    cursor: pointer;
    font-size: 0.82rem;
  }
  .ep-item:hover { background: var(--bg-3); }
  .ep-item.active {
    background: var(--bg);
    border-color: var(--accent-dim);
    color: var(--accent);
  }
  .ep-item.branch.active { color: #e09556; border-color: #e09556; }
  .ep-item.danger { color: #ff8080; }
  .ep-item.danger:hover { background: rgba(176, 48, 48, 0.15); }
</style>
