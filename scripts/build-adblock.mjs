#!/usr/bin/env node
/* Twilight — ad blocker build script (Node 22, no dependencies).
 *
 * Downloads EasyList, Liste FR and EasyPrivacy, converts them with our own parser
 * (no third-party converter code) and writes:
 *   src/adblock/rulesets/<id>.json   declarativeNetRequest static rulesets
 *   src/adblock/rulesets/meta.json   rule counts per list (shown in the popup)
 *   src/adblock/cosmetic/specific.json  per-site element hiding ("host##sel", "#@#")
 *   src/adblock/cosmetic/generic.json   generic element hiding ("##.ad"), simple selectors only
 *
 * Usage: node scripts/build-adblock.mjs [--offline <dir with easylist.txt, liste_fr.txt, easyprivacy.txt>]
 *
 * Budgets (Firefox is the binding browser): the three rulesets together <= 26000 rules
 * and <= 800 regex rules, leaving room for the tracker blocker's static rules. */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { domainToASCII } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_RULES = join(ROOT, "src/adblock/rulesets");
const OUT_COSMETIC = join(ROOT, "src/adblock/cosmetic");

export const LISTS = [
  { id: "ab_easylist", file: "easylist.txt", url: "https://easylist.to/easylist/easylist.txt", name: "EasyList" },
  { id: "ab_listefr", file: "liste_fr.txt", url: "https://easylist-downloads.adblockplus.org/liste_fr.txt", name: "Liste FR" },
  { id: "ab_easyprivacy", file: "easyprivacy.txt", url: "https://easylist.to/easylist/easyprivacy.txt", name: "EasyPrivacy" },
];

const MAX_RULES = 26000;
const MAX_REGEX = 800;
const DOMAINS_PER_RULE = 2000;
const PRIO = { block: 10, allow: 30, important: 40 };

const ALL_TYPES = [
  "main_frame", "sub_frame", "stylesheet", "script", "image", "font", "object",
  "xmlhttprequest", "ping", "csp_report", "media", "websocket", "other",
];
const TYPE_MAP = {
  script: "script", image: "image", stylesheet: "stylesheet", css: "stylesheet",
  object: "object", "object-subrequest": "object", xmlhttprequest: "xmlhttprequest", xhr: "xmlhttprequest",
  subdocument: "sub_frame", frame: "sub_frame", ping: "ping", beacon: "ping", media: "media",
  font: "font", websocket: "websocket", other: "other", document: "main_frame", doc: "main_frame",
};
// Options whose filters we cannot express in DNR: the whole filter is dropped.
const DROP_OPTS = new Set([
  "csp", "removeparam", "queryprune", "replace", "redirect-rule", "rewrite", "header", "sitekey",
  "webrtc", "permissions", "cookie", "removeheader", "urltransform", "uritransform", "to", "strict1p",
  "strict3p", "1p-strict", "3p-strict", "empty", "mp4", "inline-script", "inline-font", "redirect",
]);
const COSMETIC_RE = /^([^/|@"!]*?)(#@?[?$%]?#|#@?\+js|\$@?\$)(.*)$/;
const PROCEDURAL = /:-abp-|:has\(|:has-text|:contains\(|:xpath\(|:matches-|:upward\(|:remove\(|:style\(|:watch-attr|:min-text-length|:others\(|:if\(|:if-not\(|:nth-ancestor|:matches-path|:remove-attr|:remove-class|:matches-css|:matches-attr|:matches-prop/;

/* ======================================================================
 * Helpers
 * ==================================================================== */

/** Lowercase ASCII (punycode) hostname, or null when not a plain hostname. */
export function asciiHost(h) {
  if (!h) return null;
  h = h.trim().toLowerCase().replace(/\.$/, "");
  if (/[^\x00-\x7f]/.test(h)) h = domainToASCII(h);
  if (!h || !/^[a-z0-9.-]+$/.test(h) || h.startsWith(".") || h.startsWith("-") || h.includes("..")) return null;
  return h;
}

const isAscii = (s) => !/[^\x20-\x7e]/.test(s);

/* Chrome compiles regexFilter with RE2 under a 2 KB memory cap and skips (with a warning
 * on chrome://extensions) any rule past it. Calibrated with isRegexSupported (Edge 158)
 * on ~430 regexes: refused from an estimated 117 instructions, some accepted up to 118;
 * keep a margin. Counted repetitions are the culprits: RE2 unrolls x{n,m} into m copies. */
const RE2_MAX_INST = 112;

/** Byte ranges of a class body (case folded: a letter range counts once for both cases). */
function classRanges(body, negated) {
  const set = new Uint8Array(256);
  const add = (a, b) => { for (let c = a; c <= b; c++) set[c] = 1; };
  const ESC = { d: [[48, 57]], w: [[48, 57], [65, 90], [95, 95], [97, 122]], s: [[9, 10], [12, 13], [32, 32]] };
  let i = 0;
  const next = () => {
    let ch = body[i++];
    if (ch === "\\") {
      const e = body[i++];
      if (ESC[e]) return { ranges: ESC[e] };
      if (ESC[e.toLowerCase()]) { // \D \W \S
        const neg = new Uint8Array(256).fill(1);
        for (const [a, b] of ESC[e.toLowerCase()]) for (let c = a; c <= b; c++) neg[c] = 0;
        const out = [];
        for (let c = 0; c < 256; c++) if (neg[c]) out.push([c, c]);
        return { ranges: out };
      }
      ch = { n: "\n", t: "\t", r: "\r", f: "\f", v: "\v" }[e] || e;
    }
    return { code: ch.charCodeAt(0) };
  };
  while (i < body.length) {
    const a = next();
    if (a.ranges) { for (const [x, y] of a.ranges) add(x, y); continue; }
    if (body[i] === "-" && i + 1 < body.length) {
      i++;
      const b = next();
      if (b.ranges) { add(a.code, a.code); add(45, 45); for (const [x, y] of b.ranges) add(x, y); }
      else add(a.code, b.code);
    } else add(a.code, a.code);
  }
  if (negated) for (let c = 0; c < 256; c++) set[c] ^= 1;
  for (let c = 65; c <= 90; c++) if (set[c]) { set[c + 32] = 1; set[c] = 0; } // fold A-Z onto a-z
  let n = 0;
  for (let c = 0; c < 256; c++) if (set[c] && (c === 0 || !set[c - 1])) n++;
  return Math.max(n, 1);
}

/** Estimated RE2 instruction count of a regexFilter (Infinity when it cannot be parsed). */
export function regexCost(re) {
  let i = 0;
  const atomCost = (ranges) => 2 * ranges - 1;
  function alt() {
    let total = seq(), branches = 1;
    while (re[i] === "|") { i++; total += seq(); branches++; }
    return total + branches - 1;
  }
  function seq() {
    let total = 0;
    while (i < re.length && re[i] !== "|" && re[i] !== ")") {
      let c = atom();
      // quantifiers
      for (;;) {
        const q = re[i];
        if (q === "*" || q === "+" || q === "?") { i++; c += 1; }
        else if (q === "{") {
          const m = /^\{(\d+)(,(\d*))?\}/.exec(re.slice(i));
          if (!m) break;
          i += m[0].length;
          const n = +m[1];
          if (!m[2]) c = n * c;
          else if (m[3] === "") c = Math.max(n, 1) * c + 1;
          else c = +m[3] * c + (+m[3] - n);
        } else break;
        if (re[i] === "?") i++; // lazy
      }
      total += c;
    }
    return total;
  }
  function atom() {
    const ch = re[i++];
    if (ch === "(") {
      if (re[i] === "?") { i++; if (re[i] === ":") i++; else throw 0; }
      const c = alt();
      if (re[i++] !== ")") throw 0;
      return c;
    }
    if (ch === "[") {
      let negated = false;
      if (re[i] === "^") { negated = true; i++; }
      let j = i;
      if (re[j] === "]") j++;
      while (j < re.length && re[j] !== "]") j += re[j] === "\\" ? 2 : 1;
      if (j >= re.length) throw 0;
      const body = re.slice(i, j);
      i = j + 1;
      return atomCost(classRanges(body, negated));
    }
    if (ch === ".") return atomCost(2); // [^\n]
    if (ch === "^" || ch === "$") return 1;
    if (ch === "\\") {
      const e = re[i++];
      if (e === "b" || e === "B") return 1;
      if ("dwsDWS".includes(e)) return atomCost(classRanges("\\" + e, false));
      return 1;
    }
    return 1;
  }
  try {
    const c = alt();
    if (i !== re.length) return Infinity;
    return c + 2; // match + unanchored loop
  } catch {
    return Infinity;
  }
}

/** Split "pattern$options" (options validated loosely so "$" in a regex is not taken). */
function splitOptions(text) {
  const i = text.lastIndexOf("$");
  if (i < 0) return [text, ""];
  const opts = text.slice(i + 1);
  // A regex ending in "$/" or "$|…/" leaves a tail that is not an option list.
  if (!/^~?[a-z0-9_-]+(=[^,]*)?(,~?[a-z0-9_-]+(=[^,]*)?)*$/i.test(opts)) return [text, ""];
  return [text.slice(0, i), opts];
}

/** Split an option list on commas that are not inside a domain=/regex/ value. */
function optionList(opts) {
  return opts ? opts.split(",").map((o) => o.trim()).filter(Boolean) : [];
}

/** domain=a.com|~b.com -> {include, exclude} or null (drop filter). */
function parseDomains(value) {
  const include = [];
  const exclude = [];
  let droppedInclude = false;
  for (let d of value.split("|")) {
    d = d.trim();
    if (!d) continue;
    const neg = d.startsWith("~");
    if (neg) d = d.slice(1);
    if (d.startsWith("/")) return null; // regex domain
    if (d.endsWith(".*")) {
      if (!neg) droppedInclude = true; // entity domain: cannot express
      continue;
    }
    const h = asciiHost(d);
    if (!h) {
      if (!neg) droppedInclude = true;
      continue;
    }
    (neg ? exclude : include).push(h);
  }
  if (droppedInclude && !include.length) return null; // would broaden the filter
  return { include: [...new Set(include)].sort(), exclude: [...new Set(exclude)].sort() };
}

/** Remove subdomains whose parent is listed too (requestDomains/initiatorDomains cover subdomains). */
export function pruneSubdomains(hosts) {
  const set = new Set(hosts);
  const out = [];
  for (const h of set) {
    let covered = false;
    let i = h.indexOf(".");
    while (i >= 0) {
      if (set.has(h.slice(i + 1))) {
        covered = true;
        break;
      }
      i = h.indexOf(".", i + 1);
    }
    if (!covered) out.push(h);
  }
  return out.sort();
}

/* ======================================================================
 * Network filters -> DNR
 * ==================================================================== */

/**
 * Parse one network filter. Returns null when dropped, or
 * { kind: "host"|"rule", allow, important, host?, rule?, regex?, cosmeticException? }.
 * `stats` collects drop reasons.
 */
export function parseNetwork(line, stats = {}) {
  const bump = (k) => (stats[k] = (stats[k] || 0) + 1);
  let text = line;
  const allow = text.startsWith("@@");
  if (allow) text = text.slice(2);
  const [pattern, opts] = splitOptions(text);

  const cond = {};
  let types = new Set();
  let notTypes = new Set();
  let important = false;
  let docAllow = false;
  let popupOnly = false;
  let cosExc = null;
  let initiators = null;
  let denyallow = null;

  for (const raw of optionList(opts)) {
    const neg = raw.startsWith("~");
    const o = neg ? raw.slice(1) : raw;
    const eq = o.indexOf("=");
    const name = (eq >= 0 ? o.slice(0, eq) : o).toLowerCase();
    const value = eq >= 0 ? o.slice(eq + 1) : "";
    if (name === "third-party" || name === "3p") cond.domainType = neg ? "firstParty" : "thirdParty";
    else if (name === "first-party" || name === "1p") cond.domainType = neg ? "thirdParty" : "firstParty";
    else if (name === "domain" || name === "from") {
      initiators = parseDomains(value);
      if (!initiators) return bump("entity-or-regex-domain"), null;
    } else if (name === "denyallow") {
      denyallow = parseDomains(value);
      if (!denyallow || denyallow.exclude.length) return bump("denyallow"), null;
    } else if (name === "important") important = true;
    else if (name === "match-case") cond.isUrlFilterCaseSensitive = true;
    else if (name === "all") ALL_TYPES.forEach((t) => types.add(t));
    else if (name === "popup") popupOnly = true;
    else if (name === "elemhide" || name === "ehide" || name === "generichide" || name === "ghide" || name === "specifichide" || name === "shide") {
      if (!allow) return bump("cosmetic-option-on-block"), null;
      cosExc = name[0] === "e" ? "elemhide" : name[0] === "g" ? "generichide" : "specifichide";
    } else if (name === "genericblock") {
      return bump("genericblock"), null;
    } else if (name === "method") {
      const methods = value.toLowerCase().split("|").filter((m) => /^[a-z]+$/.test(m));
      if (!methods.length || value.includes("~")) return bump("method"), null;
      cond.requestMethods = methods;
    } else if (TYPE_MAP[name]) {
      const t = TYPE_MAP[name];
      if (allow && t === "main_frame" && !neg) docAllow = true;
      else (neg ? notTypes : types).add(t);
    } else if (DROP_OPTS.has(name)) {
      return bump("opt:" + name), null;
    } else {
      return bump("unknown-opt:" + name), null;
    }
  }

  if (popupOnly && !types.size && !docAllow) return bump("popup"), null;

  // Cosmetic exceptions (@@||host^$elemhide / $generichide) go to the cosmetic index.
  if (cosExc) {
    const hosts = [];
    const m = /^\|\|([^/^*|]+)\^?\|?$/.exec(pattern);
    if (m && asciiHost(m[1])) hosts.push(asciiHost(m[1]));
    if (initiators) hosts.push(...initiators.include);
    if (!hosts.length) return bump("cosmetic-exception-unresolved"), null;
    return { kind: "cosmetic", type: cosExc, hosts };
  }

  if (initiators && initiators.include.length) cond.initiatorDomains = initiators.include;
  if (initiators && initiators.exclude.length) cond.excludedInitiatorDomains = initiators.exclude;
  if (denyallow && denyallow.include.length) cond.excludedRequestDomains = denyallow.include;

  if (docAllow) {
    // @@…$document: whitelist the page (and frames) entirely.
    types = new Set(["main_frame", "sub_frame"]);
    notTypes = new Set();
  }
  if (types.size && notTypes.size) for (const t of notTypes) types.delete(t);
  if (types.size) cond.resourceTypes = [...types].sort();
  else if (notTypes.size) cond.excludedResourceTypes = [...new Set([...notTypes, "main_frame"])].sort();
  if (types.size === 0 && notTypes.size && notTypes.size >= ALL_TYPES.length - 1) return bump("no-type-left"), null;

  // ----- Pattern -----
  let p = pattern;
  let regex = null;
  let host = null;
  if (p.length > 2 && p.startsWith("/") && p.endsWith("/")) {
    regex = p.slice(1, -1);
    if (regex.length > 180 || /\(\?[=!<]|\\[1-9]|\(\?i\)|\\[pP]\{/.test(regex) || !isAscii(regex)) return bump("regex-unsupported"), null;
    try {
      new RegExp(regex);
    } catch (e) {
      return bump("regex-invalid"), null;
    }
    if (regexCost(regex) > RE2_MAX_INST) return bump("regex-too-big"), null;
  } else {
    const hm = /^\|\|([a-z0-9.\-\u0080-￿]+)\^\|?$/i.exec(p);
    if (hm && !cond.isUrlFilterCaseSensitive) host = asciiHost(hm[1]);
    if (!host) {
      if (p.startsWith("||*")) p = p.slice(2);
      p = p.replace(/^\*+/, "").replace(/\*+$/, "");
      if (p === "" || p === "|" || p === "||") {
        if (!cond.initiatorDomains && !docAllow) return bump("match-all"), null;
        p = "";
      }
      if (p.includes("|") && !/^(\|\|?)?[^|]*\|?$/.test(p)) return bump("pipe-inside"), null;
      // Punycode a non-ASCII hostname right after "||".
      if (!isAscii(p)) {
        const m = /^(\|\|)([^/^*|:]+)(.*)$/.exec(p);
        const h = m && asciiHost(m[2]);
        if (!h || !isAscii(m[3])) return bump("non-ascii"), null;
        p = m[1] + h + m[3];
      }
      if (p.length > 1 && p.length < 4 && !p.startsWith("||") && !cond.initiatorDomains) return bump("too-short"), null;
    }
  }

  const action = docAllow ? "allowAllRequests" : allow ? "allow" : "block";
  const priority = important ? PRIO.important + (allow ? 5 : 0) : allow ? PRIO.allow : PRIO.block;
  if (host) return { kind: "host", action, priority, host, cond };
  if (regex !== null) cond.regexFilter = regex;
  else if (p) cond.urlFilter = p;
  return { kind: "rule", action, priority, cond, regex: regex !== null };
}

/** Build DNR rules for one list. Host filters are merged into requestDomains buckets. */
export function convertNetwork(filters, stats = {}) {
  const buckets = new Map();
  const rules = [];
  const cosmetic = { elemhide: [], generichide: [], specifichide: [] };
  for (const f of filters) {
    const r = parseNetwork(f, stats);
    if (!r) continue;
    if (r.kind === "cosmetic") {
      cosmetic[r.type].push(...r.hosts);
      continue;
    }
    if (r.kind === "host") {
      const key = JSON.stringify([r.action, r.priority, r.cond]);
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { action: r.action, priority: r.priority, cond: r.cond, hosts: [] }));
      b.hosts.push(r.host);
      continue;
    }
    rules.push(r);
  }
  // Dedupe identical rules.
  const seen = new Set();
  const out = [];
  for (const r of rules) {
    const key = JSON.stringify([r.action, r.priority, r.cond]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ action: { type: r.action }, priority: r.priority, condition: r.cond, _regex: r.regex });
  }
  const hostRules = [];
  for (const b of buckets.values()) {
    const hosts = pruneSubdomains(b.hosts);
    for (let i = 0; i < hosts.length; i += DOMAINS_PER_RULE) {
      hostRules.push({
        action: { type: b.action },
        priority: b.priority,
        condition: { requestDomains: hosts.slice(i, i + DOMAINS_PER_RULE), ...b.cond },
        _regex: false,
        _hosts: true,
      });
    }
  }
  return { rules: [...hostRules, ...out], cosmetic };
}

/** Rule shape validation (shared contract). Returns an error string or null. */
export function validateRule(r) {
  const c = r.condition || {};
  if (!Number.isInteger(r.id) || r.id < 1) return "bad id";
  if (!["block", "allow", "allowAllRequests"].includes(r.action && r.action.type)) return "bad action";
  if (r.action.type === "allowAllRequests" && !(c.resourceTypes || []).every((t) => t === "main_frame" || t === "sub_frame")) return "allowAllRequests types";
  if (r.action.type === "allowAllRequests" && !(c.resourceTypes || []).length) return "allowAllRequests needs types";
  for (const k of ["requestDomains", "excludedRequestDomains", "initiatorDomains", "excludedInitiatorDomains"]) {
    if (k in c) {
      if (!Array.isArray(c[k]) || !c[k].length) return "empty " + k;
      for (const d of c[k]) if (asciiHost(d) !== d) return `bad domain in ${k}: ${d}`;
    }
  }
  for (const k of ["resourceTypes", "excludedResourceTypes", "requestMethods"]) {
    if (k in c && (!Array.isArray(c[k]) || !c[k].length)) return "empty " + k;
  }
  for (const t of [...(c.resourceTypes || []), ...(c.excludedResourceTypes || [])]) if (!ALL_TYPES.includes(t)) return "bad type " + t;
  if ("urlFilter" in c && (typeof c.urlFilter !== "string" || !c.urlFilter || !isAscii(c.urlFilter) || c.urlFilter.startsWith("||*"))) return "bad urlFilter";
  if ("regexFilter" in c && (typeof c.regexFilter !== "string" || !c.regexFilter)) return "bad regexFilter";
  if ("urlFilter" in c && "regexFilter" in c) return "urlFilter+regexFilter";
  return null;
}

/* ======================================================================
 * Cosmetic filters
 * ==================================================================== */

/** Light selector sanity check (no CSS parser in Node): balanced brackets / quotes. */
export function selectorOk(sel) {
  if (!sel || sel.length > 500 || !isAscii(sel.replace(/[ -￿]/g, "a"))) return false;
  if (PROCEDURAL.test(sel) || sel.startsWith("^") || sel.startsWith("+js")) return false;
  if (/::?(before|after|first-line|first-letter|selection|placeholder|marker)\b/.test(sel)) return false;
  let depth = 0;
  let quote = "";
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "{" || ch === "}" || ch === ";") return false; // uBO CSS injection
    else if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") {
      if (--depth < 0) return false;
    }
  }
  return depth === 0 && !quote;
}

/** Key token for a generic selector: a class or id that any matching page must contain. */
function genericKey(sel) {
  const simple = /^([.#])([A-Za-z_-][\w-]*)$/.exec(sel);
  if (simple) return { simple: true, kind: simple[1], name: simple[2] };
  // Rightmost compound first, then any: tokens of the form .name / #name outside brackets.
  const stripped = sel.replace(/\[[^\]]*\]/g, "").replace(/\([^)]*\)/g, "");
  const tokens = [...stripped.matchAll(/([.#])([A-Za-z_-][\w-]*)/g)];
  if (!tokens.length) return null;
  const t = tokens[tokens.length - 1];
  return { simple: false, kind: t[1], name: t[2] };
}

/** Parse one cosmetic line. Returns null when skipped. */
export function parseCosmetic(line, stats = {}) {
  const bump = (k) => (stats[k] = (stats[k] || 0) + 1);
  const m = COSMETIC_RE.exec(line);
  if (!m) return null;
  const [, domains, sep, body] = m;
  if (sep !== "##" && sep !== "#@#") {
    bump(sep.includes("+js") || sep.includes("%") || sep.includes("$") ? "scriptlet-or-snippet" : "procedural");
    return { skip: true };
  }
  if (!selectorOk(body)) {
    bump(body.startsWith("^") ? "html-filter" : PROCEDURAL.test(body) ? "procedural" : "selector-rejected");
    return { skip: true };
  }
  const include = [];
  const exclude = [];
  for (let d of domains.split(",")) {
    d = d.trim();
    if (!d) continue;
    const neg = d.startsWith("~");
    if (neg) d = d.slice(1);
    let h;
    if (d.endsWith(".*")) h = asciiHost(d.slice(0, -2)) && asciiHost(d.slice(0, -2)) + ".*";
    else h = asciiHost(d);
    if (!h) continue;
    (neg ? exclude : include).push(h);
  }
  if (domains.trim() && !include.length && !exclude.length) return bump("cosmetic-bad-domain"), { skip: true };
  return { exception: sep === "#@#", selector: body.trim(), include, exclude };
}

/* ======================================================================
 * Main
 * ==================================================================== */

async function fetchList(list, offlineDir) {
  if (offlineDir) return readFile(join(offlineDir, list.file), "utf8");
  const res = await fetch(list.url, { headers: { "User-Agent": "twilight-build" } });
  if (!res.ok) throw new Error(`${list.url}: HTTP ${res.status}`);
  return res.text();
}

function classify(text) {
  const network = [];
  const cosmetic = [];
  const bad = new Set();
  for (let line of text.split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith("!") || line.startsWith("[")) continue;
    if (COSMETIC_RE.test(line)) cosmetic.push(line);
    else if (/\$(.*,)?badfilter(,|$)/.test(line)) bad.add(line.replace(/,badfilter(?=,|$)|badfilter,?/, "").replace(/\$$/, ""));
    else network.push(line);
  }
  return { network, cosmetic, bad };
}

function addIndex(map, host, idx) {
  (map[host] || (map[host] = [])).push(idx);
}

async function main() {
  const args = process.argv.slice(2);
  const oi = args.indexOf("--offline");
  const offlineDir = oi >= 0 ? args[oi + 1] : null;

  await mkdir(OUT_RULES, { recursive: true });
  await mkdir(OUT_COSMETIC, { recursive: true });

  const parsed = [];
  for (const list of LISTS) {
    const text = await fetchList(list, offlineDir);
    const version = (/^! Version:\s*(\S+)/m.exec(text) || [])[1] || "";
    parsed.push({ list, version, ...classify(text) });
  }
  // $badfilter cancels the filter in any list.
  const allBad = new Set(parsed.flatMap((p) => [...p.bad]));

  const results = [];
  const cosmeticStats = {};
  const specific = { lists: {}, exceptions: { unhide: {}, elemhide: [], generichide: [], specifichide: [] } };
  const generic = { lists: {} };
  const exceptionSel = [];
  const exceptionIdx = new Map();

  for (const p of parsed) {
    const stats = {};
    const filters = p.network.filter((f) => !allBad.has(f));
    stats.badfiltered = p.network.length - filters.length;
    const { rules, cosmetic } = convertNetwork(filters, stats);
    for (const k of Object.keys(cosmetic)) specific.exceptions[k].push(...cosmetic[k]);
    results.push({ ...p, rules, stats });

    // ----- cosmetic -----
    const sel = [];
    const selIdx = new Map();
    const hide = {};
    const gen = { classes: [], ids: [], keyed: {}, other: [] };
    const genSeen = new Set();
    const idxOf = (s) => {
      let i = selIdx.get(s);
      if (i === undefined) selIdx.set(s, (i = sel.push(s) - 1));
      return i;
    };
    const addGeneric = (s) => {
      if (genSeen.has(s)) return;
      genSeen.add(s);
      const k = genericKey(s);
      if (!k) gen.other.push(s);
      else if (k.simple) (k.kind === "." ? gen.classes : gen.ids).push(k.name);
      else (gen.keyed[k.kind + k.name] || (gen.keyed[k.kind + k.name] = [])).push(s);
    };
    for (const line of p.cosmetic) {
      const c = parseCosmetic(line, cosmeticStats);
      if (!c || c.skip) continue;
      if (c.exception) {
        let i = exceptionIdx.get(c.selector);
        if (i === undefined) exceptionIdx.set(c.selector, (i = exceptionSel.push(c.selector) - 1));
        for (const h of c.include) addIndex(specific.exceptions.unhide, h, i);
        continue;
      }
      if (c.include.length) {
        const i = idxOf(c.selector);
        for (const h of c.include) addIndex(hide, h, i);
      } else {
        addGeneric(c.selector);
      }
      if (c.exclude.length) {
        // "a.com,~b.a.com##sel" or "~b.com##sel": an exception for the negated hosts.
        let i = exceptionIdx.get(c.selector);
        if (i === undefined) exceptionIdx.set(c.selector, (i = exceptionSel.push(c.selector) - 1));
        for (const h of c.exclude) addIndex(specific.exceptions.unhide, h, i);
      }
    }
    specific.lists[p.list.id] = { sel, hide };
    generic.lists[p.list.id] = gen;
    cosmeticStats[p.list.id + ":specific"] = sel.length;
    cosmeticStats[p.list.id + ":generic"] = genSeen.size;
  }
  specific.exceptions.sel = exceptionSel;
  for (const k of ["elemhide", "generichide", "specifichide"]) specific.exceptions[k] = [...new Set(specific.exceptions[k])].sort();

  // ----- Budgets -----
  const count = () => results.reduce((n, r) => n + r.rules.length, 0);
  const countRegex = () => results.reduce((n, r) => n + r.rules.filter((x) => x._regex).length, 0);
  const dropLog = [];
  // Regex budget: drop EasyPrivacy regexes first, then site-specific ones, then the longest.
  const regexScore = (r, listIdx) => (listIdx === 2 ? 0 : 10) + (r.condition.initiatorDomains ? 0 : 5) - r.condition.regexFilter.length / 100;
  while (countRegex() > MAX_REGEX) {
    let worst = null;
    results.forEach((res, li) =>
      res.rules.forEach((r, ri) => {
        if (!r._regex || r.action.type !== "block") return;
        const s = regexScore(r, li);
        if (!worst || s < worst.s) worst = { s, li, ri };
      })
    );
    if (!worst) break;
    const [r] = results[worst.li].rules.splice(worst.ri, 1);
    dropLog.push(`regex budget: dropped ${results[worst.li].list.id} /${r.condition.regexFilter}/`);
  }
  // Rule budget: drop the least valuable block rules (EasyPrivacy, then site-specific path rules).
  if (count() > MAX_RULES) {
    const candidates = [];
    results.forEach((res, li) =>
      res.rules.forEach((r) => {
        if (r._hosts || r.action.type !== "block") return;
        const value = (li === 2 ? 0 : 100) + (r.condition.initiatorDomains ? 0 : 50) + (r.condition.resourceTypes ? 0 : 10) - (r.condition.urlFilter || "").length / 50;
        candidates.push({ r, li, value });
      })
    );
    candidates.sort((a, b) => a.value - b.value);
    const drop = new Set();
    let excess = count() - MAX_RULES;
    for (const c of candidates) {
      if (excess-- <= 0) break;
      drop.add(c.r);
    }
    results.forEach((res) => {
      const before = res.rules.length;
      res.rules = res.rules.filter((r) => !drop.has(r));
      if (before !== res.rules.length) dropLog.push(`rule budget: dropped ${before - res.rules.length} low-value block rules from ${res.list.id}`);
    });
  }

  // ----- Write -----
  const meta = { built: new Date().toISOString(), lists: {} };
  let totalBytes = 0;
  const errors = [];
  for (const res of results) {
    const rules = res.rules.map((r, i) => {
      const out = { id: i + 1, priority: r.priority, action: r.action, condition: r.condition };
      const err = validateRule(out);
      if (err) errors.push(`${res.list.id} #${i + 1}: ${err} ${JSON.stringify(out).slice(0, 200)}`);
      return out;
    });
    const json = JSON.stringify(rules);
    await writeFile(join(OUT_RULES, res.list.id + ".json"), json);
    totalBytes += json.length;
    const hostCount = res.rules.filter((r) => r._hosts).reduce((n, r) => n + r.condition.requestDomains.length, 0);
    meta.lists[res.list.id] = {
      name: res.list.name,
      version: res.version,
      rules: rules.length,
      regex: res.rules.filter((r) => r._regex).length,
      domains: hostCount,
      filters: res.network.length + res.cosmetic.length,
    };
    console.log(`${res.list.id}: ${rules.length} rules (${meta.lists[res.list.id].regex} regex, ${hostCount} domains merged into ${res.rules.filter((r) => r._hosts).length} rules), ${(json.length / 1024).toFixed(0)} KiB`);
    console.log("   drops:", JSON.stringify(Object.fromEntries(Object.entries(res.stats).sort((a, b) => b[1] - a[1]).slice(0, 14))));
  }
  const specJson = JSON.stringify(specific);
  const genJson = JSON.stringify(generic);
  await writeFile(join(OUT_COSMETIC, "specific.json"), specJson);
  await writeFile(join(OUT_COSMETIC, "generic.json"), genJson);
  await writeFile(join(OUT_RULES, "meta.json"), JSON.stringify(meta, null, 2));
  totalBytes += specJson.length + genJson.length;

  console.log(`cosmetic: specific ${(specJson.length / 1024).toFixed(0)} KiB, generic ${(genJson.length / 1024).toFixed(0)} KiB`);
  console.log("   cosmetic stats:", JSON.stringify(cosmeticStats));
  for (const l of dropLog.slice(0, 5)) console.log("   " + l);
  if (dropLog.length > 5) console.log(`   … ${dropLog.length - 5} more budget drops`);
  console.log(`TOTAL: ${count()} rules / ${MAX_RULES}, ${countRegex()} regex / ${MAX_REGEX}, ${(totalBytes / 1024 / 1024).toFixed(2)} MiB`);
  if (errors.length) {
    console.error(`${errors.length} invalid rules:\n` + errors.slice(0, 20).join("\n"));
    process.exit(1);
  }
  if (count() > MAX_RULES || countRegex() > MAX_REGEX) {
    console.error("Budget exceeded");
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
