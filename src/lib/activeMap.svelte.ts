// Active map context. The Map tab can show one map at a time; this module
// is the source of truth for which one. Components that need to react to
// map changes import `activeMap` and read its fields directly.
//
// Persistence: the chosen map id is saved to localStorage so reloads land
// the user back on the same map. If that id no longer exists (the map was
// deleted, or this is a fresh install), we fall back to the first map in
// the list, or — if there are no maps — null.

import { loadEntity, parseEntity, saveEntity } from './entity';

export interface MapEntity {
  id: string;
  name: string;
  image: string;          // filename under assets/maps/
  size: number;           // game units per side, square
  unit: string;
  unit_symbol: string;
  parent_pin: string | null;
  parent_map: string | null;
}

const DEFAULT: MapEntity = {
  id: 'world',
  name: 'World Map',
  image: 'regional.png',
  size: 12_000,
  unit: 'metre',
  unit_symbol: 'm',
  parent_pin: null,
  parent_map: null
};

// $state object so Svelte components reading fields get reactive updates.
export const activeMap: MapEntity = $state({ ...DEFAULT });

let availableMaps: MapEntity[] = $state.raw([]);

const STORAGE_KEY = 'campaign-planner.activeMap';

export function getAvailableMaps(): MapEntity[] {
  return availableMaps;
}

/** Apply a fully-parsed map entity to the live state in place so $state
 *  reactivity propagates. Returns false if the input is null. */
function applyMap(m: MapEntity | null): boolean {
  if (!m) return false;
  activeMap.id = m.id;
  activeMap.name = m.name;
  activeMap.image = m.image;
  activeMap.size = m.size;
  activeMap.unit = m.unit;
  activeMap.unit_symbol = m.unit_symbol;
  activeMap.parent_pin = m.parent_pin;
  activeMap.parent_map = m.parent_map;
  try { localStorage.setItem(STORAGE_KEY, m.id); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('map:changed'));
  return true;
}

function frontmatterToMap(fm: Record<string, unknown>, fallbackId: string): MapEntity {
  return {
    id: (fm.id as string) ?? fallbackId,
    name: (fm.name as string) ?? fallbackId,
    image: (fm.image as string) ?? DEFAULT.image,
    size: typeof fm.size === 'number' ? fm.size : DEFAULT.size,
    unit: (fm.unit as string) ?? DEFAULT.unit,
    unit_symbol: (fm.unit_symbol as string) ?? DEFAULT.unit_symbol,
    parent_pin: (fm.parent_pin as string | null) ?? null,
    parent_map: (fm.parent_map as string | null) ?? null
  };
}

/** Fetch /api/maps and refresh the available list. Returns the list. */
export async function refreshMapsList(): Promise<MapEntity[]> {
  try {
    const r = await fetch('/api/maps');
    if (!r.ok) throw new Error(`maps ${r.status}`);
    const j = (await r.json()) as { maps: Array<Record<string, unknown> & { id: string }> };
    availableMaps = j.maps.map((m) => frontmatterToMap(m, m.id));
  } catch (e) {
    console.warn('refreshMapsList failed:', (e as Error).message);
    availableMaps = [];
  }
  return availableMaps;
}

/** Set the active map by id. Loads the map .md fresh from disk. */
export async function setActiveMap(id: string): Promise<boolean> {
  const path = `maps/${id}.md`;
  const ent = await loadEntity(path);
  if (!ent) {
    console.warn(`setActiveMap: ${path} not found`);
    return false;
  }
  return applyMap(frontmatterToMap(ent.frontmatter, id));
}

/** Initialise on app boot. Loads the maps list, picks the persisted/default
 *  map if any. Returns true if a map was activated, false if there are none
 *  yet (empty install — the user needs to create one in Settings → Maps). */
export async function initActiveMap(): Promise<boolean> {
  const maps = await refreshMapsList();
  if (maps.length === 0) return false;

  const persisted = (() => {
    try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
  })();
  const pick: MapEntity | undefined =
    (persisted ? maps.find((m) => m.id === persisted) : undefined) ??
    maps.find((m) => m.parent_pin === null) ??
    maps[0];
  return applyMap(pick ?? null);
}

/** Persist the current activeMap fields back to data/maps/<id>.md. Used by
 *  the Settings → Maps editor when fields change. */
export async function saveActiveMap(): Promise<void> {
  const path = `maps/${activeMap.id}.md`;
  const ent = (await loadEntity(path)) ?? {
    path,
    frontmatter: { type: 'map' },
    body: ''
  };
  ent.frontmatter = {
    ...ent.frontmatter,
    id: activeMap.id,
    type: 'map',
    name: activeMap.name,
    image: activeMap.image,
    size: activeMap.size,
    unit: activeMap.unit,
    unit_symbol: activeMap.unit_symbol,
    parent_pin: activeMap.parent_pin,
    parent_map: activeMap.parent_map
  };
  await saveEntity(ent);
  // Pick up any name/parent changes in the cached list.
  await refreshMapsList();
}

/** Path to the geojson terrain for the active map. */
export function activeTerrainPath(): string {
  return `terrain/${activeMap.id}.geojson`;
}
