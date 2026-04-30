#!/usr/bin/env bun
// Rescale every entity's `coords:` and every terrain.geojson coordinate pair
// by a uniform factor. Used when WORLD_SIZE changes — pins keep their visual
// position on the backdrop but their numeric coords map to the new world size.
//
// Usage:  bun run scripts/rescale-coords.ts <factor>
// Example: bun run scripts/rescale-coords.ts 0.24    # 50000 -> 12000
//
// Idempotent it is NOT — running twice multiplies twice. Verify the diff
// before committing.

import { resolve, join, sep } from "node:path";
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import yaml from "js-yaml";

const factor = parseFloat(process.argv[2] ?? "");
if (!isFinite(factor) || factor <= 0) {
  console.error("Usage: bun run scripts/rescale-coords.ts <factor>");
  console.error("  factor must be a positive number (e.g. 0.24 for 50k -> 12k)");
  process.exit(1);
}

const ROOT = resolve(import.meta.dir, "..");
const DATA = join(ROOT, "data");
const FM_RE = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/;

console.log(`rescaling all coords by ${factor}\n`);

let mdHits = 0;
let geoHits = 0;

// --- markdown frontmatter coords ---

async function listMd(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listMd(full)));
    else if (entry.name.endsWith(".md")) out.push(full);
  }
  return out;
}

function rescaleCoords(c: unknown): unknown {
  if (Array.isArray(c) && c.length === 2 && typeof c[0] === "number" && typeof c[1] === "number") {
    return [Math.round(c[0] * factor), Math.round(c[1] * factor)];
  }
  return c;
}

for (const file of await listMd(DATA)) {
  const raw = await readFile(file, "utf8");
  const m = raw.match(FM_RE);
  if (!m) continue;
  const fm = (yaml.load(m[1], { schema: yaml.CORE_SCHEMA }) ?? {}) as Record<string, unknown>;
  if (!("coords" in fm)) continue;
  const before = JSON.stringify(fm.coords);
  fm.coords = rescaleCoords(fm.coords);
  const after = JSON.stringify(fm.coords);
  if (before === after) continue;
  const newFm = yaml.dump(fm, {
    lineWidth: 100,
    noRefs: true,
    noCompatMode: true,
    sortKeys: false,
    quotingType: '"',
    schema: yaml.CORE_SCHEMA
  });
  const out = `---\n${newFm}---\n\n${(m[2] ?? "").replace(/^\s+/, "")}`;
  await writeFile(file, out, "utf8");
  console.log(`  md  ${file.replace(ROOT + sep, "").replaceAll(sep, "/")}: ${before} -> ${after}`);
  mdHits++;
}

// --- terrain.geojson ---

const terrainPath = join(DATA, "terrain.geojson");
if (existsSync(terrainPath)) {
  const fc = JSON.parse(await readFile(terrainPath, "utf8")) as GeoJSON.FeatureCollection;
  let scaled = 0;
  function scaleArr(arr: unknown[]): void {
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (Array.isArray(v)) {
        if (v.length === 2 && typeof v[0] === "number" && typeof v[1] === "number") {
          v[0] = Math.round((v[0] as number) * factor);
          v[1] = Math.round((v[1] as number) * factor);
          scaled++;
        } else {
          scaleArr(v);
        }
      }
    }
  }
  for (const f of fc.features) {
    const g = f.geometry as { coordinates?: unknown };
    if (Array.isArray(g.coordinates)) scaleArr(g.coordinates);
  }
  await writeFile(terrainPath, JSON.stringify(fc, null, 2), "utf8");
  console.log(`  geo ${terrainPath.replace(ROOT + sep, "").replaceAll(sep, "/")}: ${scaled} coordinate pairs scaled`);
  geoHits = scaled;
}

console.log(`\ndone. ${mdHits} markdown files updated, ${geoHits} geojson coords scaled.`);
