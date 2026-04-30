<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { tick } from 'svelte';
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
  import FeatureNode from './FeatureNode.svelte';
  import FlowApiBridge from './FlowApiBridge.svelte';
  import EdgePopover from './EdgePopover.svelte';
  import { listEntities, loadEntity, saveEntity, makeSlug, today, displayName, type Entity } from '../lib/entity';
  import { selectEntity, selected } from '../lib/store.svelte';
  import { toast } from '../lib/toast.svelte';
  import { confirmDialog } from '../lib/confirm.svelte';
  import { promptDialog } from '../lib/prompt.svelte';
  import { templateFor } from '../lib/templates';
  import {
    EDGE_KINDS,
    EDGE_STYLE,
    getBucket,
    setRefKind,
    removeRef,
    findKindFor,
    type EdgeKind
  } from '../lib/edges';
  import { layoutLayered, layoutForceDirected, findOrphans, findCycleNodes } from '../lib/graphLayout';
  import { graphFlags } from '../lib/featuresGraphState.svelte';

  let nodes: Node[] = $state([]);
  // Canonical edge set, sourced from the typed-link buckets in frontmatter.
  // Each carries `data.kind` so styling/labelling derives without re-querying.
  let rawEdges: Edge[] = $state([]);
  let entities: Entity[] = $state([]);
  let entityByPath = new Map<string, Entity>();
  let search = $state('');
  let panelOpen = $state(true);
  let creating = $state(false);
  let newName = $state('');
  let newNameInput: HTMLInputElement | undefined = $state();
  let creationError = $state('');
  // selectMode: when ON, primary drag draws a selection rectangle (lasso) and
  // right-mouse pans. When OFF, primary drag pans (default) and Shift+drag
  // still box-selects. Toggling lets the user mass-move nodes after multi-select.
  let selectMode = $state(false);

  // Filter chips. statusFilter is a Set of allowed statuses; tagFilter is a
  // single tag (most planner tag systems are flat enough). Empty filter = all.
  let statusFilter: Set<'stub' | 'drafted' | 'locked'> = $state(new Set());
  let tagFilter = $state('');
  let showOrphansOnly = $state(false);

  // Selection state from xyflow — used to drive the bulk-ops toolbar.
  let selectedNodeIds: string[] = $state([]);

  // In-flight save counter — drives the "saving…/saved/error" badge.
  let inflightWrites = $state(0);
  let lastSaveError = $state('');
  let lastSaveAt = $state(0);

  // Edge popover — opens on edge click, lets user retype or remove.
  let edgePopover = $state<{
    open: boolean;
    edgeId: string;
    source: string;
    target: string;
    kind: EdgeKind;
    x: number;
    y: number;
  }>({ open: false, edgeId: '', source: '', target: '', kind: 'related', x: 0, y: 0 });

  // Imperative SvelteFlow handle (fitView / setCenter) bridged out of the
  // provider context by FlowApiBridge.
  type FlowApi = ReturnType<typeof useSvelteFlow>;
  let flowApi: FlowApi | null = $state(null);

  const nodeTypes: NodeTypes = { feature: FeatureNode as never };

  // Wrap saveEntity so all writes flow through the in-flight counter.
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

  async function refresh() {
    const files = await listEntities('features');
    const loaded: Entity[] = [];
    for (const rel of files) {
      if (!rel.endsWith('.md')) continue;
      const path = `features/${rel}`;
      const e = await loadEntity(path);
      if (e) loaded.push(e);
    }
    entityByPath = new Map(loaded.map((e) => [e.path, e]));
    entities = loaded;
    rebuildGraph(loaded);
  }

  function rebuildGraph(loaded: Entity[]) {
    const cols = Math.max(1, Math.ceil(Math.sqrt(loaded.length || 1)));
    const newNodes: Node[] = loaded.map((e, i) => {
      const fm = e.frontmatter as Record<string, unknown>;
      const cached = fm.graph_pos as { x: number; y: number } | undefined;
      const size = fm.size as { width: number; height: number } | undefined;
      return {
        id: e.path,
        type: 'feature',
        data: {
          label: displayName(e.frontmatter),
          status: (e.frontmatter.status as 'stub' | 'drafted' | 'locked') ?? 'stub',
          color: e.frontmatter.color as string | undefined,
          size
        },
        position: cached ?? { x: (i % cols) * 240, y: Math.floor(i / cols) * 140 },
        ...(size ? { width: size.width, height: size.height, style: `width: ${size.width}px; height: ${size.height}px;` } : {})
      } as Node;
    });
    // Merge edges from every typed bucket. The first bucket wins if the same
    // ref accidentally appears in multiple — single edge per (source,target).
    const newEdges: Edge[] = [];
    const seen = new Set<string>();
    for (const e of loaded) {
      for (const kind of EDGE_KINDS) {
        const refs = getBucket(e.frontmatter, kind);
        for (const r of refs) {
          const target = resolveRef(r);
          if (!target || !entityByPath.has(target)) continue;
          const key = `${e.path}->${target}`;
          if (seen.has(key)) continue;
          seen.add(key);
          newEdges.push({
            id: key,
            source: e.path,
            target,
            data: { kind }
          });
        }
      }
    }
    nodes = newNodes;
    rawEdges = newEdges;
  }

  // Pick the source/target handle (one of: top, right, bottom, left) based on
  // the relative centres of the two nodes. Picks whichever axis has the larger
  // delta so the line exits and enters on the sides closest to its direction.
  function pickHandles(src: Node, tgt: Node): { sourceHandle: string; targetHandle: string } {
    const sw = (src.measured?.width ?? (src.width as number | undefined) ?? 180);
    const sh = (src.measured?.height ?? (src.height as number | undefined) ?? 80);
    const tw = (tgt.measured?.width ?? (tgt.width as number | undefined) ?? 180);
    const th = (tgt.measured?.height ?? (tgt.height as number | undefined) ?? 80);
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

  // Filter pass — figures out which node ids match the active filters. When no
  // filters are set, returns null (signalling "no dimming").
  let filteredIds: Set<string> | null = $derived.by(() => {
    const noStatus = statusFilter.size === 0;
    const noTag = !tagFilter.trim();
    if (noStatus && noTag && !showOrphansOnly) return null;
    const tagQ = tagFilter.trim().toLowerCase();
    const out = new Set<string>();
    for (const e of entities) {
      const status = (e.frontmatter.status as 'stub' | 'drafted' | 'locked') ?? 'stub';
      if (!noStatus && !statusFilter.has(status)) continue;
      if (!noTag) {
        const tags = ((e.frontmatter.tags as string[]) ?? []).map((t) => t.toLowerCase());
        if (!tags.some((t) => t.includes(tagQ))) continue;
      }
      out.add(e.path);
    }
    return out;
  });

  // Orphans + cycle-nodes computed off the live edge set.
  let orphanIds = $derived.by(() => findOrphans(nodes, rawEdges));
  let cycleIds = $derived.by(() => {
    const dependsEdges = rawEdges.filter((e) => (e.data as { kind?: string } | undefined)?.kind === 'depends_on');
    return findCycleNodes(nodes, dependsEdges);
  });

  // Push orphan/cycle/dimmed flags into the shared store. FeatureNode reads
  // this on render via $derived. Done in an effect so the bound `nodes` array
  // stays clean (xyflow rewrites positions during drag — we don't want to
  // smuggle metadata through the same channel).
  $effect(() => {
    graphFlags.orphans = orphanIds;
    graphFlags.cycles = cycleIds;
    const fi = filteredIds;
    const dimmed = new Set<string>();
    for (const n of nodes) {
      if ((fi && !fi.has(n.id)) || (showOrphansOnly && !orphanIds.has(n.id))) {
        dimmed.add(n.id);
      }
    }
    graphFlags.dimmed = dimmed;
  });

  // Edges shown to SvelteFlow: rawEdges + handle annotations + per-kind style
  // + label. Recomputed every time `nodes` or `rawEdges` changes.
  let edges: Edge[] = $derived.by(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    return rawEdges.map((e) => {
      const s = byId.get(e.source);
      const t = byId.get(e.target);
      const kind = ((e.data as { kind?: EdgeKind } | undefined)?.kind ?? 'related') as EdgeKind;
      const style = EDGE_STYLE[kind];
      const dimmed =
        filteredIds && (!filteredIds.has(e.source) || !filteredIds.has(e.target));
      const opacity = dimmed ? 0.15 : 1;
      const stroke = `stroke: ${style.color}; stroke-width: 2; ${style.dasharray ? `stroke-dasharray: ${style.dasharray};` : ''} opacity: ${opacity};`;
      const handles = s && t ? pickHandles(s, t) : { sourceHandle: undefined, targetHandle: undefined };
      return {
        ...e,
        ...handles,
        label: kind === 'related' ? '' : style.short,
        labelStyle: `fill: ${style.color}; font-weight: 600; font-size: 11px; opacity: ${opacity};`,
        labelBgStyle: `fill: var(--bg-2, #1a1a1a); fill-opacity: 0.85;`,
        labelBgPadding: [4, 2] as [number, number],
        labelBgBorderRadius: 3,
        style: stroke,
        markerEnd: { type: 'arrowclosed', color: style.color, width: 18, height: 18 } as never
      };
    });
  });

  function resolveRef(ref: string): string | null {
    if (ref.includes(':')) {
      const [, slug] = ref.split(':');
      return `features/${slug}.md`;
    }
    return ref.endsWith('.md') ? ref : `features/${ref}.md`;
  }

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

  function chooseSpawnPosition(): { x: number; y: number } {
    if (nodes.length === 0) return { x: 0, y: 0 };
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      const r = n.position.x + ((n.width as number | undefined) ?? 180);
      const b = n.position.y + ((n.height as number | undefined) ?? 80);
      if (r > maxX) maxX = r;
      if (b > maxY) maxY = b;
    }
    return { x: maxX + 40, y: maxY - 80 };
  }

  async function commitCreate() {
    const name = newName.trim();
    if (!name) return;
    const slug = makeSlug(name);
    const path = `features/${slug}.md`;
    if (entityByPath.has(path)) {
      creationError = `"${slug}" already exists.`;
      return;
    }
    const pos = chooseSpawnPosition();
    const tpl = templateFor('feature');
    const e: Entity = {
      path,
      frontmatter: {
        id: slug,
        name,
        type: 'feature',
        status: 'stub',
        created: today(),
        updated: today(),
        tags: [],
        related: [],
        graph_pos: pos,
        ...(tpl.frontmatter ?? {})
      },
      body: tpl.body(name)
    };
    try {
      await trackedSave(e);
      toast.ok(`Created ${path}`);
    } catch (err) {
      creationError = `Save failed: ${(err as Error).message}`;
      toast.err(creationError);
      return;
    }
    creating = false;
    newName = '';
    await refresh();
    const fresh = entityByPath.get(path);
    if (fresh) selectEntity(fresh);
  }

  function onCreateKey(ev: KeyboardEvent) {
    if (ev.key === 'Enter') { ev.preventDefault(); void commitCreate(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); cancelCreate(); }
  }

  async function onNodeClick({ node }: { node: Node }) {
    const fresh = await loadEntity(node.id);
    if (fresh) selectEntity(fresh);
  }

  async function persistMovedNodes(moved: Node[]): Promise<number> {
    const writes: Promise<void>[] = [];
    for (const node of moved) {
      const e = entityByPath.get(node.id);
      if (!e) continue;
      const fm = e.frontmatter as Record<string, unknown>;
      const prev = fm.graph_pos as { x: number; y: number } | undefined;
      const next = { x: Math.round(node.position.x), y: Math.round(node.position.y) };
      if (prev && prev.x === next.x && prev.y === next.y) continue;
      fm.graph_pos = next;
      writes.push(
        trackedSave(e).catch((err) => {
          console.error(`drag save failed for ${node.id}`, err);
        })
      );
    }
    await Promise.all(writes);
    return writes.length;
  }

  let dragSaveTimer: ReturnType<typeof setTimeout> | null = null;

  function flushDragSave() {
    if (dragSaveTimer) {
      clearTimeout(dragSaveTimer);
      dragSaveTimer = null;
    }
  }

  function onNodeDrag({
    targetNode,
    nodes: dragged
  }: {
    targetNode: Node | null;
    nodes: Node[];
  }) {
    const moved = dragged && dragged.length > 0 ? dragged : (targetNode ? [targetNode] : []);
    if (moved.length === 0) return;
    flushDragSave();
    dragSaveTimer = setTimeout(() => {
      dragSaveTimer = null;
      void persistMovedNodes(moved);
    }, 300);
  }

  async function onNodeDragStop({
    targetNode,
    nodes: dragged
  }: {
    targetNode: Node | null;
    nodes: Node[];
  }) {
    flushDragSave();
    const moved = dragged && dragged.length > 0 ? dragged : (targetNode ? [targetNode] : []);
    if (moved.length === 0) return;
    const count = await persistMovedNodes(moved);
    if (moved.length > 1 && count > 0) {
      toast.ok(`Moved ${count} node${count === 1 ? '' : 's'}`);
    }
  }

  function pathToRef(path: string): string | null {
    const m = path.match(/^features\/(.+?)\.md$/);
    return m ? `feature:${m[1]}` : null;
  }

  // New connections start as `related` (the existing default). User can
  // promote to a typed kind via the edge popover.
  async function onConnect(c: { source: string; target: string }) {
    if (c.source === c.target) return;
    const src = entityByPath.get(c.source);
    const ref = pathToRef(c.target);
    if (!src || !ref) return;
    // Already linked anywhere? Don't double-add.
    if (findKindFor(src.frontmatter, ref)) return;
    setRefKind(src.frontmatter, ref, 'related');
    await trackedSave(src);
    const edgeId = `${c.source}->${c.target}`;
    if (!rawEdges.find((e) => e.id === edgeId)) {
      rawEdges = [...rawEdges, { id: edgeId, source: c.source, target: c.target, data: { kind: 'related' } }];
    }
  }

  // Click on an edge → open the kind picker at the click position. The user
  // can pick a different kind (rewrites the source's frontmatter buckets) or
  // remove the link entirely. Replaces the old confirm-and-delete flow.
  function onEdgeClick({ edge, event }: { edge: Edge; event: MouseEvent | TouchEvent }) {
    const ev = event as MouseEvent;
    const kind = ((edge.data as { kind?: EdgeKind } | undefined)?.kind ?? 'related') as EdgeKind;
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

  async function pickEdgeKind(newKind: EdgeKind) {
    const { source, target, kind: prev } = edgePopover;
    closeEdgePopover();
    if (newKind === prev) return;
    const src = entityByPath.get(source);
    const ref = pathToRef(target);
    if (!src || !ref) return;
    setRefKind(src.frontmatter, ref, newKind);
    try {
      await trackedSave(src);
      // Mutate the edge in place — derived `edges` repaints style/label.
      rawEdges = rawEdges.map((e) =>
        e.source === source && e.target === target
          ? { ...e, data: { ...(e.data ?? {}), kind: newKind } }
          : e
      );
      toast.ok(`Set link → ${EDGE_STYLE[newKind].label}`);
    } catch (err) {
      toast.err(`Save failed: ${(err as Error).message}`);
    }
  }

  async function removeEdgeFromPopover() {
    const { source, target } = edgePopover;
    closeEdgePopover();
    const src = entityByPath.get(source);
    const ref = pathToRef(target);
    if (!src || !ref) return;
    if (!removeRef(src.frontmatter, ref)) return;
    try {
      await trackedSave(src);
      rawEdges = rawEdges.filter((e) => !(e.source === source && e.target === target));
      toast.ok('Link removed');
    } catch (err) {
      toast.err(`Save failed: ${(err as Error).message}`);
    }
  }

  function onRefresh() { void refresh(); }

  async function onEntitySaved(ev: Event) {
    const path = (ev as CustomEvent<string>).detail;
    if (!path.startsWith('features/')) return;
    const fresh = await loadEntity(path);
    if (!fresh) {
      void refresh();
      return;
    }
    const idx = nodes.findIndex((n) => n.id === path);
    if (idx === -1) {
      void refresh();
      return;
    }
    const fm = fresh.frontmatter as Record<string, unknown>;
    const size = fm.size as { width: number; height: number } | undefined;
    nodes[idx] = {
      ...nodes[idx],
      data: {
        label: displayName(fresh.frontmatter),
        status: (fresh.frontmatter.status as 'stub' | 'drafted' | 'locked') ?? 'stub',
        color: fresh.frontmatter.color as string | undefined,
        size
      },
      ...(size ? { width: size.width, height: size.height, style: `width: ${size.width}px; height: ${size.height}px;` } : {})
    };
    nodes = [...nodes];
    entityByPath.set(path, fresh);
    const i = entities.findIndex((e) => e.path === path);
    if (i >= 0) entities[i] = fresh;
    entities = [...entities];
    // The new entity may have new/changed buckets — refresh edges from this node.
    rebuildEdgesFor(fresh);
  }

  // Recompute the outbound edges for one entity without rebuilding the whole
  // graph. Used after a per-entity save so the visible edges reflect any
  // bucket changes immediately.
  function rebuildEdgesFor(e: Entity) {
    const otherEdges = rawEdges.filter((edge) => edge.source !== e.path);
    const newOwn: Edge[] = [];
    const seen = new Set<string>();
    for (const kind of EDGE_KINDS) {
      const refs = getBucket(e.frontmatter, kind);
      for (const r of refs) {
        const target = resolveRef(r);
        if (!target || !entityByPath.has(target)) continue;
        const key = `${e.path}->${target}`;
        if (seen.has(key)) continue;
        seen.add(key);
        newOwn.push({ id: key, source: e.path, target, data: { kind } });
      }
    }
    rawEdges = [...otherEdges, ...newOwn];
  }

  let filtered = $derived.by(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entities;
    return entities.filter((e) => {
      const id = ((e.frontmatter.id as string) ?? '').toLowerCase();
      const name = displayName(e.frontmatter).toLowerCase();
      const tags = ((e.frontmatter.tags as string[]) ?? []).join(' ').toLowerCase();
      const body = e.body.toLowerCase();
      return id.includes(q) || name.includes(q) || tags.includes(q) || body.includes(q);
    });
  });

  async function openCard(path: string) {
    const fresh = await loadEntity(path);
    if (fresh) selectEntity(fresh);
    panToNode(path);
  }

  // Centre the viewport on a node without changing zoom. Falls back gracefully
  // if the api hasn't bound yet (initial render race).
  function panToNode(path: string) {
    if (!flowApi) return;
    const n = nodes.find((x) => x.id === path);
    if (!n) return;
    const w = (n.measured?.width ?? (n.width as number | undefined) ?? 200);
    const h = (n.measured?.height ?? (n.height as number | undefined) ?? 90);
    const cx = n.position.x + w / 2;
    const cy = n.position.y + h / 2;
    const z = flowApi.getZoom();
    flowApi.setCenter(cx, cy, { zoom: z, duration: 350 });
  }

  // --- Filter chip toggles ---
  function toggleStatus(s: 'stub' | 'drafted' | 'locked') {
    if (statusFilter.has(s)) statusFilter.delete(s);
    else statusFilter.add(s);
    statusFilter = new Set(statusFilter);
  }
  function clearFilters() {
    statusFilter = new Set();
    tagFilter = '';
    showOrphansOnly = false;
  }
  let filtersActive = $derived(statusFilter.size > 0 || tagFilter.trim().length > 0 || showOrphansOnly);

  // --- All known tags, deduped, for the tag filter datalist ---
  let allTags = $derived.by(() => {
    const s = new Set<string>();
    for (const e of entities) {
      for (const t of (e.frontmatter.tags as string[]) ?? []) {
        s.add(t);
      }
    }
    return [...s].sort();
  });

  // --- Sidebar view mode (flat list vs link-graph tree) ---
  // Tree view: parent = consumer, children = the features it links to. So a
  // node's children are everything its outgoing edges point at — "what goes
  // into this system." Roots are nodes nothing else links to (apex
  // consumers). Pure-cycle subgraphs are caught by the visited-set guard
  // and any unreachable nodes show in an "Other" bucket at the bottom so
  // nothing gets hidden.
  //
  // Tree edges include ALL outgoing edge kinds (depends_on / blocks /
  // extends / conflicts_with / related). The user mostly has `related`
  // links right now; restricting to depends_on would yield an empty tree.
  let viewMode: 'list' | 'tree' = $state('list');
  let expandedNodes: Set<string> = $state(new Set());

  function toggleTreeNode(id: string) {
    if (expandedNodes.has(id)) expandedNodes.delete(id);
    else expandedNodes.add(id);
    expandedNodes = new Set(expandedNodes);
  }

  // Pre-flattened DFS rows. Each row carries its depth and whether it has
  // children, so the template just iterates and indents — no recursive
  // svelte:self component needed.
  type TreeRow = {
    entity: Entity;
    depth: number;
    hasChildren: boolean;
    expanded: boolean;
    pathKey: string;       // unique even when an entity appears under multiple parents
    isCycleRevisit: boolean;
  };

  // Adjacency derived once per edge update: source → list of target paths.
  let outgoingAdj = $derived.by(() => {
    const m = new Map<string, string[]>();
    for (const e of rawEdges) {
      if (!m.has(e.source)) m.set(e.source, []);
      m.get(e.source)!.push(e.target);
    }
    return m;
  });

  // Roots = nodes with NO incoming edges. If the graph is one giant cycle
  // (rare), fall back to the node with the most outgoing edges as a root
  // so the tree isn't empty.
  let treeRoots = $derived.by(() => {
    const incoming = new Set<string>();
    for (const e of rawEdges) incoming.add(e.target);
    const roots: string[] = [];
    for (const e of filtered) {
      if (!incoming.has(e.path)) roots.push(e.path);
    }
    if (roots.length === 0 && filtered.length > 0) {
      let best = filtered[0].path;
      let bestOut = -1;
      for (const e of filtered) {
        const c = (outgoingAdj.get(e.path) ?? []).length;
        if (c > bestOut) { bestOut = c; best = e.path; }
      }
      return [best];
    }
    return roots.sort((a, b) => {
      const ea = entityByPath.get(a);
      const eb = entityByPath.get(b);
      const an = ea ? displayName(ea.frontmatter).toLowerCase() : a;
      const bn = eb ? displayName(eb.frontmatter).toLowerCase() : b;
      return an.localeCompare(bn);
    });
  });

  let treeRows = $derived.by<TreeRow[]>(() => {
    const rows: TreeRow[] = [];
    const filteredPaths = new Set(filtered.map((e) => e.path));
    // Visited globally — each entity appears once in the tree even if
    // multiple parents link to it. Re-visits get marked so the user sees
    // the relationship without descending into infinite loops.
    const visited = new Set<string>();

    function walk(path: string, depth: number, parentChain: Set<string>) {
      const ent = entityByPath.get(path);
      if (!ent) return;
      // If this path is already on the parent chain, it's a cycle — render
      // the marker and stop. (Different from "visited globally" — that's
      // for de-duplicating nodes shared by multiple parents.)
      const isCycleRevisit = parentChain.has(path);
      const isShared = visited.has(path) && !isCycleRevisit;
      const childrenIds = (outgoingAdj.get(path) ?? []).filter((id) => filteredPaths.has(id));
      const hasChildren = childrenIds.length > 0 && !isCycleRevisit && !isShared;
      const pathKey = depth === 0 ? path : `${[...parentChain].join('>')}>${path}`;
      const expanded = expandedNodes.has(pathKey);
      rows.push({
        entity: ent,
        depth,
        hasChildren,
        expanded,
        pathKey,
        isCycleRevisit: isCycleRevisit || isShared
      });
      visited.add(path);
      if (hasChildren && expanded) {
        const nextChain = new Set(parentChain);
        nextChain.add(path);
        // Sort children by display name for stability.
        const sorted = childrenIds.slice().sort((a, b) => {
          const ea = entityByPath.get(a);
          const eb = entityByPath.get(b);
          const an = ea ? displayName(ea.frontmatter).toLowerCase() : a;
          const bn = eb ? displayName(eb.frontmatter).toLowerCase() : b;
          return an.localeCompare(bn);
        });
        for (const c of sorted) walk(c, depth + 1, nextChain);
      }
    }

    for (const root of treeRoots) walk(root, 0, new Set());

    // Anything in `filtered` that wasn't reached (pure orphans, or nodes
    // only reachable through filtered-out predecessors) gets its own
    // bucket so nothing disappears silently.
    for (const e of filtered) {
      if (!visited.has(e.path)) {
        rows.push({
          entity: e,
          depth: 0,
          hasChildren: (outgoingAdj.get(e.path) ?? []).filter((id) => filteredPaths.has(id)).length > 0,
          expanded: expandedNodes.has(e.path),
          pathKey: `__orphan>${e.path}`,
          isCycleRevisit: false
        });
        visited.add(e.path);
      }
    }
    return rows;
  });

  function expandAllTreeRows() {
    // Walk every reachable rooted subtree and add every visited pathKey.
    const next = new Set<string>();
    const filteredPaths = new Set(filtered.map((e) => e.path));
    function visit(path: string, parentChain: Set<string>) {
      if (parentChain.has(path)) return;
      const pathKey = parentChain.size === 0 ? path : `${[...parentChain].join('>')}>${path}`;
      next.add(pathKey);
      const childrenIds = (outgoingAdj.get(path) ?? []).filter((id) => filteredPaths.has(id));
      const nextChain = new Set(parentChain);
      nextChain.add(path);
      for (const c of childrenIds) visit(c, nextChain);
    }
    for (const root of treeRoots) visit(root, new Set());
    expandedNodes = next;
  }
  function collapseAllTreeRows() {
    expandedNodes = new Set();
  }

  // --- Auto-layout ---
  // Default layout is force-directed (Obsidian-style fan / energy
  // minimisation). The hierarchical variant is still available for users
  // who explicitly want depends_on layers. Both run the same way: snapshot
  // → compute → applyPositions → fitView. Snapshot lets the user undo back
  // to the pre-layout placement if they don't like the result.

  // Single-step undo for layout operations. We capture the position of every
  // node before running auto/layered/grid so a single click reverses ALL
  // affected nodes — without this, an unwanted layout means manually dragging
  // 150 nodes back, which is hostile.
  let preLayoutSnapshot: Map<string, { x: number; y: number }> | null = $state(null);
  let snapshotLabel = $state('');

  function snapshotPositions(label: string) {
    const snap = new Map<string, { x: number; y: number }>();
    for (const n of nodes) {
      snap.set(n.id, { x: n.position.x, y: n.position.y });
    }
    preLayoutSnapshot = snap;
    snapshotLabel = label;
  }

  async function undoLayout() {
    if (!preLayoutSnapshot) return;
    const restored = preLayoutSnapshot;
    const label = snapshotLabel;
    preLayoutSnapshot = null;
    snapshotLabel = '';
    await applyPositions(restored);
    toast.ok(`Undid ${label}`);
  }

  async function autoLayout() {
    if (nodes.length === 0) return;
    snapshotPositions('force-directed layout');
    const positions = layoutForceDirected(nodes, rawEdges);
    await applyPositions(positions);
    toast.ok(`Auto-laid out ${positions.size} node${positions.size === 1 ? '' : 's'} (force-directed)`);
  }

  async function autoLayoutLayered() {
    if (nodes.length === 0) return;
    const dependsEdges = rawEdges.filter((e) =>
      (e.data as { kind?: EdgeKind } | undefined)?.kind === 'depends_on'
    );
    if (dependsEdges.length === 0) {
      toast.err('No depends_on edges — use force-directed instead, or add some dependency links first.');
      return;
    }
    snapshotPositions('layered layout');
    const positions = layoutLayered(nodes, dependsEdges, {
      layerGap: 220, nodeGap: 80, topPad: 0, leftPad: 0
    });
    await applyPositions(positions);
    toast.ok(`Layered ${positions.size} node${positions.size === 1 ? '' : 's'} by depends_on`);
  }

  function gridLayout() {
    if (nodes.length === 0) return;
    snapshotPositions('grid reset');
    const cols = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
    const positions = new Map<string, { x: number; y: number }>();
    nodes.forEach((n, i) => {
      const w = (n.measured?.width ?? (n.width as number | undefined) ?? 220);
      const h = (n.measured?.height ?? (n.height as number | undefined) ?? 100);
      positions.set(n.id, { x: (i % cols) * (w + 60), y: Math.floor(i / cols) * (h + 60) });
    });
    void applyPositions(positions);
    toast.ok(`Reset to grid (${nodes.length} nodes)`);
  }

  async function applyPositions(positions: Map<string, { x: number; y: number }>) {
    // Mutate nodes locally so xyflow snaps immediately, then persist all of
    // them in parallel.
    nodes = nodes.map((n) => {
      const p = positions.get(n.id);
      if (!p) return n;
      return { ...n, position: p };
    });
    const writes: Promise<void>[] = [];
    for (const [id, p] of positions) {
      const e = entityByPath.get(id);
      if (!e) continue;
      const fm = e.frontmatter as Record<string, unknown>;
      const prev = fm.graph_pos as { x: number; y: number } | undefined;
      if (prev && prev.x === p.x && prev.y === p.y) continue;
      fm.graph_pos = { x: p.x, y: p.y };
      writes.push(trackedSave(e).catch((err) => console.error(`layout save failed for ${id}`, err)));
    }
    await Promise.all(writes);
    await tick();
    flowApi?.fitView({ duration: 400, padding: 0.15 });
  }

  // --- Selection-driven bulk ops ---
  function onSelectionChange(ev: { nodes: Node[]; edges: Edge[] }) {
    selectedNodeIds = ev.nodes.map((n) => n.id);
  }

  async function bulkSetStatus(status: 'stub' | 'drafted' | 'locked') {
    const ids = selectedNodeIds.slice();
    if (ids.length === 0) return;
    const writes: Promise<void>[] = [];
    for (const id of ids) {
      const e = entityByPath.get(id);
      if (!e) continue;
      e.frontmatter.status = status;
      writes.push(trackedSave(e).catch((err) => console.error(`bulk status save ${id}`, err)));
    }
    await Promise.all(writes);
    toast.ok(`Set status → ${status} on ${ids.length} node${ids.length === 1 ? '' : 's'}`);
    await refresh();
  }

  async function bulkAddTag() {
    const ids = selectedNodeIds.slice();
    if (ids.length === 0) return;
    const raw = await promptDialog({
      title: `Add tag to ${ids.length} node${ids.length === 1 ? '' : 's'}`,
      placeholder: 'tag-name',
      okLabel: 'Add'
    });
    const tag = (raw ?? '').trim();
    if (!tag) return;
    const writes: Promise<void>[] = [];
    for (const id of ids) {
      const e = entityByPath.get(id);
      if (!e) continue;
      const tags = ((e.frontmatter.tags as string[]) ?? []).slice();
      if (!tags.includes(tag)) {
        tags.push(tag);
        e.frontmatter.tags = tags;
        writes.push(trackedSave(e).catch((err) => console.error(`bulk tag save ${id}`, err)));
      }
    }
    await Promise.all(writes);
    toast.ok(`Tagged ${writes.length} node${writes.length === 1 ? '' : 's'} with "${tag}"`);
    await refresh();
  }

  async function bulkDelete() {
    const ids = selectedNodeIds.slice();
    if (ids.length === 0) return;
    const ok = await confirmDialog({
      title: `Delete ${ids.length} node${ids.length === 1 ? '' : 's'}?`,
      body: ids.slice(0, 8).join('\n') + (ids.length > 8 ? `\n…and ${ids.length - 8} more` : ''),
      okLabel: 'Delete',
      danger: true
    });
    if (!ok) return;
    // Use the existing entity DELETE API directly so we get the same event
    // dispatched and incoming references will surface as broken in validation.
    const { deleteEntity } = await import('../lib/entity');
    const writes = ids.map((id) =>
      deleteEntity(id).catch((err) => console.error(`bulk delete ${id}`, err))
    );
    await Promise.all(writes);
    toast.ok(`Deleted ${ids.length} node${ids.length === 1 ? '' : 's'}`);
    selectedNodeIds = [];
    await refresh();
  }

  // --- Save indicator label ---
  let saveStatus = $derived.by(() => {
    if (lastSaveError) return { kind: 'error' as const, text: 'save failed' };
    if (inflightWrites > 0) return { kind: 'saving' as const, text: 'saving…' };
    if (lastSaveAt && Date.now() - lastSaveAt < 2200) return { kind: 'saved' as const, text: 'saved' };
    return null;
  });
  // Tick a counter every second so the "saved" label fades out without us
  // having to schedule per-event timers.
  let _tick = $state(0);
  let tickTimer: ReturnType<typeof setInterval> | null = null;

  // Counts surfaced in the toolbar so the user sees orphan/cycle health at a
  // glance without having to scan the canvas.
  let orphanCount = $derived(orphanIds.size);
  let cycleCount = $derived(cycleIds.size);

  onMount(async () => {
    await refresh();
    window.addEventListener('entity:saved', onEntitySaved as EventListener);
    window.addEventListener('entity:deleted', onRefresh);
    tickTimer = setInterval(() => { _tick++; }, 1000);
  });

  onDestroy(() => {
    window.removeEventListener('entity:saved', onEntitySaved as EventListener);
    window.removeEventListener('entity:deleted', onRefresh);
    if (tickTimer) clearInterval(tickTimer);
  });

  // Reference _tick so the derived re-runs every second.
  $effect(() => { void _tick; });
</script>

<div class="layout" class:closed={!panelOpen}>
  <aside class="sidebar">
    <div class="sb-head">
      <input
        class="search"
        type="search"
        bind:value={search}
        placeholder="Search features…"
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
        <button class="new" onclick={startCreate} title="Create a new feature node">+ New</button>
      {/if}
    </div>
    {#if creationError}
      <div class="err">{creationError}</div>
    {/if}
    <div class="view-toggle">
      <button class:active={viewMode === 'list'} onclick={() => (viewMode = 'list')} title="Flat list — every feature alphabetical">≡ List</button>
      <button class:active={viewMode === 'tree'} onclick={() => (viewMode = 'tree')} title="Tree by link graph — parents are systems, children are what links into them">⌐ Tree</button>
      {#if viewMode === 'tree'}
        <button class="tree-action" onclick={expandAllTreeRows} title="Expand every node in the tree">⊕</button>
        <button class="tree-action" onclick={collapseAllTreeRows} title="Collapse every node in the tree">⊖</button>
      {/if}
    </div>
    <div class="card-list">
      {#if viewMode === 'list'}
        {#each filtered as e (e.path)}
          {@const fm = e.frontmatter}
          {@const status = (fm.status as string) ?? 'stub'}
          {@const accent = (fm.color as string) ?? (status === 'locked' ? '#d4af37' : status === 'drafted' ? '#3a8fb7' : '#666')}
          <button class="card" onclick={() => openCard(e.path)} style:--accent={accent}>
            <div class="card-head">
              <span class="dot" style:background={accent}></span>
              <span class="card-id">{displayName(fm)}</span>
              <span class="card-status" data-s={status}>{status}</span>
            </div>
            {#if (fm.tags as string[])?.length}
              <div class="tags">
                {#each fm.tags as string[] as tag}
                  <span class="tag">{tag}</span>
                {/each}
              </div>
            {/if}
            <div class="card-snippet">{e.body.replace(/^#.*\n*/, '').slice(0, 100)}…</div>
          </button>
        {:else}
          <div class="empty">No features. Click <b>+ New</b>.</div>
        {/each}
      {:else}
        {#each treeRows as row (row.pathKey)}
          {@const fm = row.entity.frontmatter}
          {@const status = (fm.status as string) ?? 'stub'}
          {@const accent = (fm.color as string) ?? (status === 'locked' ? '#d4af37' : status === 'drafted' ? '#3a8fb7' : '#666')}
          <div class="tree-row-wrap" style:padding-left="{row.depth * 14}px">
            <button
              class="tree-arrow-btn"
              class:leaf={!row.hasChildren}
              class:open={row.expanded}
              disabled={!row.hasChildren}
              onclick={() => toggleTreeNode(row.pathKey)}
              title={row.hasChildren ? (row.expanded ? 'Collapse' : 'Expand') : ''}
            >▶</button>
            <button
              class="tree-row"
              class:cycle={row.isCycleRevisit}
              onclick={() => openCard(row.entity.path)}
              style:--accent={accent}
            >
              <span class="dot" style:background={accent}></span>
              <span class="tree-name">{displayName(fm)}</span>
              {#if row.isCycleRevisit}
                <span class="tree-cycle" title="Already shown elsewhere in the tree (cycle or shared dependency)">↻</span>
              {/if}
              <span class="tree-status" data-s={status}>{status}</span>
            </button>
          </div>
        {:else}
          <div class="empty">No features. Click <b>+ New</b>.</div>
        {/each}
      {/if}
    </div>
    <div class="sb-foot">
      <div>{filtered.length} / {entities.length} shown · click a card to pan to it</div>
      <div class="hint">Drag node side → other node to link (defaults to "related"). Click a line to retype or remove.</div>
    </div>
  </aside>

  <button class="toggle" onclick={() => (panelOpen = !panelOpen)} title="Toggle list">
    {panelOpen ? '◀' : '▶'}
  </button>

  <div class="flow">
    <div class="flow-toolbar">
      <button
        class:active={selectMode}
        onclick={() => (selectMode = !selectMode)}
        title="Select mode: primary drag draws a lasso to multi-select nodes (right-mouse pans). When off, primary drag pans + Shift+drag selects."
      >
        {selectMode ? '⬚ Select' : '✥ Pan'}
      </button>
      <button onclick={autoLayout} title="Force-directed layout — repulsion between nodes, edges pull connected nodes together. Obsidian-style fan.">✦ Auto-layout</button>
      <button onclick={autoLayoutLayered} title="Layered layout by depends_on edges (top → bottom by dependency depth)">⇅ Layered</button>
      <button onclick={gridLayout} title="Reset to a tidy grid (no edge logic)">▦ Grid</button>
      {#if preLayoutSnapshot}
        <button class="undo" onclick={undoLayout} title="Restore positions from before {snapshotLabel}">↶ Undo {snapshotLabel}</button>
      {/if}

      <span class="filter-group" title="Filter graph by status">
        {#each (['stub', 'drafted', 'locked'] as const) as s}
          <button
            class="chip"
            data-s={s}
            class:active={statusFilter.has(s)}
            onclick={() => toggleStatus(s)}
          >{s}</button>
        {/each}
      </span>

      <input
        class="tag-filter"
        list="all-tags"
        type="search"
        placeholder="tag…"
        bind:value={tagFilter}
        title="Dim nodes whose tags don't include this substring"
      />
      <datalist id="all-tags">
        {#each allTags as t}<option value={t}></option>{/each}
      </datalist>

      <button
        class="chip"
        class:active={showOrphansOnly}
        onclick={() => (showOrphansOnly = !showOrphansOnly)}
        title="Show only orphan nodes (no edges in or out)"
      >⌀ orphans only</button>

      {#if filtersActive}
        <button class="clear-filters" onclick={clearFilters} title="Clear all filters">clear</button>
      {/if}

      <span class="health" title="Graph health: orphan count + depends_on cycle count">
        <span class="h-orphan" class:warn={orphanCount > 0}>⌀ {orphanCount}</span>
        <span class="h-cycle" class:err={cycleCount > 0}>⟳ {cycleCount}</span>
      </span>

      {#if saveStatus}
        <span class="save-status" data-k={saveStatus.kind}>{saveStatus.text}</span>
      {/if}
    </div>

    {#if selectedNodeIds.length > 1}
      <div class="bulk-bar">
        <span class="bulk-count">{selectedNodeIds.length} selected</span>
        <span class="bulk-sep">|</span>
        <span class="bulk-label">set status →</span>
        <button onclick={() => bulkSetStatus('stub')}>stub</button>
        <button onclick={() => bulkSetStatus('drafted')}>drafted</button>
        <button onclick={() => bulkSetStatus('locked')}>locked</button>
        <span class="bulk-sep">|</span>
        <button onclick={bulkAddTag}>+ tag…</button>
        <button class="danger" onclick={bulkDelete}>delete</button>
      </div>
    {/if}

    <SvelteFlow
      bind:nodes
      {edges}
      {nodeTypes}
      fitView
      minZoom={0.04}
      maxZoom={4}
      onnodeclick={onNodeClick}
      onnodedrag={onNodeDrag}
      onnodedragstop={onNodeDragStop}
      onconnect={onConnect}
      onedgeclick={onEdgeClick}
      onselectionchange={onSelectionChange}
      connectionMode={ConnectionMode.Loose}
      selectionOnDrag={selectMode}
      panOnDrag={selectMode ? [1, 2] : true}
      defaultEdgeOptions={{ animated: false }}
    >
      <FlowApiBridge bind:api={flowApi} />
      <Background />
      <Controls />
      <MiniMap pannable zoomable />
    </SvelteFlow>
  </div>
</div>

<EdgePopover
  open={edgePopover.open}
  x={edgePopover.x}
  y={edgePopover.y}
  currentKind={edgePopover.kind}
  onPick={pickEdgeKind}
  onRemove={removeEdgeFromPopover}
  onClose={closeEdgePopover}
/>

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
  }
  /* Pin children to grid columns so display:none on the sidebar doesn't
     trigger auto-flow re-shuffling (otherwise the toggle slides into the
     0px column 1 and disappears, and the canvas squashes to 24px). */
  .sidebar { grid-column: 1; }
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
  .view-toggle {
    display: flex;
    gap: 0.25rem;
    padding: 0.35rem 0.5rem;
    border-bottom: 1px solid var(--border);
    align-items: center;
  }
  .view-toggle button {
    padding: 0.2rem 0.55rem;
    font-size: 0.72rem;
    background: var(--bg-3);
    color: var(--fg-dim);
    border: 1px solid var(--border);
    border-radius: 3px;
  }
  .view-toggle button.active {
    background: var(--bg);
    color: var(--accent);
    border-color: var(--accent-dim);
  }
  .view-toggle .tree-action {
    margin-left: auto;
    padding: 0.2rem 0.4rem;
    font-family: ui-monospace, monospace;
  }
  .card-list {
    flex: 1;
    overflow-y: auto;
    padding: 0.4rem;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  /* Tree view: parent → outgoing-link children. Rows indent by depth so
     a deep dependency chain stays scannable. */
  .tree-row-wrap {
    display: flex;
    align-items: stretch;
    gap: 0.25rem;
    margin-bottom: 0.3rem;
  }
  .tree-arrow-btn {
    flex: 0 0 auto;
    width: 22px;
    background: transparent;
    border: 1px solid transparent;
    color: var(--fg-dim);
    font-size: 0.75rem;
    padding: 0;
    border-radius: 3px;
    cursor: pointer;
    transition: transform 0.12s;
  }
  .tree-arrow-btn:hover:not(:disabled) {
    background: var(--bg-3);
    color: var(--fg);
  }
  .tree-arrow-btn.open { transform: rotate(90deg); }
  .tree-arrow-btn.leaf {
    visibility: hidden;
    cursor: default;
  }
  .tree-row {
    flex: 1 1 auto;
    display: grid;
    grid-template-columns: 10px 1fr auto auto;
    gap: 0.5rem;
    align-items: center;
    background: var(--bg-3);
    border: 1px solid var(--border);
    border-left: 3px solid var(--accent);
    color: var(--fg);
    text-align: left;
    padding: 0.6rem 0.7rem;
    border-radius: 4px;
    cursor: pointer;
    font-size: 0.9rem;
    line-height: 1.25;
    min-width: 0;
    min-height: 38px;
  }
  .tree-row:hover { background: var(--bg); }
  .tree-row.cycle {
    opacity: 0.65;
    border-left-style: dashed;
  }
  /* Bigger status-dot inside the bigger row. */
  .tree-row .dot { width: 10px; height: 10px; }
  .tree-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tree-cycle {
    color: #ffd28a;
    font-size: 0.85rem;
    cursor: help;
  }
  .tree-status {
    font-size: 0.68rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    padding: 0.15rem 0.4rem;
    border-radius: 3px;
    background: var(--bg);
    color: var(--fg-dim);
  }
  .tree-status[data-s="locked"] { background: rgba(212,175,55,0.2); color: #d4af37; }
  .tree-status[data-s="drafted"] { background: rgba(58,143,183,0.2); color: #69b8e0; }
  .card {
    text-align: left;
    background: var(--bg-3);
    border: 1px solid var(--border);
    border-left: 3px solid var(--accent);
    border-radius: 4px;
    padding: 0.5rem 0.6rem;
    color: var(--fg);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  .card:hover { background: var(--bg); }
  .card-head { display: flex; align-items: center; gap: 0.4rem; }
  .dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
  .card-id { font-weight: 600; flex: 1; overflow: hidden; text-overflow: ellipsis; }
  .card-status {
    font-size: 0.65rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    padding: 0.1rem 0.35rem;
    border-radius: 3px;
    background: var(--bg);
    color: var(--fg-dim);
  }
  .card-status[data-s="locked"] { background: rgba(212,175,55,0.2); color: #d4af37; }
  .card-status[data-s="drafted"] { background: rgba(58,143,183,0.2); color: #69b8e0; }
  .tags { display: flex; flex-wrap: wrap; gap: 0.25rem; }
  .tag { font-size: 0.65rem; background: var(--bg); padding: 0.1rem 0.35rem; border-radius: 3px; color: var(--fg-dim); }
  .card-snippet { font-size: 0.72rem; color: var(--fg-dim); line-height: 1.35; max-height: 2.4em; overflow: hidden; }
  .empty { padding: 1rem; color: var(--fg-dim); font-size: 0.85rem; text-align: center; }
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
    max-width: calc(100% - 24px);
  }
  .flow-toolbar button { padding: 0.25rem 0.6rem; }
  .filter-group { display: inline-flex; gap: 0.2rem; align-items: center; }
  .chip {
    background: var(--bg-3);
    border: 1px solid var(--border);
    color: var(--fg-dim);
    padding: 0.15rem 0.5rem;
    border-radius: 99px;
    font-size: 0.72rem;
    cursor: pointer;
  }
  .chip:hover { color: var(--fg); }
  .chip.active {
    background: var(--bg);
    color: var(--fg);
    border-color: var(--accent-dim);
  }
  .chip[data-s="locked"].active { border-color: #d4af37; color: #d4af37; }
  .chip[data-s="drafted"].active { border-color: #3a8fb7; color: #69b8e0; }
  .tag-filter {
    width: 100px;
    font-size: 0.72rem;
    padding: 0.15rem 0.4rem;
  }
  .clear-filters {
    font-size: 0.7rem;
    background: transparent;
    color: var(--fg-dim);
    border: 1px solid transparent;
    text-decoration: underline;
  }
  .clear-filters:hover { color: var(--fg); }
  .health {
    display: inline-flex;
    gap: 0.4rem;
    padding: 0.15rem 0.5rem;
    background: var(--bg-3);
    border-radius: 3px;
    font-size: 0.7rem;
    font-family: ui-monospace, monospace;
    color: var(--fg-dim);
  }
  .health .warn { color: #ffd28a; }
  .health .err { color: #ff8080; }
  .save-status {
    font-size: 0.7rem;
    padding: 0.15rem 0.5rem;
    border-radius: 3px;
    font-family: ui-monospace, monospace;
  }
  .save-status[data-k="saving"] { background: rgba(58,143,183,0.2); color: #69b8e0; }
  .save-status[data-k="saved"] { background: rgba(58,176,90,0.2); color: #79d090; }
  .save-status[data-k="error"] { background: rgba(176,48,48,0.2); color: #ff8080; }

  .bulk-bar {
    position: absolute;
    top: 64px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 700;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    background: var(--bg-2);
    border: 1px solid var(--accent-dim);
    border-radius: 4px;
    padding: 0.35rem 0.6rem;
    font-size: 0.78rem;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.6);
  }
  .bulk-bar button { padding: 0.2rem 0.55rem; font-size: 0.74rem; }
  .bulk-bar button.danger { color: #ff8080; border-color: rgba(176, 48, 48, 0.5); }
  .bulk-count {
    font-weight: 600;
    color: var(--accent);
  }
  .bulk-label { color: var(--fg-dim); font-size: 0.72rem; }
  .bulk-sep { color: var(--fg-dim); }
  .flow-toolbar button.active {
    background: var(--bg);
    border-color: var(--accent-dim);
    color: var(--accent);
  }
  .flow-toolbar button.undo {
    background: rgba(212, 175, 55, 0.18);
    border-color: var(--accent-dim);
    color: var(--accent);
  }
  .flow-toolbar button.undo:hover {
    background: rgba(212, 175, 55, 0.3);
  }
</style>
