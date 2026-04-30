// Bun HTTP server: reads/writes the data/ and assets/ folders.
// All paths are validated to stay inside the planner root — no escape via ".." segments.

import { resolve, join, relative, sep, dirname, extname } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { readdir, readFile, writeFile, unlink, stat } from "node:fs/promises";
import yaml from "js-yaml";
import { packZip, extractZip, copyDir, countFiles } from "./lib/zipServer";

const ROOT = resolve(import.meta.dir, "..");
const DATA = join(ROOT, "data");
const ASSETS = join(ROOT, "assets");
const CONFIG = join(ROOT, "config");
const SAMPLES = join(ROOT, "samples");
const PORT = 5174;

// --- helpers ---

function safeJoin(base: string, ...parts: string[]): string | null {
  const candidate = resolve(base, ...parts);
  const rel = relative(base, candidate);
  if (rel.startsWith("..") || rel.includes(`..${sep}`) || resolve(base, rel) !== candidate) {
    return null;
  }
  return candidate;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" }
  });
}

function err(message: string, status = 400): Response {
  return json({ error: message }, status);
}

async function ensureDir(path: string) {
  if (!existsSync(path)) mkdirSync(path, { recursive: true });
}

async function listDir(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const nested = await listDir(join(dir, entry.name));
      for (const n of nested) out.push(`${entry.name}/${n}`);
    } else {
      out.push(entry.name);
    }
  }
  return out;
}

// --- routes ---

async function handleData(req: Request, url: URL): Promise<Response> {
  // Path layout: /api/data/<type>/<slug>.md  OR  /api/data/<file>.geojson
  const subpath = url.pathname.replace(/^\/api\/data\/?/, "");

  // List endpoint
  if (subpath === "" || subpath === "_list") {
    const files = await listDir(DATA);
    return json({ files });
  }

  if (subpath.startsWith("_list/")) {
    const sub = subpath.slice("_list/".length);
    const dir = safeJoin(DATA, sub);
    if (!dir) return err("invalid path", 400);
    const files = await listDir(dir);
    return json({ files });
  }

  const target = safeJoin(DATA, subpath);
  if (!target) return err("invalid path", 400);

  if (req.method === "GET") {
    if (!existsSync(target)) return err("not found", 404);
    const content = await readFile(target, "utf8");
    return new Response(content, { headers: { "content-type": "text/plain; charset=utf-8" } });
  }

  if (req.method === "PUT") {
    const body = await req.text();
    await ensureDir(dirname(target));
    await writeFile(target, body, "utf8");
    return json({ ok: true, path: relative(ROOT, target).replaceAll(sep, "/") });
  }

  if (req.method === "DELETE") {
    if (existsSync(target)) await unlink(target);
    return json({ ok: true });
  }

  return err("method not allowed", 405);
}

async function handleAsset(req: Request, url: URL): Promise<Response> {
  const subpath = url.pathname.replace(/^\/assets\/?/, "");
  const target = safeJoin(ASSETS, subpath);
  if (!target) return err("invalid path", 400);

  if (req.method === "GET" || req.method === "HEAD") {
    if (!existsSync(target)) return err("not found", 404);
    if (req.method === "HEAD") {
      const st = await stat(target);
      return new Response(null, {
        status: 200,
        headers: { "content-length": String(st.size) }
      });
    }
    const file = Bun.file(target);
    return new Response(file);
  }

  if (req.method === "PUT" || req.method === "POST") {
    const buf = new Uint8Array(await req.arrayBuffer());
    await ensureDir(dirname(target));
    await Bun.write(target, buf);
    return json({ ok: true, path: `assets/${subpath.replaceAll(sep, "/")}` });
  }

  if (req.method === "DELETE") {
    if (existsSync(target)) await unlink(target);
    return json({ ok: true });
  }

  return err("method not allowed", 405);
}

async function handleConfig(req: Request, url: URL): Promise<Response> {
  const subpath = url.pathname.replace(/^\/api\/config\/?/, "");
  const target = safeJoin(CONFIG, subpath);
  if (!target) return err("invalid path", 400);
  // Lock writes to known config files to avoid creating arbitrary files.
  const known = new Set([
    "app.yaml", "world.yaml", "map.yaml",
    "categories.yaml", "terrain.yaml", "movement.yaml",
    "scene_types.yaml"
  ]);
  if (req.method === "PUT") {
    if (!known.has(subpath)) return err(`config '${subpath}' is not editable`, 400);
    const body = await req.text();
    await ensureDir(dirname(target));
    await writeFile(target, body, "utf8");
    return json({ ok: true });
  }
  if (req.method === "GET" || req.method === "HEAD") {
    if (!existsSync(target)) return err("not found", 404);
    const content = await readFile(target, "utf8");
    return new Response(content, {
      headers: { "content-type": "text/plain; charset=utf-8" }
    });
  }
  return err("method not allowed", 405);
}

async function handleAssetList(_req: Request, url: URL): Promise<Response> {
  const subpath = url.pathname.replace(/^\/api\/assets\/_list\/?/, "");
  const target = safeJoin(ASSETS, subpath);
  if (!target) return err("invalid path", 400);
  const files = await listDir(target);
  return json({ files });
}

// --- import / export ---

async function handleExport(): Promise<Response> {
  const buf = await packZip({
    roots: { data: DATA, assets: ASSETS, config: CONFIG }
  });
  const stamp = new Date().toISOString().slice(0, 10);
  // Wrap in a Blob so the lib types accept it cleanly across runtimes.
  const body = new Blob([buf as unknown as ArrayBuffer], { type: "application/zip" });
  return new Response(body, {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="campaign-${stamp}.zip"`,
      "content-length": String(buf.byteLength)
    }
  });
}

async function handleImport(req: Request): Promise<Response> {
  // Body is the zip bytes, sent as application/zip.
  const buf = await req.arrayBuffer();
  if (buf.byteLength === 0) return err("empty body", 400);
  try {
    const r = await extractZip(buf, {
      roots: { data: DATA, assets: ASSETS, config: CONFIG }
    });
    return json(r);
  } catch (e) {
    return err(`import failed: ${(e as Error).message}`, 400);
  }
}

async function handleImportDemo(): Promise<Response> {
  const demo = join(SAMPLES, "demo-campaign");
  if (!existsSync(demo)) return err("samples/demo-campaign/ not found", 404);
  const data = await copyDir(join(demo, "data"), DATA);
  const assets = await copyDir(join(demo, "assets"), ASSETS);
  return json({ files: data.files + assets.files, entities: data.files, assets: assets.files });
}

async function handleDataStats(): Promise<Response> {
  const entities = await countFiles(DATA);
  const assets = await countFiles(ASSETS);
  return json({ entities, assets });
}

const FM_RE = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/;

/** List + parse all data/maps/*.md so the client can populate its switcher
 *  in one request rather than N + 1 round-trips. */
async function handleMapsList(): Promise<Response> {
  const dir = join(DATA, "maps");
  if (!existsSync(dir)) return json({ maps: [] });
  const out: Array<Record<string, unknown>> = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const slug = entry.name.replace(/\.md$/, "");
    try {
      const raw = await readFile(join(dir, entry.name), "utf8");
      const m = raw.match(FM_RE);
      const fm = m ? (yaml.load(m[1]) as Record<string, unknown>) : {};
      out.push({ id: slug, ...fm });
    } catch (e) {
      console.warn(`failed to parse maps/${entry.name}:`, (e as Error).message);
    }
  }
  // Top-level maps first (parent_pin null), then sub-maps grouped after.
  out.sort((a, b) => {
    const ap = a.parent_pin ? 1 : 0;
    const bp = b.parent_pin ? 1 : 0;
    if (ap !== bp) return ap - bp;
    return String(a.name ?? a.id).localeCompare(String(b.name ?? b.id));
  });
  return json({ maps: out });
}

// --- server ---

await ensureDir(DATA);
await ensureDir(ASSETS);
await ensureDir(CONFIG);

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,HEAD,PUT,POST,DELETE,OPTIONS",
      "access-control-allow-headers": "content-type"
    };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    let res: Response;
    try {
      if (url.pathname === "/api/health") {
        res = json({ ok: true, root: ROOT });
      } else if (url.pathname === "/api/quit" && req.method === "POST") {
        // Hard-shutdown endpoint for the in-app Quit button. Reply first,
        // then schedule process.exit on the next tick so the response gets
        // flushed before the runtime tears down. Concurrently runs both
        // api + vite under the same parent — `concurrently --kill-others`
        // notices this exit and brings vite down too, so the whole planner
        // stops with one click.
        res = json({ ok: true, message: "shutting down" });
        setTimeout(() => {
          console.log("quit endpoint hit — shutting down");
          process.exit(0);
        }, 100);
      } else if (url.pathname === "/api/export" && req.method === "GET") {
        res = await handleExport();
      } else if (url.pathname === "/api/import" && req.method === "POST") {
        res = await handleImport(req);
      } else if (url.pathname === "/api/import-demo" && req.method === "POST") {
        res = await handleImportDemo();
      } else if (url.pathname === "/api/stats" && req.method === "GET") {
        res = await handleDataStats();
      } else if (url.pathname === "/api/maps" && req.method === "GET") {
        res = await handleMapsList();
      } else if (url.pathname.startsWith("/api/assets/_list")) {
        res = await handleAssetList(req, url);
      } else if (url.pathname.startsWith("/api/data")) {
        res = await handleData(req, url);
      } else if (url.pathname.startsWith("/api/config")) {
        res = await handleConfig(req, url);
      } else if (url.pathname.startsWith("/assets/")) {
        res = await handleAsset(req, url);
      } else {
        res = err("not found", 404);
      }
    } catch (e) {
      console.error(e);
      res = err((e as Error).message ?? "internal error", 500);
    }

    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(cors)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  }
});

console.log(`campaign-planner api listening on http://localhost:${PORT}`);
console.log(`  data:   ${DATA}`);
console.log(`  assets: ${ASSETS}`);
console.log(`  config: ${CONFIG}`);
