// Twilight — builds the tracker blocker data files (Node 22, no dependencies).
//
//   node scripts/build-trackers.mjs
//
// Writes, under src/trackers/:
//   psl.json        compact Mozilla Public Suffix List (MPL-2.0)       {v, rules, wild, exc}
//   seed.json       EFF badger-sett training results (MIT), trimmed     {version, block, cookieblock, snitch}
//   yellowlist.json our own list of domains needed for sites to work   {domains, owners}
//
// psl.js (the lookup code) and yellowlist entries are hand-written; this script only
// regenerates the JSON. Third-party data licences: src/trackers/LICENSES.md.

import { writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "src", "trackers");

const PSL_URL = "https://publicsuffix.org/list/public_suffix_list.dat";
const SETT_URL = "https://raw.githubusercontent.com/EFForg/badger-sett/master/results.json";

const MAX_SEED = 600 * 1024;
const MAX_SNITCH_SITES = 3; // first-party sites kept per tracker (the popup shows "vu sur N sites")

async function get(url, kind) {
  const res = await fetch(url, { headers: { "user-agent": "twilight-build" } });
  if (!res.ok) throw new Error(url + " -> HTTP " + res.status);
  return kind === "json" ? res.json() : res.text();
}

/* ---------- Public Suffix List ---------- */

function toAscii(label) {
  // new URL() does IDNA/punycode for us.
  try {
    return new URL("http://" + label.replace(/^\*\./, "x.")).hostname.replace(/^x\./, label.startsWith("*.") ? "*." : "");
  } catch {
    return null;
  }
}

function buildPsl(text) {
  const rules = new Set();
  const wild = new Set();
  const exc = new Set();
  for (let line of text.split("\n")) {
    line = line.trim().split(/\s/)[0];
    if (!line || line.startsWith("//")) continue;
    let r = line.toLowerCase();
    if (r.startsWith("!")) {
      const a = toAscii(r.slice(1));
      if (a) exc.add(a);
    } else if (r.startsWith("*.")) {
      const a = toAscii(r);
      if (a) wild.add(a.slice(2));
    } else {
      const a = toAscii(r);
      if (a) rules.add(a);
    }
  }
  return { v: new Date().toISOString().slice(0, 10), rules: [...rules].sort(), wild: [...wild].sort(), exc: [...exc].sort() };
}

/* ---------- badger-sett seed ---------- */

function buildSeed(sett) {
  const map = sett.action_map || {};
  const snitchIn = sett.snitch_map || {};
  const block = [];
  const cookieblock = [];
  for (const [domain, a] of Object.entries(map)) {
    if (!a || !/^[a-z0-9.-]+$/.test(domain)) continue;
    const act = a.heuristicAction;
    if (act === "block") block.push(domain);
    else if (act === "cookieblock") cookieblock.push(domain);
  }
  block.sort();
  cookieblock.sort();
  // Drop blocked domains already covered by a blocked parent (DNR requestDomains match subdomains).
  const blockSet = new Set(block);
  const covered = (d) => {
    for (let i = d.indexOf("."); i !== -1; i = d.indexOf(".", i + 1)) {
      if (blockSet.has(d.slice(i + 1))) return true;
    }
    return false;
  };
  const blockMin = block.filter((d) => !covered(d));

  // snitch: tracker base -> number of sites seen + a few example first-party sites.
  const snitch = {};
  for (const [base, sites] of Object.entries(snitchIn)) {
    if (!Array.isArray(sites) || !sites.length) continue;
    snitch[base] = [sites.length, ...sites.slice(0, MAX_SNITCH_SITES)];
  }
  const out = { version: String(sett.version || new Date().toISOString().slice(0, 10)), block: blockMin, cookieblock, snitch };
  let json = JSON.stringify(out);
  // Trim example sites until we fit the budget.
  for (let keep = MAX_SNITCH_SITES - 1; json.length > MAX_SEED && keep >= 0; keep--) {
    for (const k of Object.keys(snitch)) snitch[k] = snitch[k].slice(0, 1 + keep);
    json = JSON.stringify(out);
  }
  if (json.length > MAX_SEED) {
    // Last resort: keep snitch only for blocked/cookieblocked bases.
    const keep = new Set([...blockMin, ...cookieblock]);
    for (const k of Object.keys(snitch)) if (!keep.has(k)) delete snitch[k];
    json = JSON.stringify(out);
  }
  return { out, json };
}

/* ---------- Yellowlist (ours, hand-curated) ---------- */

// Domains a site usually needs to work: never blocked, only cookieblocked
// (cookies stripped both ways, referer trimmed to the origin).
const YELLOW = [
  // CDNs / libraries
  "ajax.googleapis.com", "cdnjs.cloudflare.com", "cdn.jsdelivr.net", "unpkg.com", "code.jquery.com",
  "stackpath.bootstrapcdn.com", "maxcdn.bootstrapcdn.com", "cdn.ampproject.org", "use.fontawesome.com",
  "kit.fontawesome.com", "ka-f.fontawesome.com", "cloudfront.net", "akamaihd.net", "fastly.net",
  "i.ytimg.com", "s.ytimg.com", "yt3.ggpht.com", "lh3.googleusercontent.com", "pbs.twimg.com",
  "abs.twimg.com", "static.xx.fbcdn.net", "scontent.xx.fbcdn.net", "cdn.shopify.com",
  "assets.squarespace.com", "s0.wp.com", "i0.wp.com", "c0.wp.com", "secure.gravatar.com",
  // Fonts
  "fonts.googleapis.com", "fonts.gstatic.com", "use.typekit.net", "p.typekit.net",
  // Logins / SSO
  "accounts.google.com", "apis.google.com", "login.microsoftonline.com", "login.live.com",
  "appleid.apple.com", "appleid.cdn-apple.com", "connect.facebook.net", "platform.twitter.com",
  "api.twitter.com", "github.com", "login.yahoo.com",
  // Maps
  "maps.googleapis.com", "maps.gstatic.com", "maps.google.com", "api.mapbox.com",
  "api.tiles.mapbox.com", "tile.openstreetmap.org", "atlas.microsoft.com",
  // Payments
  "js.stripe.com", "m.stripe.network", "checkout.stripe.com", "www.paypal.com", "www.paypalobjects.com",
  "pay.google.com", "js.braintreegateway.com", "applepay.cdn-apple.com",
  // Captchas
  "www.google.com", "www.gstatic.com", "www.recaptcha.net", "js.hcaptcha.com", "hcaptcha.com",
  "challenges.cloudflare.com",
  // Embeds / players
  "www.youtube.com", "www.youtube-nocookie.com", "player.vimeo.com", "f.vimeocdn.com",
  "w.soundcloud.com", "open.spotify.com", "embed.twitch.tv", "player.twitch.tv",
  "www.dailymotion.com", "geo.dailymotion.com", "disqus.com", "c.disquscdn.com",
  // Comments / support widgets that break forms
  "widget.intercom.io", "js.intercomcdn.com",
];

// Same owner: a first party in one group does not count the others as third parties.
const OWNERS = {
  google: ["google.com", "google.fr", "google.co.uk", "google.de", "google.ca", "googleapis.com", "gstatic.com",
    "googleusercontent.com", "googlevideo.com", "youtube.com", "youtube-nocookie.com", "ytimg.com", "ggpht.com",
    "gmail.com", "blogger.com", "blogspot.com", "withgoogle.com", "googletagmanager.com", "doubleclick.net",
    "google-analytics.com", "googlesyndication.com", "googleadservices.com", "recaptcha.net", "android.com", "gvt1.com"],
  meta: ["facebook.com", "facebook.net", "fbcdn.net", "fb.com", "fb.me", "instagram.com", "cdninstagram.com",
    "whatsapp.com", "whatsapp.net", "messenger.com", "threads.net", "meta.com"],
  microsoft: ["microsoft.com", "microsoftonline.com", "live.com", "live.net", "bing.com", "bing.net", "msn.com",
    "office.com", "office.net", "outlook.com", "skype.com", "xbox.com", "linkedin.com", "licdn.com",
    "azureedge.net", "azure.com", "windows.net", "msauth.net", "msftauth.net", "clarity.ms", "github.com",
    "githubusercontent.com", "githubassets.com"],
  amazon: ["amazon.com", "amazon.fr", "amazon.de", "amazon.co.uk", "amazon.es", "amazon.it", "amazon.ca",
    "media-amazon.com", "ssl-images-amazon.com", "images-amazon.com", "amazon-adsystem.com", "primevideo.com",
    "twitch.tv", "ttvnw.net", "jtvnw.net", "imdb.com", "awsstatic.com"],
  apple: ["apple.com", "icloud.com", "cdn-apple.com", "mzstatic.com", "apple-cloudkit.com"],
  twitter: ["twitter.com", "x.com", "twimg.com", "t.co"],
  yahoo: ["yahoo.com", "yimg.com", "yahoo.net", "aol.com"],
  tiktok: ["tiktok.com", "tiktokcdn.com", "byteoversea.com", "ibytedtos.com", "tiktokv.com"],
};

/* ---------- main ---------- */

await mkdir(OUT, { recursive: true });

console.log("PSL…");
const psl = buildPsl(await get(PSL_URL, "text"));
const pslJson = JSON.stringify(psl);
await writeFile(join(OUT, "psl.json"), pslJson);
console.log(`  psl.json ${psl.rules.length} rules, ${psl.wild.length} wildcards, ${psl.exc.length} exceptions, ${(pslJson.length / 1024).toFixed(0)} KB`);

console.log("badger-sett…");
const { out: seed, json: seedJson } = buildSeed(await get(SETT_URL, "json"));
await writeFile(join(OUT, "seed.json"), seedJson);
console.log(`  seed.json v${seed.version}: ${seed.block.length} block, ${seed.cookieblock.length} cookieblock, ${Object.keys(seed.snitch).length} snitch, ${(seedJson.length / 1024).toFixed(0)} KB`);

const yellow = { domains: [...new Set(YELLOW)].sort(), owners: OWNERS };
await writeFile(join(OUT, "yellowlist.json"), JSON.stringify(yellow, null, 1));
console.log(`  yellowlist.json ${yellow.domains.length} domains, ${Object.keys(OWNERS).length} owner groups`);
