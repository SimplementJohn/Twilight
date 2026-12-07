#!/usr/bin/env node
/* Twilight — Firefox package (Node 22, no dependencies).
 *
 * The root manifest.json targets Chrome / Edge: background.service_worker only, because
 * Chrome flags a background.scripts key ("requires manifest version of 2 or lower").
 * Firefox MV3 has no service worker: it needs background.scripts. This script copies the
 * extension into dist/firefox/ with that manifest.
 *
 * Usage: node scripts/build-firefox.mjs   then load dist/firefox/manifest.json in
 * about:debugging (or: npx web-ext run -s dist/firefox). */

import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "dist/firefox");
const COPY = ["src", "icons", "companion", "LICENSE"];

/** Background scripts, in the order src/background.js imports them on Chrome. */
async function backgroundScripts() {
  const bg = await readFile(join(ROOT, "src/background.js"), "utf8");
  const m = /const BG_SCRIPTS = \[([^\]]*)\]/.exec(bg);
  if (!m) throw new Error("BG_SCRIPTS not found in src/background.js");
  const files = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => "src/" + x[1]);
  if (!files.length) throw new Error("BG_SCRIPTS is empty");
  // HLS muxing runs in the background page on Firefox (offscreen document on Chrome).
  files.splice(files.indexOf("src/shared/settings.js") + 1, 0, "src/vendor/mux.min.js");
  return [...files, "src/background.js"];
}

const manifest = JSON.parse(await readFile(join(ROOT, "manifest.json"), "utf8"));
manifest.background = { scripts: await backgroundScripts() };

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
for (const p of COPY) await cp(join(ROOT, p), join(OUT, p), { recursive: true });
await writeFile(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`dist/firefox: ${manifest.background.scripts.length} background scripts, version ${manifest.version}`);
