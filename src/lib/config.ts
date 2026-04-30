import { loadConfig } from './entity';

export interface PinCategory {
  id: string;
  label: string;
  dir: string;
  color: string;
  icon: string;
  group?: string;
}

export interface TerrainBrush {
  id: string;
  label: string;
  color: string;
  fillOpacity: number;
  // Polyline brushes (rivers, roads). When unset the brush is a polygon.
  kind?: 'polygon' | 'polyline';
  width?: number;            // game units, polyline only
  meander?: boolean;         // polyline only — sine-noise wobble
  meander_amplitude?: number;
  meander_frequency?: number;
}

export interface MovementSpeed {
  id: string;
  label: string;
  mps: number;
  color: string;
}

// One row per scene_type the storyboard tab knows about. Driven by
// config/scene_types.yaml so users can add their own (Settings → Scene types).
// `id` is the slug written into scene frontmatter; `label` is the dropdown
// text; `emoji` shows on the card and chip; `color` drives the chip + border.
export interface SceneTypeDef {
  id: string;
  label: string;
  emoji: string;
  color: string;
}

export interface AppConfig {
  name: string;
  short_name: string;
  tagline: string;
}

export interface WorldConfig {
  size: number;
  unit: string;
  unit_symbol: string;
  bounds_label: string;
}

export interface MapConfig {
  filename: string;
  upload_target: string;
}

const DEFAULT_APP: AppConfig = {
  name: 'Campaign Planner',
  short_name: 'Planner',
  tagline: ''
};

const DEFAULT_WORLD: WorldConfig = {
  size: 12_000,
  unit: 'metre',
  unit_symbol: 'm',
  bounds_label: ''
};

const DEFAULT_MAP: MapConfig = {
  filename: 'regional.png',
  upload_target: 'regional.png'
};

let _app: AppConfig = { ...DEFAULT_APP };
let _world: WorldConfig = { ...DEFAULT_WORLD };
let _map: MapConfig = { ...DEFAULT_MAP };

let categoriesPromise: Promise<PinCategory[]> | null = null;
let terrainPromise: Promise<TerrainBrush[]> | null = null;
let speedsPromise: Promise<MovementSpeed[]> | null = null;
let sceneTypesPromise: Promise<SceneTypeDef[]> | null = null;

// Shipped fallback used when config/scene_types.yaml is missing or unreadable.
// Same five types we hardcoded before adding the editor — keeps a brand-new
// install from booting into a board with an empty dropdown.
const DEFAULT_SCENE_TYPES: SceneTypeDef[] = [
  { id: 'combat',    label: 'Combat',    emoji: '⚔️', color: '#cf4040' },
  { id: 'social',    label: 'Social',    emoji: '💬', color: '#5b8def' },
  { id: 'discovery', label: 'Discovery', emoji: '🔍', color: '#7d7d86' },
  { id: 'travel',    label: 'Travel',    emoji: '🚶', color: '#79d090' },
  { id: 'boss',      label: 'Boss',      emoji: '👑', color: '#d4af37' }
];

export function getCategories(): Promise<PinCategory[]> {
  if (!categoriesPromise) {
    categoriesPromise = loadConfig<{ categories: PinCategory[] }>('categories.yaml')
      .then(c => c.categories);
  }
  return categoriesPromise;
}

export function getTerrainBrushes(): Promise<TerrainBrush[]> {
  if (!terrainPromise) {
    terrainPromise = loadConfig<{ brushes: TerrainBrush[] }>('terrain.yaml')
      .then(c => c.brushes);
  }
  return terrainPromise;
}

export function getMovementSpeeds(): Promise<MovementSpeed[]> {
  if (!speedsPromise) {
    speedsPromise = loadConfig<{ speeds: MovementSpeed[] }>('movement.yaml')
      .then(c => c.speeds);
  }
  return speedsPromise;
}

export function getSceneTypes(): Promise<SceneTypeDef[]> {
  if (!sceneTypesPromise) {
    sceneTypesPromise = loadConfig<{ scene_types: SceneTypeDef[] }>('scene_types.yaml')
      .then((c) => {
        const list = (c?.scene_types ?? []).filter(
          (t) => t && typeof t.id === 'string' && t.id.trim()
        );
        return list.length > 0 ? list : DEFAULT_SCENE_TYPES;
      })
      .catch((e) => {
        // First-run users (or anyone without scene_types.yaml on disk yet)
        // get the shipped defaults, not a broken empty board.
        console.warn('scene_types.yaml unavailable, using defaults:', (e as Error).message);
        return DEFAULT_SCENE_TYPES;
      });
  }
  return sceneTypesPromise;
}

export function appConfig(): AppConfig { return _app; }
export function worldConfig(): WorldConfig { return _world; }
export function mapConfig(): MapConfig { return _map; }

async function loadOrFallback<T extends object>(
  name: string,
  key: string,
  fallback: T
): Promise<T> {
  try {
    const raw = await loadConfig<Record<string, T>>(name);
    const slice = (raw as Record<string, unknown>)[key];
    if (slice && typeof slice === 'object') {
      return { ...fallback, ...(slice as T) };
    }
    return fallback;
  } catch (e) {
    // Missing file is fine — first-run users may not have created it yet.
    console.warn(`config ${name} unavailable, using defaults:`, (e as Error).message);
    return fallback;
  }
}

export async function initApp(): Promise<void> {
  _app = await loadOrFallback<AppConfig>('app.yaml', 'app', DEFAULT_APP);
  document.title = _app.name;
}

export async function initWorldConfig(): Promise<void> {
  _world = await loadOrFallback<WorldConfig>('world.yaml', 'world', DEFAULT_WORLD);
}

export async function initMapConfig(): Promise<void> {
  _map = await loadOrFallback<MapConfig>('map.yaml', 'map', DEFAULT_MAP);
}

/** Drop all cached promises so the next get* call re-fetches. Used by the
 * Settings panel after writes. */
export function invalidateConfigCaches(): void {
  categoriesPromise = null;
  terrainPromise = null;
  speedsPromise = null;
  sceneTypesPromise = null;
}
