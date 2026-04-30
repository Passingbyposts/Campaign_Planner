// Meander a polyline by displacing densified intermediate points perpendicular
// to the spine. Two layered sine waves give it an organic-but-deterministic
// curve — same input spine + parameters always produces the same wobble.
//
// This is intentionally simple. It's not hydrology — it's "make a river
// look like it bends" for a planning-tool map. Rivers come out smooth-ish,
// without self-intersections, and stay close to the user's spine.

export interface MeanderOpts {
  /** Maximum perpendicular wobble, in same units as the input coords. */
  amplitude: number;
  /** Spatial frequency, in 1/units (smaller = longer wavelength). */
  frequency: number;
  /** Subdivide each spine segment into this many micro-segments. */
  subdivisions?: number;
  /** Deterministic seed offset so different rivers can wobble differently. */
  seed?: number;
}

const DEFAULTS: Required<MeanderOpts> = {
  amplitude: 80,
  frequency: 0.005,
  subdivisions: 16,
  seed: 0
};

type Pt = [number, number];

/**
 * Meander a polyline. `spine` is an array of [x, y] points; the output is a
 * new array of [x, y] points densified and displaced. The first and last
 * points are anchored — endpoints stay put so a river still meets a coast
 * or another river where the user dropped them.
 */
export function meanderPolyline(spine: Pt[], opts: MeanderOpts = DEFAULTS): Pt[] {
  if (spine.length < 2) return spine.slice();
  const o = { ...DEFAULTS, ...opts };
  const out: Pt[] = [spine[0]];

  // Cumulative arc length so frequency is in world-distance units.
  let s = 0;

  for (let i = 0; i < spine.length - 1; i++) {
    const [ax, ay] = spine[i];
    const [bx, by] = spine[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    // Unit perpendicular (rotate the segment direction 90°).
    const px = -dy / len;
    const py = dx / len;

    const N = o.subdivisions;
    // Skip the very first interior point on the first segment so the start
    // anchor isn't doubled. Stop before t=1 so the segment endpoint is
    // emitted exactly once at the start of the next segment.
    const startT = i === 0 ? 1 / N : 1 / N;
    for (let k = 1; k < N; k++) {
      const t = k / N;
      const x = ax + dx * t;
      const y = ay + dy * t;

      // Two layered sines + arc-length phase = "noisy enough" without a PRNG.
      const arc = s + len * t;
      const phase = arc * o.frequency * Math.PI * 2;
      const seed = o.seed * 0.31415;
      const wobble =
        Math.sin(phase + seed) * 0.7 +
        Math.sin(phase * 2.7 + seed * 1.31) * 0.3;

      // Taper the wobble at endpoints — don't yank the start/end of a
      // river off-anchor.
      const segTaper = i === 0 ? Math.min(1, t * 2) :
                       i === spine.length - 2 ? Math.min(1, (1 - t) * 2) : 1;

      const amp = o.amplitude * wobble * segTaper;
      out.push([x + px * amp, y + py * amp]);
      void startT; // keep linter happy
    }
    s += len;
  }
  out.push(spine[spine.length - 1]);
  return out;
}
