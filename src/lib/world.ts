// World coordinate system. With multi-map (v0.2+), the size and units come
// from the *active* map (data/maps/<id>.md), not from a single global config.
// `config/world.yaml` is now just the default for *new* maps the user creates
// from scratch — it doesn't drive what's currently rendered.
//
// All entity coords are stored in game units. The PNG backdrop is fitted to
// the active map's bounds — Leaflet stretches it automatically.

import L from 'leaflet';
import { initWorldConfig, worldConfig } from './config';
import { activeMap, initActiveMap } from './activeMap.svelte';

// Live bindings re-assigned on `map:changed`. Defaults are sensible until
// the first map loads.
export let WORLD_SIZE = 12_000;
export let WORLD_UNIT = 'metre';
export let WORLD_UNIT_SYMBOL = 'm';
export let WORLD_BOUNDS_LABEL = '';

export const CRS = L.CRS.Simple;

// [[topY, leftX], [bottomY, rightX]]
export let WORLD_BOUNDS: L.LatLngBoundsExpression = [
  [0, 0],
  [WORLD_SIZE, WORLD_SIZE]
];

// Exported so consumers (MapTab) can call this synchronously at the start
// of their own `map:changed` handler. Relying purely on listener registration
// order is fragile under HMR — making the sync explicit guarantees that
// WORLD_BOUNDS / WORLD_SIZE / WORLD_UNIT_SYMBOL are fresh by the time the
// caller reads them.
export function syncFromActiveMap() {
  if (typeof activeMap.size === 'number' && activeMap.size > 0) {
    WORLD_SIZE = activeMap.size;
    WORLD_BOUNDS = [[0, 0], [activeMap.size, activeMap.size]];
  }
  if (activeMap.unit) WORLD_UNIT = activeMap.unit;
  if (activeMap.unit_symbol) WORLD_UNIT_SYMBOL = activeMap.unit_symbol;
}

export async function initWorld(): Promise<void> {
  // Load the global default-world config first — used as defaults when the
  // user creates a brand-new map with no `size` set.
  await initWorldConfig();
  void worldConfig();
  // Then load the active map (if any). With no maps in data/maps/ this is a
  // no-op and we keep the defaults until the user creates the first map.
  await initActiveMap();
  syncFromActiveMap();
  // Re-sync whenever the user switches maps.
  if (typeof window !== 'undefined') {
    window.addEventListener('map:changed', syncFromActiveMap);
  }
}

export function toLatLng(coords: [number, number]): L.LatLngTuple {
  // entity stores [x, y]; Leaflet wants [lat=y, lng=x]
  const [x, y] = coords;
  return [y, x];
}

export function fromLatLng(ll: L.LatLng): [number, number] {
  return [Math.round(ll.lng), Math.round(ll.lat)];
}

export function fmtCoords(c: [number, number]): string {
  return `${c[0].toLocaleString()}, ${c[1].toLocaleString()}`;
}
