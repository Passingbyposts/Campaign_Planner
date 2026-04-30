---
id: travel-system
name: Travel system
type: feature
status: drafted
tags: [movement, ruler]
color: "#3a8fb7"
---

# Travel system

## Problem
Players need a sense of distance and time. A ruler tells them "this trip is 8 km" but doesn't tell them what that means in play.

## Approach
Pair the ruler with the speed table from `config/movement.yaml`. Hovering a measured line shows walk / run / horse times. GM uses these to decide how many days a journey takes and what fits in between rests.

## Inputs / data shape
- Ruler points (player input)
- Movement speeds (config/movement.yaml)
- World scale (config/world.yaml)

## Edge cases
- Cross-terrain travel: assume modal speeds, no per-tile cost in v1
- Mounted travel through forest: not modelled — GM call

## Open questions
Should we add per-biome speed multipliers?

## Links
[[location:riverhold]] is the canonical journey origin for distance examples.
