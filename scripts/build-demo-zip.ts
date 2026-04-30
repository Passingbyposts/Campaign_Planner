// Pack samples/demo-campaign/ into samples/demo-campaign.zip so users can
// feed the demo through the standard "Import campaign (.zip)" file picker.
//
// Runs as a `postinstall` step so a fresh `bun install` materialises the zip
// alongside the directory. Also runnable manually after editing the demo:
//
//   bun run scripts/build-demo-zip.ts

import { resolve, join, dirname } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { packZip } from "../src/lib/zipServer";

const ROOT = resolve(import.meta.dir, "..");
const DEMO = join(ROOT, "samples", "demo-campaign");
const OUT = join(ROOT, "samples", "demo-campaign.zip");

if (!existsSync(DEMO)) {
  console.error(`samples/demo-campaign/ not found at ${DEMO}`);
  process.exit(1);
}

const buf = await packZip({
  roots: {
    data: join(DEMO, "data"),
    assets: join(DEMO, "assets")
  }
});

if (!existsSync(dirname(OUT))) mkdirSync(dirname(OUT), { recursive: true });
await writeFile(OUT, buf);

const kb = (buf.byteLength / 1024).toFixed(1);
console.log(`wrote ${OUT} (${kb} KB)`);
