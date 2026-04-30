// Global entity index — search, autocomplete, backlinks, validation.
// Built once on app boot from /api/data/_list, kept in sync with entity:saved
// and entity:deleted DOM events fired by SidePanel et al.
//
// Everything reads the same in-memory snapshot so we never re-fetch the world
// on every keystroke. The full corpus is small (target: <500 entities), so
// loading every body is fine and lets us full-text search.

import { listEntities, loadEntity, displayName, type Entity } from './entity';

export interface IndexEntry {
  path: string;             // e.g. "features/body-morph-system.md"
  type: string;             // entity type from frontmatter
  id: string;               // slug
  title: string;            // h1 if present, else id
  status: string;
  tags: string[];
  related: string[];        // raw refs as stored in frontmatter (e.g. "feature:rigging")
  body: string;             // markdown body for full-text search
}

export interface RefMatch {
  ref: string;              // canonical ref like "feature:rigging"
  path: string;              // resolved file path "features/rigging.md"
  type: string;
  id: string;
}

export const idx: { entries: IndexEntry[]; loaded: boolean } = $state({
  entries: [],
  loaded: false
});

const TYPE_DIR: Record<string, string> = {
  feature: 'features',
  character: 'characters',
  // All location-pin types share the locations/ folder.
  city: 'locations', town: 'locations', village: 'locations', dwelling: 'locations',
  dungeon: 'locations', cave: 'locations', ruin: 'locations', stronghold: 'locations',
  underealm_entrance: 'locations',
  outpost: 'locations', camp: 'locations', house: 'locations',
  port: 'locations', bridge: 'locations', landmark: 'locations', shrine: 'locations',
  // Legacy aliases — unchanged.
  settlement: 'locations', poi: 'locations', rift: 'locations',
  region: 'regions',
  faction: 'factions',
  lore: 'lore',
  decision: 'decisions',
  canon: 'canon',
  calendar: 'calendar'
};

// All bucket fields that participate in cross-entity references. Keeping the
// list here (rather than importing from edges.ts) keeps the index module a
// pure dependency-free read of frontmatter.
const REF_BUCKETS = ['related', 'depends_on', 'blocks', 'extends', 'conflicts_with'] as const;

function entryFor(e: Entity): IndexEntry {
  const fm = e.frontmatter;
  const titleMatch = e.body.match(/^#\s+(.+)$/m);
  // Combine every typed link bucket into a flat `related` array for
  // backlinks/validation. The graph-side reads buckets directly, but
  // backlinks-from-the-other-side don't care which bucket linked them.
  const allRefs: string[] = [];
  for (const bucket of REF_BUCKETS) {
    const arr = (fm as Record<string, unknown>)[bucket];
    if (Array.isArray(arr)) for (const r of arr) allRefs.push(r as string);
  }
  return {
    path: e.path,
    type: (fm.type as string) ?? 'unknown',
    id: (fm.id as string) ?? e.path,
    // Prefer fm.name → body H1 → deSlug(id). Always something readable.
    title: displayName(fm) || titleMatch?.[1]?.trim() || (fm.id as string) || e.path,
    status: (fm.status as string) ?? 'stub',
    tags: (fm.tags as string[]) ?? [],
    related: allRefs,
    body: e.body
  };
}

export async function buildIndex(): Promise<void> {
  const all = await listEntities();
  const entries: IndexEntry[] = [];
  for (const rel of all) {
    if (!rel.endsWith('.md')) continue;
    const e = await loadEntity(rel);
    if (e) entries.push(entryFor(e));
  }
  idx.entries = entries;
  idx.loaded = true;
}

export async function refreshOne(path: string): Promise<void> {
  const e = await loadEntity(path);
  if (!e) {
    // Treat as deletion if no longer on disk
    idx.entries = idx.entries.filter((x) => x.path !== path);
    return;
  }
  const ent = entryFor(e);
  const i = idx.entries.findIndex((x) => x.path === path);
  if (i >= 0) {
    const next = idx.entries.slice();
    next[i] = ent;
    idx.entries = next;
  } else {
    idx.entries = [...idx.entries, ent];
  }
}

export function dropOne(path: string): void {
  idx.entries = idx.entries.filter((x) => x.path !== path);
}

// --- search ---

/** Cheap fuzzy / substring scorer. Returns matching entries sorted by score. */
export function search(query: string, limit = 30): IndexEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored: { e: IndexEntry; score: number }[] = [];
  for (const e of idx.entries) {
    const id = e.id.toLowerCase();
    const title = e.title.toLowerCase();
    const tagJoin = e.tags.join(' ').toLowerCase();
    let s = 0;
    if (id === q || title === q) s += 1000;
    else if (id.startsWith(q) || title.startsWith(q)) s += 500;
    else if (id.includes(q) || title.includes(q)) s += 250;
    if (tagJoin.includes(q)) s += 100;
    if (e.body.toLowerCase().includes(q)) s += 25;
    if (s > 0) scored.push({ e, score: s });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.e);
}

// --- ref resolution & backlinks ---

/** Parse a `type:slug` ref and resolve it to an actual file path. */
export function resolveRef(ref: string): string | null {
  // Accept "type:slug", "type:slug:edge-type" (graph edges), or full path
  if (ref.endsWith('.md')) return ref;
  const colon = ref.indexOf(':');
  if (colon === -1) return null;
  const type = ref.slice(0, colon);
  const rest = ref.slice(colon + 1);
  // graph edges may carry a third colon segment for type — drop it
  const slug = rest.split(':')[0];
  const dir = TYPE_DIR[type];
  if (!dir) return null;
  return `${dir}/${slug}.md`;
}

/** All entries that reference `path` via their `related:` array or via [[wikilinks]] in body. */
export function backlinksTo(path: string): IndexEntry[] {
  const out: IndexEntry[] = [];
  // Match the target by its path, OR by its (type, id) → ref form
  const target = idx.entries.find((e) => e.path === path);
  const refForms = new Set<string>([path]);
  if (target) refForms.add(`${target.type}:${target.id}`);

  for (const e of idx.entries) {
    if (e.path === path) continue;
    let hit = false;
    for (const r of e.related) {
      const resolved = resolveRef(r);
      if (resolved === path) { hit = true; break; }
    }
    if (!hit) {
      // Scan body for [[type:slug]] or [[slug]] references to same target
      for (const f of refForms) {
        if (e.body.includes(`[[${f}]]`)) { hit = true; break; }
      }
    }
    if (hit) out.push(e);
  }
  return out;
}

// --- ref autocomplete ---

/** Autocomplete entries for a partial ref. Used by [[ ... ]] popover. */
export function suggestRefs(partial: string, limit = 10): RefMatch[] {
  const p = partial.trim().toLowerCase();
  const colon = p.indexOf(':');
  let typeFilter: string | null = null;
  let slugQ: string;
  if (colon !== -1) {
    typeFilter = p.slice(0, colon);
    slugQ = p.slice(colon + 1);
  } else {
    slugQ = p;
  }
  const out: RefMatch[] = [];
  for (const e of idx.entries) {
    if (typeFilter && e.type !== typeFilter && !e.type.startsWith(typeFilter)) continue;
    if (slugQ && !e.id.toLowerCase().includes(slugQ) && !e.title.toLowerCase().includes(slugQ)) continue;
    out.push({ ref: `${e.type}:${e.id}`, path: e.path, type: e.type, id: e.id });
    if (out.length >= limit) break;
  }
  return out;
}

// --- validation ---

export interface ValidationIssue {
  path: string;
  level: 'error' | 'warn';
  message: string;
}

export function validate(): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const byPath = new Map(idx.entries.map((e) => [e.path, e]));

  for (const e of idx.entries) {
    if (!e.id) issues.push({ path: e.path, level: 'error', message: 'missing id' });
    if (!e.type || e.type === 'unknown') issues.push({ path: e.path, level: 'warn', message: 'missing or unknown type' });

    for (const r of e.related) {
      const resolved = resolveRef(r);
      if (!resolved) {
        issues.push({ path: e.path, level: 'warn', message: `unparseable ref: "${r}"` });
        continue;
      }
      if (!byPath.has(resolved)) {
        issues.push({ path: e.path, level: 'error', message: `broken ref: "${r}" → ${resolved}` });
      }
    }

    // Scan body for [[ref]] dangling links
    const wikilinks = e.body.matchAll(/\[\[([^\]]+)\]\]/g);
    for (const m of wikilinks) {
      const ref = m[1];
      const resolved = resolveRef(ref);
      if (resolved && !byPath.has(resolved)) {
        issues.push({ path: e.path, level: 'warn', message: `dangling wikilink: [[${ref}]]` });
      }
    }
  }

  return issues;
}

// --- DOM event wiring ---
// Anywhere in the app dispatches `entity:saved` / `entity:deleted` with the
// path in `detail`. We hook those once at app boot to keep the index live.

let listenersAttached = false;
export function attachListeners(): void {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;
  window.addEventListener('entity:saved', (ev) => {
    const path = (ev as CustomEvent<string>).detail;
    if (path) void refreshOne(path);
  });
  window.addEventListener('entity:deleted', (ev) => {
    const path = (ev as CustomEvent<string>).detail;
    if (path) dropOne(path);
  });
}
