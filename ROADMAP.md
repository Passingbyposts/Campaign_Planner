# Roadmap

Campaign Planner ships at v0.1.0 with the core map + features + characters
workflow, a configurable Settings panel, and import/export. The list below
is on deck for later releases — open an issue if you want to bump priority
or contribute.

## v0.2 — editor depth

- **Markdown preview** in the side panel (currently raw textarea only)
- **Undo / redo** for entity edits and map changes
- **Editable rivers / roads after placement** — drag spine vertices, re-meander
- **Custom icons per pin type** — SVG upload, falls back to colour swatch
- **Per-biome speed multipliers** for the ruler
- **Calendar tab** — folders exist (`data/calendar/`), no UI yet
- **Lore tab** — same: folder ready, UI pending
- **Decisions / Canon tabs** — ADR and locked-fact browsers
- **Zoom-aware polyline widths** so rivers stay visually consistent across zooms

## v0.3 — collaboration & sharing

- **Multi-pin search across tabs** — cross-link pins, features, characters
- **Shareable read-only export** — static HTML viewer for players
- **Game-day mode** — fog-of-war overlay, hide unrevealed pins
- **Cloud sync option** — local-first stays default; opt-in remote backup

## Maybes

- Hex-grid overlay snapped to a configurable hex size
- Draw fog-of-war regions (a third polygon kind)
- Bulk import of pins from CSV / JSON
- AI-assist: feed an entity to a local LLM for "what's next?" suggestions
- Mobile UX (current target is desktop only)

## Explicit non-goals

- **Cloud-first storage.** The pitch is "your campaign lives on disk you
  can back up however you like." Optional sync is fine; mandatory sync is not.
- **A combat tracker / VTT.** That's a different product.
- **Real-time multi-user editing.** Local-first conflicts hard with this.
