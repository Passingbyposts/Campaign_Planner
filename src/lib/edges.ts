// Typed feature-graph edges. Stored as separate buckets in frontmatter so
// each kind is grep-able and easy to read in raw markdown. `related` is the
// pre-existing catch-all and stays as the default kind for fresh connects.

import type { Frontmatter } from './entity';

export type EdgeKind = 'depends_on' | 'blocks' | 'extends' | 'conflicts_with' | 'related';

export const EDGE_KINDS: EdgeKind[] = [
  'depends_on',
  'blocks',
  'extends',
  'conflicts_with',
  'related'
];

export interface EdgeKindStyle {
  color: string;
  label: string;       // human label shown in pickers and edge labels
  short: string;       // compact label rendered on the edge itself
  dasharray?: string;  // SVG stroke-dasharray; undefined = solid
  layered: boolean;    // contributes to dependency layering for auto-layout
}

export const EDGE_STYLE: Record<EdgeKind, EdgeKindStyle> = {
  depends_on:     { color: '#d4af37', label: 'depends on',     short: 'depends',  layered: true },
  blocks:         { color: '#cf4040', label: 'blocks',          short: 'blocks',   dasharray: '8 4', layered: false },
  extends:        { color: '#3aaf55', label: 'extends',         short: 'extends',  dasharray: '4 3', layered: false },
  conflicts_with: { color: '#cf8b40', label: 'conflicts with',  short: 'conflicts',dasharray: '2 4', layered: false },
  related:        { color: '#7a7a86', label: 'related',         short: 'related',  layered: false }
};

/** Read a bucket array from frontmatter, returning a fresh string[]. */
export function getBucket(fm: Frontmatter, kind: EdgeKind): string[] {
  const v = (fm as Record<string, unknown>)[kind];
  return Array.isArray(v) ? (v as string[]).slice() : [];
}

/** Write a bucket array (or remove the key when empty, except `related`
 *  which is kept for stability since it pre-existed). */
export function setBucket(fm: Frontmatter, kind: EdgeKind, refs: string[]): void {
  const m = fm as Record<string, unknown>;
  if (refs.length === 0 && kind !== 'related') {
    delete m[kind];
  } else {
    m[kind] = refs;
  }
}

/** Find which bucket already holds a given ref on this entity, or null. */
export function findKindFor(fm: Frontmatter, ref: string): EdgeKind | null {
  for (const k of EDGE_KINDS) {
    if (getBucket(fm, k).includes(ref)) return k;
  }
  return null;
}

/** Move a ref from its current bucket (if any) into `to`. No-op if already
 *  in `to`. Returns true if anything changed. */
export function setRefKind(fm: Frontmatter, ref: string, to: EdgeKind): boolean {
  const current = findKindFor(fm, ref);
  if (current === to) return false;
  if (current) {
    setBucket(fm, current, getBucket(fm, current).filter((r) => r !== ref));
  }
  const next = getBucket(fm, to);
  if (!next.includes(ref)) {
    next.push(ref);
    setBucket(fm, to, next);
  }
  return true;
}

/** Remove a ref from whichever bucket holds it. Returns true if changed. */
export function removeRef(fm: Frontmatter, ref: string): boolean {
  const k = findKindFor(fm, ref);
  if (!k) return false;
  setBucket(fm, k, getBucket(fm, k).filter((r) => r !== ref));
  return true;
}
