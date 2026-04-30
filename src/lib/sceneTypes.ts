// Scene-type metadata is now config-driven (config/scene_types.yaml +
// the Settings → Scene types editor). This file just re-exports the
// shape from config.ts and a small helper that turns a list into an
// id-keyed lookup so SceneNode can do an O(1) meta lookup per render.

import type { SceneTypeDef } from './config';
export type { SceneTypeDef } from './config';

export type SceneTypeMetaMap = Record<string, SceneTypeDef>;

/** Build an id → def map from a list. Unknown ids fall back to a neutral
 *  grey "unknown" def at lookup time so a deleted scene_type doesn't crash
 *  the storyboard board. */
export function buildSceneTypeMap(list: SceneTypeDef[]): SceneTypeMetaMap {
  const out: SceneTypeMetaMap = {};
  for (const t of list) {
    if (t && typeof t.id === 'string') out[t.id] = t;
  }
  return out;
}

/** Resolve meta for a scene_type id, with a defensive fallback for ids that
 *  no longer exist in config (renamed / removed by the user). */
export function sceneTypeMeta(map: SceneTypeMetaMap, id: string): SceneTypeDef {
  return map[id] ?? { id, label: id || 'unknown', emoji: '•', color: '#7d7d86' };
}
