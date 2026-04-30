// Shared per-frame flags for the features graph. Decoupled from the
// xyflow `nodes` array so the bind:nodes contract stays clean (xyflow
// rewrites positions during drag; we don't want to ride those updates
// alongside derived metadata that recomputes on different inputs).
//
// FeaturesTab writes these on render; FeatureNode reads them during draw.

export const graphFlags: {
  orphans: Set<string>;
  cycles: Set<string>;
  dimmed: Set<string>;
} = $state({
  orphans: new Set<string>(),
  cycles: new Set<string>(),
  dimmed: new Set<string>()
});
