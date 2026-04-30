// Tiny shared state for the side panel — Svelte 5 runes.

import type { Entity } from './entity';

interface SelectedState {
  entity: Entity | null;
}

export const selected: SelectedState = $state({ entity: null });

export function selectEntity(e: Entity | null) {
  selected.entity = e;
}
