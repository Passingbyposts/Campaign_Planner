// Entity load/save: YAML frontmatter + markdown body, served by the Bun API.
// Browser-safe — uses js-yaml only.

import yaml from 'js-yaml';
import slugify from 'slugify';

export type Frontmatter = Record<string, unknown> & {
  id?: string;             // immutable slug, derived from initial name
  name?: string;           // user-facing display name (preserves spaces / case)
  type?: string;
  status?: 'stub' | 'drafted' | 'locked';
  created?: string;
  updated?: string;
  coords?: [number, number];
  elevation?: number;
  biome?: string;
  parent_region?: string;
  faction?: string;
  images?: string[];
  related?: string[];
  // Typed link buckets. Used by features (FeaturesTab) for the dependency
  // graph. Optional everywhere — entities without graph semantics simply
  // leave them unset.
  depends_on?: string[];
  blocks?: string[];
  extends?: string[];
  conflicts_with?: string[];
  tags?: string[];
};

export interface Entity {
  path: string;          // data-relative, e.g. "locations/old-keep.md"
  frontmatter: Frontmatter;
  body: string;
}

const FM_RE = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/;

// CORE_SCHEMA excludes YAML 1.1 timestamps so "2026-04-28" stays a string.
const SCHEMA = yaml.CORE_SCHEMA;

export function parseEntity(raw: string): { frontmatter: Frontmatter; body: string } {
  const m = raw.match(FM_RE);
  if (!m) return { frontmatter: {}, body: raw };
  const fm = (yaml.load(m[1], { schema: SCHEMA }) ?? {}) as Frontmatter;
  return { frontmatter: fm, body: m[2] ?? '' };
}

export function serializeEntity(frontmatter: Frontmatter, body: string): string {
  // noCompatMode: stop quoting YAML 1.1 reserved keys like `y` (graph_pos.y)
  // CORE_SCHEMA: dates stay as YYYY-MM-DD strings, not Date objects
  const fm = yaml.dump(frontmatter, {
    lineWidth: 100,
    noRefs: true,
    noCompatMode: true,
    sortKeys: false,
    quotingType: '"',
    schema: SCHEMA
  });
  return `---\n${fm}---\n\n${body.replace(/^\s+/, '')}`;
}

export function makeSlug(name: string): string {
  return slugify(name, { lower: true, strict: true, trim: true });
}

/** Best-effort de-slug for display when no `name` was saved.
 *  "world-generation" -> "World Generation" */
export function deSlug(slug: string): string {
  return slug
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** The label to show users for an entity, anywhere it's named. */
export function displayName(fm: Frontmatter): string {
  const name = fm.name as string | undefined;
  if (name && name.trim()) return name.trim();
  const id = fm.id as string | undefined;
  if (id) return deSlug(id);
  return '?';
}

export async function listEntities(subdir = ''): Promise<string[]> {
  const url = subdir ? `/api/data/_list/${subdir}` : '/api/data/_list';
  const r = await fetch(url);
  if (!r.ok) throw new Error(`list ${subdir}: ${r.status}`);
  const j = (await r.json()) as { files: string[] };
  return j.files;
}

export async function loadEntity(path: string): Promise<Entity | null> {
  const r = await fetch(`/api/data/${path}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`load ${path}: ${r.status}`);
  const raw = await r.text();
  return { path, ...parseEntity(raw) };
}

export async function saveEntity(entity: Entity): Promise<void> {
  const fm = { ...entity.frontmatter, updated: today() };
  if (!fm.created) fm.created = today();
  const body = serializeEntity(fm, entity.body);
  const r = await fetch(`/api/data/${entity.path}`, {
    method: 'PUT',
    headers: { 'content-type': 'text/plain' },
    body
  });
  if (!r.ok) throw new Error(`save ${entity.path}: ${r.status}`);
  entity.frontmatter = fm;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('entity:saved', { detail: entity.path }));
  }
}

export async function deleteEntity(path: string): Promise<void> {
  const r = await fetch(`/api/data/${path}`, { method: 'DELETE' });
  if (!r.ok) throw new Error(`delete ${path}: ${r.status}`);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('entity:deleted', { detail: path }));
  }
}

export async function loadGeojson(path = 'terrain.geojson'): Promise<GeoJSON.FeatureCollection> {
  const r = await fetch(`/api/data/${path}`);
  if (r.status === 404) {
    return { type: 'FeatureCollection', features: [] };
  }
  if (!r.ok) throw new Error(`load ${path}: ${r.status}`);
  return (await r.json()) as GeoJSON.FeatureCollection;
}

export async function saveGeojson(fc: GeoJSON.FeatureCollection, path = 'terrain.geojson'): Promise<void> {
  const r = await fetch(`/api/data/${path}`, {
    method: 'PUT',
    headers: { 'content-type': 'text/plain' },
    body: JSON.stringify(fc, null, 2)
  });
  if (!r.ok) throw new Error(`save ${path}: ${r.status}`);
}

export async function uploadAsset(path: string, blob: Blob): Promise<void> {
  const r = await fetch(`/assets/${path}`, {
    method: 'PUT',
    headers: { 'content-type': blob.type || 'application/octet-stream' },
    body: blob
  });
  if (!r.ok) throw new Error(`upload ${path}: ${r.status}`);
}

export async function loadConfig<T = unknown>(name: string): Promise<T> {
  const r = await fetch(`/api/config/${name}`);
  if (!r.ok) throw new Error(`config ${name}: ${r.status}`);
  return yaml.load(await r.text()) as T;
}

export async function saveConfig(name: string, data: unknown): Promise<void> {
  const text = yaml.dump(data, { schema: SCHEMA, noCompatMode: true, lineWidth: 100 });
  const r = await fetch(`/api/config/${name}`, {
    method: 'PUT',
    headers: { 'content-type': 'text/plain; charset=utf-8' },
    body: text
  });
  if (!r.ok) throw new Error(`save ${name}: ${r.status} ${await r.text()}`);
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}
