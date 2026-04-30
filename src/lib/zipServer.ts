// Server-side zip pack/unpack helpers. Used by /api/export and /api/import.
//
// Bun-side only — imports `node:fs/promises` and JSZip. The browser doesn't
// touch this file (it just uploads/downloads bytes via the API).
//
// Zip-slip protection: every extracted path is resolved against its target
// root and any path escaping the root is refused. Without this a malicious
// zip with `../../etc/passwd` entries could write arbitrary files.

import JSZip from "jszip";
import { join, resolve, relative, sep, dirname } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { readdir, readFile, writeFile, stat } from "node:fs/promises";

export interface PackOpts {
  /** Roots to include, keyed by archive prefix. e.g. { "data": "/abs/path/data" } */
  roots: Record<string, string>;
}

export async function packZip({ roots }: PackOpts): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [prefix, root] of Object.entries(roots)) {
    if (!existsSync(root)) continue;
    await addDir(zip, root, prefix);
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

async function addDir(zip: JSZip, root: string, prefix: string) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.name === ".gitkeep") continue;
    const abs = join(root, entry.name);
    const arcName = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await addDir(zip, abs, arcName);
    } else if (entry.isFile()) {
      const data = await readFile(abs);
      zip.file(arcName, data);
    }
  }
}

export interface ExtractResult {
  files: number;
  entities: number;     // data/*.md count
  configs: number;      // config/*.yaml count
  assets: number;       // assets/** count
  refused: string[];    // entries blocked by safety checks
}

export interface ExtractOpts {
  /** Map archive prefix → absolute target root. */
  roots: Record<string, string>;
}

/**
 * Unzip into the configured roots. Refuses any entry whose extracted path
 * escapes its target root, contains backslashes (zip-slip on Windows), or
 * is named `.gitkeep` (we keep our own marker).
 */
export async function extractZip(buf: ArrayBuffer | Uint8Array, { roots }: ExtractOpts): Promise<ExtractResult> {
  const zip = await JSZip.loadAsync(buf);
  const result: ExtractResult = { files: 0, entities: 0, configs: 0, assets: 0, refused: [] };

  for (const [arcPath, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    if (arcPath.endsWith(".gitkeep")) continue;

    // Reject any entry containing a backslash — zip files always use `/`,
    // and a `\` segment is a Windows-specific escape attempt.
    if (arcPath.includes("\\")) { result.refused.push(arcPath); continue; }

    // Find the matching root. Prefixes are first path segment.
    const slash = arcPath.indexOf("/");
    if (slash === -1) { result.refused.push(arcPath); continue; }
    const prefix = arcPath.slice(0, slash);
    const rest = arcPath.slice(slash + 1);
    const root = roots[prefix];
    if (!root) { result.refused.push(arcPath); continue; }

    const dest = resolve(root, rest);
    const rel = relative(root, dest);
    if (rel.startsWith("..") || rel.includes(`..${sep}`) || resolve(root, rel) !== dest) {
      result.refused.push(arcPath);
      continue;
    }

    const data = await entry.async("uint8array");
    const dir = dirname(dest);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    await writeFile(dest, data);
    result.files++;
    if (prefix === "data" && arcPath.endsWith(".md")) result.entities++;
    else if (prefix === "config" && arcPath.endsWith(".yaml")) result.configs++;
    else if (prefix === "assets") result.assets++;
  }
  return result;
}

/** Recursively copy a source directory into a destination directory. Used for
 *  the demo-campaign import path which works against an unzipped folder. */
export async function copyDir(src: string, dst: string): Promise<{ files: number }> {
  if (!existsSync(src)) return { files: 0 };
  let files = 0;
  if (!existsSync(dst)) mkdirSync(dst, { recursive: true });
  for (const entry of await readdir(src, { withFileTypes: true })) {
    if (entry.name === ".gitkeep") continue;
    const s = join(src, entry.name);
    const d = join(dst, entry.name);
    if (entry.isDirectory()) {
      const r = await copyDir(s, d);
      files += r.files;
    } else if (entry.isFile()) {
      const data = await readFile(s);
      const dir = dirname(d);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      await writeFile(d, data);
      files++;
    }
  }
  return { files };
}

/** Count files under a directory (for "is data/ empty" checks). */
export async function countFiles(root: string): Promise<number> {
  if (!existsSync(root)) return 0;
  let n = 0;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.name === ".gitkeep") continue;
    const abs = join(root, entry.name);
    if (entry.isDirectory()) n += await countFiles(abs);
    else if (entry.isFile()) n++;
  }
  return n;
}

/** Unused but exported for future tooling — read a file's size in bytes. */
export async function fileSize(path: string): Promise<number | null> {
  try { return (await stat(path)).size; } catch { return null; }
}
