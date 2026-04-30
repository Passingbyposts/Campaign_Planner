// Hierarchical layered layout for the feature graph, driven exclusively by
// `depends_on` edges (the only kind with a true precedence). Nodes inside a
// dependency cycle, or with no depends_on edges at all, fall into layer 0
// at the top — the user can drag them after.
//
// Self-contained: no dagre / d3 dep so the planner stays a fast small bundle.

import type { Node, Edge } from '@xyflow/svelte';

export interface LayoutOpts {
  layerGap: number;   // px between layers (vertical)
  nodeGap: number;    // px between siblings inside a layer (horizontal)
  topPad: number;     // px from y=0 for layer 0
  leftPad: number;    // px from x=0 for first column
}

const DEFAULT_OPTS: LayoutOpts = {
  layerGap: 200,
  nodeGap: 80,
  topPad: 0,
  leftPad: 0
};

/** Returns a Map<nodeId, {x,y}> placing each node on a layered grid. The
 *  caller is responsible for persisting positions back to entities. */
export function layoutLayered(
  nodes: Node[],
  layeringEdges: Edge[], // ONLY depends_on edges should be passed
  opts: Partial<LayoutOpts> = {}
): Map<string, { x: number; y: number }> {
  const o = { ...DEFAULT_OPTS, ...opts };
  const ids = nodes.map((n) => n.id);
  const idSet = new Set(ids);

  // adjacency: parent -> children (depends_on means source DEPENDS ON target,
  //   so target is a prerequisite. We layer prerequisites ABOVE dependents,
  //   so target → source is the layer-graph direction.)
  const layerEdges = layeringEdges.filter((e) => idSet.has(e.source) && idSet.has(e.target));
  const incoming = new Map<string, string[]>(); // node -> its prereqs (target list)
  for (const id of ids) incoming.set(id, []);
  for (const e of layerEdges) {
    incoming.get(e.source)!.push(e.target);
  }

  // Longest-path layering with cycle guard (visited stack).
  const layer = new Map<string, number>();
  const stack = new Set<string>();
  function depthOf(id: string): number {
    const cached = layer.get(id);
    if (cached !== undefined) return cached;
    if (stack.has(id)) return 0; // cycle: pin to top
    stack.add(id);
    const prereqs = incoming.get(id) ?? [];
    let max = -1;
    for (const p of prereqs) {
      const d = depthOf(p);
      if (d > max) max = d;
    }
    stack.delete(id);
    const result = max + 1;
    layer.set(id, result);
    return result;
  }
  for (const id of ids) depthOf(id);

  // Bucket by layer, stable-sort by id within layer for determinism.
  const buckets = new Map<number, string[]>();
  for (const id of ids) {
    const d = layer.get(id) ?? 0;
    if (!buckets.has(d)) buckets.set(d, []);
    buckets.get(d)!.push(id);
  }
  const sortedLayers = [...buckets.keys()].sort((a, b) => a - b);
  for (const d of sortedLayers) buckets.get(d)!.sort();

  // Node widths come from measured/explicit size; fallback for unmeasured.
  const widthOf = (n: Node) =>
    (n.measured?.width ?? (n.width as number | undefined) ?? 220);
  const heightOf = (n: Node) =>
    (n.measured?.height ?? (n.height as number | undefined) ?? 100);
  const byId = new Map(nodes.map((n) => [n.id, n]));

  // Centre each layer horizontally around the widest layer's centre so the
  // graph reads as a balanced tree rather than left-aligned.
  const layerWidths = new Map<number, number>();
  let maxLayerWidth = 0;
  for (const d of sortedLayers) {
    const ids = buckets.get(d)!;
    let w = 0;
    for (let i = 0; i < ids.length; i++) {
      w += widthOf(byId.get(ids[i])!);
      if (i < ids.length - 1) w += o.nodeGap;
    }
    layerWidths.set(d, w);
    if (w > maxLayerWidth) maxLayerWidth = w;
  }

  // Use the tallest node *per layer* to compute layer y-offsets (so a layer
  // of big resized nodes doesn't crash into the next one).
  const layerY = new Map<number, number>();
  let yCursor = o.topPad;
  for (const d of sortedLayers) {
    layerY.set(d, yCursor);
    let maxH = 0;
    for (const id of buckets.get(d)!) {
      const h = heightOf(byId.get(id)!);
      if (h > maxH) maxH = h;
    }
    yCursor += maxH + o.layerGap;
  }

  const positions = new Map<string, { x: number; y: number }>();
  for (const d of sortedLayers) {
    const layerW = layerWidths.get(d)!;
    const xStart = o.leftPad + (maxLayerWidth - layerW) / 2;
    let xCursor = xStart;
    const y = layerY.get(d)!;
    for (const id of buckets.get(d)!) {
      const n = byId.get(id)!;
      positions.set(id, { x: Math.round(xCursor), y: Math.round(y) });
      xCursor += widthOf(n) + o.nodeGap;
    }
  }
  return positions;
}

// ---------------------------------------------------------------------------
// Force-directed layout (Fruchterman-Reingold style)
// ---------------------------------------------------------------------------
// Iterative simulation: every pair of nodes pushes apart, edges pull
// connected nodes together, and a weak gravity tugs everything toward the
// origin so disconnected clusters don't drift to infinity. This is the kind
// of "energy-minimised fan" Obsidian's graph view shows.
//
// Implementation notes:
// - "Sized" nodes: repulsion uses a per-node radius so big resized nodes
//   keep more breathing room than small label-only ones.
// - Cooling: temperature shrinks each iteration so early steps move nodes
//   far (escaping bad seeds), late steps fine-tune.
// - Edge weights: depends_on/blocks/extends/conflicts pull harder than
//   plain `related`, so the harder semantic edges dominate the layout.
// - Determinism: starting positions are seeded from the existing positions
//   (so re-running on a slightly-edited graph nudges rather than
//   reshuffles). Pure "fresh graph" callers can pass jitterFresh=true.

export interface ForceLayoutOpts {
  iterations: number;       // total simulation steps
  idealLength: number;      // natural edge length in px
  repelStrength: number;    // multiplier on the inverse-square repulsion
  gravity: number;          // pull toward origin per step
  initialTemp: number;      // max move distance per node per step at iter 0
  edgeWeight: (kind: string | undefined) => number; // 0..1 multiplier per edge
  jitterFresh: boolean;     // if a node has no cached position, scatter it
}

const DEFAULT_FORCE_OPTS: ForceLayoutOpts = {
  iterations: 260,
  idealLength: 260,
  repelStrength: 2.2,
  // Constant magnitude (not proportional to distance) — keeps the cloud
  // centred without overpowering local repulsion at large radii.
  gravity: 0.4,
  initialTemp: 600,
  edgeWeight: (kind) =>
    kind === 'depends_on' ? 1.0 :
    kind === 'blocks' ? 0.85 :
    kind === 'extends' ? 0.85 :
    kind === 'conflicts_with' ? 0.6 :
    0.7, // related
  jitterFresh: false
};

/** Force-directed layout. Returns Map<id, {x,y}> with the rest position of
 *  each node — caller persists. Mutates nothing. */
export function layoutForceDirected(
  nodes: Node[],
  edges: Edge[],
  opts: Partial<ForceLayoutOpts> = {}
): Map<string, { x: number; y: number }> {
  const o = { ...DEFAULT_FORCE_OPTS, ...opts };
  const n = nodes.length;
  if (n === 0) return new Map();

  const ids = nodes.map((nd) => nd.id);
  const idx = new Map(ids.map((id, i) => [id, i]));
  const idSet = new Set(ids);

  const widthOf = (nd: Node) =>
    (nd.measured?.width ?? (nd.width as number | undefined) ?? 200);
  const heightOf = (nd: Node) =>
    (nd.measured?.height ?? (nd.height as number | undefined) ?? 90);

  // Per-node radius — half-diagonal of the bounding box. Used so repulsion
  // gets a sensible "min distance" that scales with node size.
  const radius = nodes.map((nd) => 0.5 * Math.hypot(widthOf(nd), heightOf(nd)));

  // Seed: scatter on a Vogel/sunflower spiral sized to the ideal-length and
  // node count so iteration 0 starts with sensible separation regardless of
  // what the cached positions look like. We DON'T trust cached positions —
  // a force layout's job is to ignore prior placement and re-find a low-
  // energy state. Carrying over old crowded positions just biases the result.
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const baseR = o.idealLength * Math.sqrt(n) * 0.5;
  const golden = Math.PI * (3 - Math.sqrt(5)); // ~2.399 rad
  for (let i = 0; i < n; i++) {
    const r = baseR * Math.sqrt((i + 0.5) / n);
    const a = i * golden;
    px[i] = Math.cos(a) * r;
    py[i] = Math.sin(a) * r;
  }

  // Pre-build adjacency with weights.
  type EdgeRec = { a: number; b: number; w: number };
  const eRecs: EdgeRec[] = [];
  for (const ed of edges) {
    if (!idSet.has(ed.source) || !idSet.has(ed.target)) continue;
    const a = idx.get(ed.source)!;
    const b = idx.get(ed.target)!;
    if (a === b) continue;
    const kind = (ed.data as { kind?: string } | undefined)?.kind;
    eRecs.push({ a, b, w: o.edgeWeight(kind) });
  }

  // Canonical Fruchterman-Reingold:
  //   repulsion(d) = k² / d         (1/d falloff — long-range push)
  //   attraction(d) = d² / k        (grows with distance — keeps edges short)
  // Equilibrium per single edge: d = k. We multiply repulsion by
  // `repelStrength` to bias the equilibrium outward, and weight per-edge
  // attraction by edge kind so dependency edges pull harder than vague
  // related links.
  const k = o.idealLength;
  const k2 = k * k;
  const repelMul = o.repelStrength * k2;

  const fx = new Float64Array(n);
  const fy = new Float64Array(n);

  for (let iter = 0; iter < o.iterations; iter++) {
    fx.fill(0);
    fy.fill(0);

    // Repulsion — O(n²). At ~150 features this is ~22k pair checks/iter.
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = px[i] - px[j];
        let dy = py[i] - py[j];
        let d = Math.sqrt(dx * dx + dy * dy);
        if (d < 1e-3) {
          // Coincident → nudge with deterministic jitter to avoid div-zero.
          dx = Math.cos(i * 7.13 + j * 1.7);
          dy = Math.sin(i * 7.13 + j * 1.7);
          d = 1;
        }
        // Per-pair minimum separation = sum of radii + small gap. Inside
        // the collision zone we boost repulsion so overlapping nodes get
        // a stronger push the deeper they overlap (no more constant cap
        // — that bug let dense seeds stay clumped).
        const minD = radius[i] + radius[j] + 24;
        let f = repelMul / d;
        if (d < minD) {
          // Linear ramp on top: doubled at coincident, normal at the edge.
          f *= 1 + (minD - d) / minD;
        }
        const ux = dx / d;
        const uy = dy / d;
        fx[i] += ux * f;
        fy[i] += uy * f;
        fx[j] -= ux * f;
        fy[j] -= uy * f;
      }
    }

    // Attraction along edges (F-R: d²/k, scaled by edge weight).
    for (const e of eRecs) {
      const dx = px[e.a] - px[e.b];
      const dy = py[e.a] - py[e.b];
      const d = Math.hypot(dx, dy) || 1e-3;
      const f = (d * d) / k * e.w;
      const ux = dx / d;
      const uy = dy / d;
      fx[e.a] -= ux * f;
      fy[e.a] -= uy * f;
      fx[e.b] += ux * f;
      fy[e.b] += uy * f;
    }

    // Gravity: constant magnitude tug toward origin. Keeps disconnected
    // components from drifting to infinity but never overwhelms local
    // repulsion at large radii (the linear-distance gravity I had before
    // collapsed the whole cloud to the centre).
    for (let i = 0; i < n; i++) {
      const cx = px[i];
      const cy = py[i];
      const cd = Math.hypot(cx, cy);
      if (cd > 1) {
        fx[i] -= (cx / cd) * o.gravity * k;
        fy[i] -= (cy / cd) * o.gravity * k;
      }
    }

    // Cool: temperature decays from initialTemp -> ~1 over the run.
    const t = Math.max(1, o.initialTemp * (1 - iter / o.iterations));

    // Apply, capped at temperature.
    for (let i = 0; i < n; i++) {
      const fxi = fx[i];
      const fyi = fy[i];
      const mag = Math.hypot(fxi, fyi) || 1e-6;
      const m = Math.min(mag, t);
      px[i] += (fxi / mag) * m;
      py[i] += (fyi / mag) * m;
    }
  }

  // Post-pass: nudge any remaining bounding-box overlaps apart. Repulsion
  // is point-based; large nodes can still graze. One sweep is usually
  // enough since the cloud is already near-equilibrium.
  for (let pass = 0; pass < 12; pass++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      const wi = widthOf(nodes[i]);
      const hi = heightOf(nodes[i]);
      for (let j = i + 1; j < n; j++) {
        const wj = widthOf(nodes[j]);
        const hj = heightOf(nodes[j]);
        const dx = px[i] - px[j];
        const dy = py[i] - py[j];
        const overlapX = (wi + wj) / 2 + 16 - Math.abs(dx);
        const overlapY = (hi + hj) / 2 + 16 - Math.abs(dy);
        if (overlapX > 0 && overlapY > 0) {
          // Push along the axis with the smaller overlap (cheapest fix).
          if (overlapX < overlapY) {
            const dir = dx >= 0 ? 1 : -1;
            px[i] += (overlapX / 2) * dir;
            px[j] -= (overlapX / 2) * dir;
          } else {
            const dir = dy >= 0 ? 1 : -1;
            py[i] += (overlapY / 2) * dir;
            py[j] -= (overlapY / 2) * dir;
          }
          moved = true;
        }
      }
    }
    if (!moved) break;
  }

  // Translate the cloud so the top-left of the bounding box sits near (0,0)
  // — keeps everything in friendly viewport coords for fitView.
  let minX = Infinity, minY = Infinity;
  for (let i = 0; i < n; i++) {
    const w = widthOf(nodes[i]);
    const h = heightOf(nodes[i]);
    if (px[i] - w / 2 < minX) minX = px[i] - w / 2;
    if (py[i] - h / 2 < minY) minY = py[i] - h / 2;
  }
  const offX = -minX + 40;
  const offY = -minY + 40;

  const out = new Map<string, { x: number; y: number }>();
  for (let i = 0; i < n; i++) {
    const w = widthOf(nodes[i]);
    const h = heightOf(nodes[i]);
    out.set(ids[i], {
      x: Math.round(px[i] - w / 2 + offX),
      y: Math.round(py[i] - h / 2 + offY)
    });
  }
  return out;
}

/** Cheap orphan detector: nodes with zero edges of any kind in or out. */
export function findOrphans(nodes: Node[], edges: Edge[]): Set<string> {
  const connected = new Set<string>();
  for (const e of edges) {
    connected.add(e.source);
    connected.add(e.target);
  }
  const orphans = new Set<string>();
  for (const n of nodes) {
    if (!connected.has(n.id)) orphans.add(n.id);
  }
  return orphans;
}

/** Tarjan-style SCC restricted to the given edge set (used for depends_on
 *  cycle detection). Returns the set of node ids that are part of any cycle
 *  (an SCC of size > 1, or a self-loop). */
export function findCycleNodes(nodes: Node[], edges: Edge[]): Set<string> {
  const ids = nodes.map((n) => n.id);
  const idSet = new Set(ids);
  const out = new Map<string, string[]>();
  for (const id of ids) out.set(id, []);
  for (const e of edges) {
    if (!idSet.has(e.source) || !idSet.has(e.target)) continue;
    if (e.source === e.target) {
      // self-loop counts immediately
      // tracked separately below in `selfLoops`
    }
    out.get(e.source)!.push(e.target);
  }
  const selfLoops = new Set<string>();
  for (const e of edges) {
    if (e.source === e.target) selfLoops.add(e.source);
  }

  const index = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycleSet = new Set<string>(selfLoops);
  let counter = 0;

  // Iterative Tarjan to dodge browser stack limits on large graphs.
  function strongconnect(start: string) {
    type Frame = { node: string; iter: Iterator<string>; };
    const work: Frame[] = [];
    index.set(start, counter);
    lowlink.set(start, counter);
    counter++;
    stack.push(start);
    onStack.add(start);
    work.push({ node: start, iter: out.get(start)![Symbol.iterator]() });
    while (work.length > 0) {
      const top = work[work.length - 1];
      const next = top.iter.next();
      if (next.done) {
        if (lowlink.get(top.node) === index.get(top.node)) {
          const scc: string[] = [];
          while (true) {
            const w = stack.pop()!;
            onStack.delete(w);
            scc.push(w);
            if (w === top.node) break;
          }
          if (scc.length > 1) for (const n of scc) cycleSet.add(n);
        }
        work.pop();
        if (work.length > 0) {
          const parent = work[work.length - 1].node;
          lowlink.set(parent, Math.min(lowlink.get(parent)!, lowlink.get(top.node)!));
        }
      } else {
        const w = next.value;
        if (!index.has(w)) {
          index.set(w, counter);
          lowlink.set(w, counter);
          counter++;
          stack.push(w);
          onStack.add(w);
          work.push({ node: w, iter: out.get(w)![Symbol.iterator]() });
        } else if (onStack.has(w)) {
          lowlink.set(top.node, Math.min(lowlink.get(top.node)!, index.get(w)!));
        }
      }
    }
  }

  for (const id of ids) {
    if (!index.has(id)) strongconnect(id);
  }
  return cycleSet;
}
