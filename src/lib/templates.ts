// Per-entity-type body templates. Used when a new entity is created so the
// shape stays consistent across the corpus.
//
// EntityType is intentionally `string` so user-defined pin types (added via
// config/categories.yaml or the Settings UI) work without code changes. The
// KNOWN_TYPES list documents the built-ins and gives editors autocomplete via
// the `& {}` trick — see https://devblogs.microsoft.com/typescript/announcing-typescript-4-2-rc/#smarter-type-alias-preservation

export type KnownEntityType =
  | 'map' | 'scene'
  | 'feature' | 'character'
  | 'city' | 'town' | 'village' | 'dwelling'
  | 'dungeon' | 'cave' | 'ruin' | 'stronghold'
  | 'underealm_entrance'
  | 'outpost' | 'camp' | 'house' | 'port' | 'bridge' | 'landmark' | 'shrine'
  | 'settlement' | 'rift' | 'poi'
  | 'region' | 'faction' | 'lore' | 'decision' | 'canon' | 'calendar';

export type EntityType = KnownEntityType | (string & {});

export interface TemplateInfo {
  /** Default folder under data/ */
  dir: string;
  /** Initial body markdown */
  body: (name: string) => string;
  /** Default frontmatter additions beyond id/type/status/created/updated */
  frontmatter?: Record<string, unknown>;
}

const settlementTpl = (name: string) => `# ${name}

## Overview
_What this place is, who's in charge, why it matters._

## Population & factions
_Rough population tier. Dominant + minor factions._

## Notable NPCs
_Link with [[character:slug]]._

## Quests / hooks
_Story threads anchored here._

## Open questions
`;

const dungeonTpl = (name: string) => `# ${name}

## Premise
_What's down there and why a player would go in._

## Layout sketch
_Cells / encounters / progression._

## Boss / climax
_The thing the player fights or finds._

## Loot / unlocks
_What they walk out with._

## Open questions
`;

const poiTpl = (name: string) => `# ${name}

## What it is
_One paragraph._

## Why the player notices it
`;

const featureTpl = (name: string) => `# ${name}

## Problem
_What player or modder pain this addresses. Skyrim parity reference if any._

## Approach
_How the engine solves it. Architectural sketch._

## Inputs / data shape
_What this feature consumes. Frontmatter / serialized form / runtime contract._

## Edge cases
_What can go wrong and how we degrade._

## Open questions
_Things blocking a final design._

## Links
_Cross-refs to other features / ADRs / canon._
`;

const characterTpl = (name: string) => `# ${name}

## Role
_ally / antagonist / questgiver / merchant / etc._

## Appearance
_Visual marker for the player + reference notes._

## Voice & mannerisms
_How they talk, speech tics, vocabulary band._

## Story role
_Where they appear in the game, what they advance, who they oppose._

## Relationships
_Link with [[character:slug]]._

## Open questions
`;

const factionTpl = (name: string) => `# ${name}

## Identity
_Who they are, what they want, what they oppose._

## Membership
_Who joins, who's already in, who's barred._

## Stance toward
_Other factions: ally / rival / neutral / hostile._

## Player interactions
_Quests, gates, reputation effects._

## Open questions
`;

const regionTpl = (name: string) => `# ${name}

## Geography
_Climate, biome, scale, key landmarks._

## Sovereignty
_Which faction(s) claim it. Borders contested?_

## Notable settlements
_Link with [[settlement:slug]]._

## Travel & access
_Roads, rivers, passes, hazards._

## Open questions
`;

const loreTpl = (name: string) => `# ${name}

_One self-contained snippet of world fact. Cite source if drawn from the bible._

## Why it matters in the game
_Mechanical or narrative leverage._
`;

const decisionTpl = (name: string) => `# ${name}

## Status
_proposed | locked | superseded → ADR-NNNN_

## Context
_What forces the decision. Constraints. Prior art._

## Options considered
- **Option A:** ...
- **Option B:** ...
- **Option C:** ...

## Decision
_What we picked and why._

## Consequences
_What this enables, what it forecloses, what it costs._

## Links
`;

const canonTpl = (name: string) => `# ${name}

## What's locked
_The canonical fact in one sentence._

## Why
_The reasoning / source decision (link ADR if any)._

## Implications
_Where this constrains design downstream._
`;

const calendarTpl = (name: string) => `# ${name}

## Event
_What happened._

## When (in-world)
_GS year + season if known._

## When (real-world)
_When the design decision was made._

## Significance
`;

const mapTpl = (name: string) => `# ${name}

_What this map covers — geographic scope, time period, scale of detail._
`;

// Scene = one beat on the storyboard. The fixed headings (Setup / Beats /
// Outcomes / Open questions) keep the corpus consistent so an LLM reading
// data/scenes/*.md can extract structure without parsing freeform prose.
const sceneTpl = (name: string) => `# ${name}

## Setup
_Where the party is coming from, what they know, the immediate trigger._

## Beats
- _Beat 1_
- _Beat 2_
- _Beat 3_

## Outcomes
_What the party walks out with. Use the Storyboard tab's leads_to / branches_to
arrows for navigation; describe what each path means here._

## Open questions
`;

export const TEMPLATES: Record<string, TemplateInfo> = {
  // Settlement family — settlements with population/factions/NPCs/quests.
  city:       { dir: 'locations', body: settlementTpl },
  town:       { dir: 'locations', body: settlementTpl },
  village:    { dir: 'locations', body: settlementTpl },
  dwelling:   { dir: 'locations', body: settlementTpl },
  stronghold: { dir: 'locations', body: settlementTpl },
  outpost:    { dir: 'locations', body: settlementTpl },
  camp:       { dir: 'locations', body: settlementTpl },
  port:       { dir: 'locations', body: settlementTpl },

  // Dungeon-shaped — premise, layout, boss, loot.
  dungeon:    { dir: 'locations', body: dungeonTpl },
  cave:       { dir: 'locations', body: dungeonTpl },
  ruin:       { dir: 'locations', body: dungeonTpl },

  // Compact POIs — what it is + why the player notices.
  house:      { dir: 'locations', body: poiTpl },
  bridge:     { dir: 'locations', body: poiTpl },
  landmark:   { dir: 'locations', body: poiTpl },
  shrine:     { dir: 'locations', body: poiTpl },
  underealm_entrance: { dir: 'locations', body: poiTpl },

  // Legacy aliases — still resolve so historic saves don't break.
  settlement: { dir: 'locations', body: settlementTpl },
  rift:       { dir: 'locations', body: poiTpl },
  poi:        { dir: 'locations', body: poiTpl },

  // Non-pin entities.
  feature:    { dir: 'features',  body: featureTpl },
  character:  { dir: 'characters', body: characterTpl },
  faction:    { dir: 'factions',  body: factionTpl },
  region:     { dir: 'regions',   body: regionTpl },
  lore:       { dir: 'lore',      body: loreTpl },
  decision:   { dir: 'decisions', body: decisionTpl, frontmatter: { decision_status: 'proposed' } },
  canon:      { dir: 'canon',     body: canonTpl },
  calendar:   { dir: 'calendar',  body: calendarTpl },
  map:        { dir: 'maps',      body: mapTpl },
  scene:      {
    dir: 'scenes',
    body: sceneTpl,
    frontmatter: {
      scene_type: 'discovery',
      summary: '',
      leads_to: [],
      branches_to: [],
      locations: [],
      npcs: [],
      features: []
    }
  }
};

// Generic fallback for user-defined types (added via config/categories.yaml).
// `dir: 'locations'` is the right default for new pins — the Map tab is the
// only place that creates entities with custom types. Non-pin entities have
// to be in TEMPLATES with an explicit dir.
const genericTpl = (name: string) => `# ${name}

## Overview
_What this is, in one paragraph._

## Notes
`;

const FALLBACK: TemplateInfo = { dir: 'locations', body: genericTpl };

export function templateFor(type: EntityType): TemplateInfo {
  return TEMPLATES[type as string] ?? FALLBACK;
}
