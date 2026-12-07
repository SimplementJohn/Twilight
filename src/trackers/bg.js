/* Twilight — tracker blocker, background part (learns like Privacy Badger, own code).
 *
 * Learning (observe-only webRequest): a third-party base domain is "tracking" on a site when
 * it sends or receives a high-entropy cookie there, or when the page sends it a ping/beacon.
 * Seen tracking on >= 3 distinct first-party sites -> "block" ("cookieblock" if yellowlisted).
 * Yellowlisted subdomains of a blocked base are cookieblocked (cookies stripped both ways).
 * States: allow < cookieblock < block. User overrides always win. Seed: EFF badger-sett.
 *
 * Storage: chrome.storage.local "trackers"
 *   {enabled, snitch{base:[sites]}, actions{domain:"block"|"cookieblock"}, learned[base],
 *    user{domain:action}, disabled[host], seedVersion, referrer, webrtc}
 *   referrer: also strip Referer towards cookieblocked domains; webrtc: chrome.privacy
 *   webRTCIPHandlingPolicy = default_public_interface_only (browser-wide, not per site).
 *   Only base domains / hostnames are stored, never URLs. Writes debounced (2 s).
 * Per-tab view: chrome.storage.session "trTabs" (survives the service worker sleeping).
 *
 * DNR: dynamic rule ids 2000-2999 only, priorities >= 2000000, rebuilt atomically (250 ms debounce).
 *   No allow rules: per-site disable = excludedInitiatorDomains, exceptions = excludedRequestDomains.
 *
 * Messages (extension pages only): tr-state, tr-set, tr-domain, tr-site, tr-reset.
 * API for background.js: TwilightTrackers.blockedCount(tabId), .onCount(fn(tabId, n)). */
(function (g) {
  "use strict";
  if (g.TwilightTrackers) return;

  const PSL = g.TwilightPSL;
  const KEY = "trackers";
  const TABS_KEY = "trTabs";
  const HASH_KEY = "trRulesHash";
  const ID_MIN = 2000;
  const ID_MAX = 2999;
  const PRIO = { block: 2000300, blockNested: 2000310, cookie: 2000200, cookieNested: 2000210 };
  const THRESHOLD = 3; // distinct first-party sites
  const MAX_SITES = 10; // sites remembered per tracker
  const CHUNK = 20000; // max domains per rule
  const MIN_BITS = 32; // cookie value entropy considered identifying
  const MAX_TAB_DOMAINS = 300;

  const RANK = { block: 2, cookieblock: 1, allow: 0 };
  const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

  /* ---------- State ---------- */

  let st = blank();
  let yellow = new Set();
  const ownerOf = new Map(); // base -> group
  const ownerDomains = {}; // group -> [bases]
  let seedCache = null;

  function blank() {
    return { enabled: true, snitch: {}, actions: {}, learned: [], user: {}, disabled: [], seedVersion: "",
      webrtc: false, referrer: true };
  }

  const url = (p) => chrome.runtime.getURL(p);
  async function loadJson(p) {
    const r = await fetch(url(p));
    return r.json();
  }

  async function getSeed() {
    if (!seedCache) seedCache = await loadJson("src/trackers/seed.json");
    return seedCache;
  }

  /* ---------- Domain helpers ---------- */

  function hostOf(u) {
    if (!u || typeof u !== "string") return "";
    try {
      const x = new URL(u);
      if (x.protocol !== "http:" && x.protocol !== "https:") return "";
      return x.hostname.toLowerCase().replace(/\.$/, "");
    } catch (e) {
      return "";
    }
  }

  const clean = (h) => String(h || "").toLowerCase().trim().replace(/^www\./, "").replace(/\.$/, "");
  const base = (h) => PSL.base(h);
  function parentOf(d) {
    const i = d.indexOf(".");
    return i < 0 ? "" : d.slice(i + 1);
  }

  function isYellow(d) {
    for (let l = d; l && l.includes("."); l = parentOf(l)) if (yellow.has(l)) return true;
    return false;
  }

  function sameOwner(a, b) {
    const o = ownerOf.get(a);
    return !!o && o === ownerOf.get(b);
  }

  function thirdParty(reqHost, fpHost) {
    const rb = base(reqHost);
    const fb = base(fpHost);
    return !!rb && !!fb && rb !== fb && !sameOwner(rb, fb);
  }

  function disabledEntry(host) {
    host = clean(host);
    for (const e of st.disabled) if (host === e || host.endsWith("." + e)) return e;
    return null;
  }

  /** Twilight paused on this site ("Pause sur ce site", shared sync list). */
  const isPaused = (host) => !!(g.TwilightSettings && g.TwilightSettings.isPaused(clean(host)));
  const siteOff = (host) => !!disabledEntry(host) || isPaused(host);

  /* ---------- Effective state ---------- */

  let effCache = new Map();
  function invalidate() {
    effCache = new Map();
  }

  /** "block" | "cookieblock" | "allow" for a hostname: nearest user override on the chain up to
   *  the base wins, else nearest heuristic action; a yellowlisted host under a block is cookieblocked. */
  function eff(d) {
    if (!d) return "allow";
    const hit = effCache.get(d);
    if (hit) return hit;
    const b = base(d);
    const levels = [];
    for (let l = d; l; l = parentOf(l)) {
      levels.push(l);
      if (l === b) break;
    }
    let out = null;
    for (const l of levels) {
      if (st.user[l]) {
        out = st.user[l];
        break;
      }
    }
    if (!out) {
      for (const l of levels) {
        const a = st.actions[l];
        if (a) {
          out = a === "block" && isYellow(d) ? "cookieblock" : a;
          break;
        }
      }
    }
    out = out || "allow";
    if (effCache.size > 20000) effCache.clear();
    effCache.set(d, out);
    return out;
  }

  /** State of the parent level (the base has none: its parent is a public suffix). */
  function parentEff(d) {
    return base(d) === d ? "allow" : eff(parentOf(d));
  }

  function hasAncestorState(d, state) {
    const b = base(d);
    for (let l = d; l && l !== b; ) {
      l = parentOf(l);
      if (l && eff(l) === state) return true;
    }
    return false;
  }

  /** Mirrors the DNR rules: would a request to reqHost from initiatorHost be blocked by us? */
  function wouldBlock(reqHost, initiatorHost) {
    if (!st.enabled || !reqHost || !initiatorHost) return false;
    if (base(reqHost) === base(initiatorHost)) return false;
    if (sameOwner(base(reqHost), base(initiatorHost))) return false;
    if (siteOff(initiatorHost)) return false;
    return eff(reqHost) === "block";
  }

  /* ---------- Cookie entropy (own estimate) ---------- */

  const LOW = new Set(["true", "false", "yes", "no", "on", "off", "null", "undefined", "none", "nan",
    "accept", "accepted", "deny", "denied", "granted", "dismiss", "dismissed", "light", "dark", "auto"]);

  function shannon(s) {
    const f = new Map();
    for (const c of s) f.set(c, (f.get(c) || 0) + 1);
    let h = 0;
    for (const n of f.values()) {
      const p = n / s.length;
      h -= p * Math.log2(p);
    }
    return h;
  }

  /** Estimated bits of identifying information in a cookie value (0 = obviously not an id). */
  function entropy(raw) {
    let v = String(raw == null ? "" : raw).trim().replace(/^"(.*)"$/, "$1");
    try {
      v = decodeURIComponent(v);
    } catch (e) {}
    if (!v || LOW.has(v.toLowerCase())) return 0;
    if (/^\d+$/.test(v)) {
      if (v.length < 8) return 0; // counters, flags, small ids
      if (/^1\d{9}(\d{3})?$/.test(v)) return 0; // unix timestamps (s or ms)
    }
    if (/^[a-z]{2,3}([-_][a-z]{2,4})?$/i.test(v)) return 0; // language / country codes
    if (v.length <= 24 && /^[a-z]+([-_ .,:][a-z]+)*$/i.test(v)) return 0; // plain words
    let cs;
    if (/^\d+$/.test(v)) cs = 10;
    else if (/^[0-9a-f]+$/.test(v) || /^[0-9A-F]+$/.test(v)) cs = 16;
    else if (/^[0-9a-z]+$/.test(v) || /^[0-9A-Z]+$/.test(v)) cs = 36;
    else if (/^[0-9a-zA-Z]+$/.test(v)) cs = 62;
    else if (/^[0-9a-zA-Z+/=_-]+$/.test(v)) cs = 64;
    else cs = 95;
    // Per-character bits: the charset bound, capped by what the value actually shows (repeats).
    return v.length * Math.min(Math.log2(cs), shannon(v) + 1);
  }

  const identifying = (v) => entropy(v) >= MIN_BITS;

  function cookiePairs(header) {
    const out = [];
    for (const part of String(header || "").split(";")) {
      const i = part.indexOf("=");
      if (i > 0) out.push([part.slice(0, i).trim(), part.slice(i + 1).trim()]);
    }
    return out;
  }

  /** Set-Cookie: only the first "name=value" of each line (attributes ignored). */
  function setCookieValues(header) {
    const out = [];
    for (const line of String(header || "").split("\n")) {
      const first = line.split(";")[0];
      const i = first.indexOf("=");
      if (i > 0) out.push(first.slice(i + 1).trim());
    }
    return out;
  }

  /* ---------- Persistence ---------- */

  let saveTimer = 0;
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      chrome.storage.local.set({ [KEY]: st }).catch(() => {});
    }, 2000);
  }

  /* ---------- Seed ---------- */

  function addSite(b, site) {
    const sites = st.snitch[b] || (st.snitch[b] = []);
    if (sites.includes(site)) return false;
    if (sites.length >= MAX_SITES) return false;
    sites.push(site);
    return true;
  }

  function mergeSeed(seed, reset) {
    if (reset) {
      st.snitch = {};
      st.actions = {};
      st.learned = [];
    }
    for (const b of seed.block || []) {
      if (!st.actions[b]) st.actions[b] = isYellow(b) ? "cookieblock" : "block";
    }
    for (const d of seed.cookieblock || []) {
      if (!st.actions[d]) st.actions[d] = "cookieblock";
    }
    for (const [b, arr] of Object.entries(seed.snitch || {})) {
      if (!Array.isArray(arr)) continue;
      for (const site of arr.slice(1)) addSite(b, site);
    }
    st.seedVersion = String(seed.version || "");
    invalidate();
  }

  /* ---------- Learning ---------- */

  function record(reqHost, fpHost, reason) {
    if (!st.enabled || siteOff(fpHost)) return;
    const b = base(reqHost);
    const site = base(fpHost);
    if (!b || !site || !DOMAIN_RE.test(b)) return;
    if (addSite(b, site)) scheduleSave();
    if (!st.actions[b] && st.snitch[b].length >= THRESHOLD) {
      st.actions[b] = isYellow(b) ? "cookieblock" : "block";
      if (!st.learned.includes(b)) st.learned.push(b);
      invalidate();
      scheduleSave();
      scheduleRebuild();
    }
  }

  /* ---------- Per-tab view ---------- */

  const tabs = new Map(); // tabId -> {host, blocked, d:{host:{c, b, r[]}}}
  let tabsTimer = 0;
  function saveTabs() {
    clearTimeout(tabsTimer);
    tabsTimer = setTimeout(() => {
      const o = {};
      for (const [id, t] of tabs) o[id] = t;
      if (chrome.storage.session) chrome.storage.session.set({ [TABS_KEY]: o }).catch(() => {});
    }, 1000);
  }

  const countFns = new Set();
  const countTimers = new Map();
  function notifyCount(tabId) {
    if (countTimers.has(tabId)) return;
    countTimers.set(tabId, setTimeout(() => {
      countTimers.delete(tabId);
      const n = blockedCount(tabId);
      for (const fn of countFns) {
        try {
          fn(tabId, n);
        } catch (e) {}
      }
    }, 250));
  }

  function blockedCount(tabId) {
    const t = tabs.get(tabId);
    return t ? t.blocked : 0;
  }

  function newTab(host) {
    return { host, blocked: 0, d: {} };
  }

  function entry(t, host) {
    let e = t.d[host];
    if (!e) {
      if (Object.keys(t.d).length >= MAX_TAB_DOMAINS) return null;
      e = t.d[host] = { c: 0, b: false, r: [] };
    }
    return e;
  }

  function addReason(e, r) {
    if (e && !e.r.includes(r)) e.r.push(r);
  }

  /** Tab context for a request: first-party host + initiator host. Creates the tab entry if the
   *  worker woke up without it. */
  function context(details) {
    if (details.tabId === undefined || details.tabId < 0) return null;
    const init = hostOf(details.initiator) || hostOf(details.documentUrl) || hostOf(details.originUrl);
    let t = tabs.get(details.tabId);
    if (!t) {
      const top = Array.isArray(details.frameAncestors) && details.frameAncestors.length
        ? hostOf(details.frameAncestors[details.frameAncestors.length - 1].url) : "";
      const fp = top || init;
      if (!fp) return null;
      t = newTab(fp);
      tabs.set(details.tabId, t);
    }
    return { t, fp: t.host, init: init || t.host };
  }

  const counted = new Set(); // requestIds already counted as blocked
  function markCounted(id) {
    counted.add(id);
    if (counted.size > 2000) counted.delete(counted.values().next().value);
  }

  /* ---------- webRequest listeners (observe only) ---------- */

  const FILTER = { urls: ["<all_urls>"] };
  const wr = chrome.webRequest;

  function extra(opts, enumObj) {
    return enumObj && enumObj.EXTRA_HEADERS ? [...opts, "extraHeaders"] : opts;
  }

  let ready = null;

  wr.onBeforeRequest.addListener((details) => {
    if (!ready) return;
    ready.then(() => onRequest(details)).catch(() => {});
  }, FILTER);

  function onRequest(details) {
    const host = hostOf(details.url);
    if (!host || details.tabId === undefined || details.tabId < 0) return;
    if (details.type === "main_frame") {
      // A prerendered page is not the visible one: keep judging requests against the current page.
      if (details.documentLifecycle === "prerender") return;
      tabs.set(details.tabId, newTab(host));
      saveTabs();
      notifyCount(details.tabId);
      return;
    }
    const ctx = context(details);
    if (!ctx || !thirdParty(host, ctx.fp)) return;
    const e = entry(ctx.t, host);
    if (!e) return;
    e.c++;
    if (wouldBlock(host, ctx.init)) {
      e.b = true;
      ctx.t.blocked++;
      markCounted(details.requestId);
      notifyCount(details.tabId);
    } else if (details.type === "ping" || details.type === "beacon") {
      addReason(e, "beacon");
      record(host, ctx.fp, "beacon");
    }
    saveTabs();
  }

  // Requests blocked before webRequest saw them (browser-dependent ordering): count them here.
  wr.onErrorOccurred.addListener((details) => {
    if (!ready || !/BLOCKED_BY_CLIENT/i.test(details.error || "")) return;
    ready.then(() => {
      if (counted.has(details.requestId) || details.type === "main_frame") return;
      const host = hostOf(details.url);
      const ctx = context(details);
      if (!ctx || !host || !thirdParty(host, ctx.fp) || !wouldBlock(host, ctx.init)) return;
      const e = entry(ctx.t, host);
      if (!e) return;
      e.c++;
      e.b = true;
      ctx.t.blocked++;
      markCounted(details.requestId);
      notifyCount(details.tabId);
      saveTabs();
    }).catch(() => {});
  }, FILTER);

  function cookieSignal(details, values) {
    const host = hostOf(details.url);
    if (!host) return;
    const ctx = context(details);
    if (!ctx || !thirdParty(host, ctx.fp)) return;
    if (!values.some(identifying)) return;
    const e = entry(ctx.t, host);
    addReason(e, "cookie");
    if (details.type === "image") addReason(e, "pixel");
    record(host, ctx.fp, "cookie");
    saveTabs();
  }

  try {
    wr.onBeforeSendHeaders.addListener((details) => {
      if (!ready) return;
      const h = (details.requestHeaders || []).find((x) => x.name.toLowerCase() === "cookie");
      if (!h || !h.value) return;
      const values = cookiePairs(h.value).map((p) => p[1]);
      ready.then(() => cookieSignal(details, values)).catch(() => {});
    }, FILTER, extra(["requestHeaders"], wr.OnBeforeSendHeadersOptions));
  } catch (e) {
    console.warn("Twilight trackers: onBeforeSendHeaders", e);
  }

  try {
    wr.onHeadersReceived.addListener((details) => {
      if (!ready) return;
      const values = [];
      for (const h of details.responseHeaders || []) {
        if (h.name.toLowerCase() === "set-cookie" && h.value) values.push(...setCookieValues(h.value));
      }
      if (!values.length) return;
      ready.then(() => cookieSignal(details, values)).catch(() => {});
    }, FILTER, extra(["responseHeaders"], wr.OnHeadersReceivedOptions));
  } catch (e) {
    console.warn("Twilight trackers: onHeadersReceived", e);
  }

  chrome.tabs.onRemoved.addListener((tabId) => {
    // Closing a tab can wake the worker: delete after the session restore, or the tab comes back.
    Promise.resolve(ready).then(() => {
      if (tabs.delete(tabId)) saveTabs();
    });
  });

  /* ---------- DNR rules ---------- */

  function chunks(arr, n) {
    const out = [];
    for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
    return out;
  }

  function underAny(d, rootSet) {
    for (let l = parentOf(d); l && l.includes("."); l = parentOf(l)) if (rootSet.has(l)) return true;
    return false;
  }

  /** Full rule set for the current state (ids from 2000). */
  function buildRules() {
    if (!st.enabled) return [];
    const K = new Set();
    for (const d of Object.keys(st.actions)) K.add(d);
    for (const d of Object.keys(st.user)) K.add(d);
    for (const d of yellow) K.add(d);

    const groups = new Map(); // group -> {block, blockNested, cb, cbNested}
    const grp = (d) => {
      const k = ownerOf.get(base(d)) || "";
      if (!groups.has(k)) groups.set(k, { block: [], blockNested: [], cb: [], cbNested: [] });
      return groups.get(k);
    };
    const blockExc = [];
    const cbExc = [];
    for (const d of K) {
      if (!DOMAIN_RE.test(d)) continue;
      const e = eff(d);
      const pe = parentEff(d);
      if (e === "block" && pe !== "block") grp(d)[hasAncestorState(d, "block") ? "blockNested" : "block"].push(d);
      if (e !== "block" && pe === "block") blockExc.push(d);
      if (e === "cookieblock" && pe !== "cookieblock") grp(d)[hasAncestorState(d, "cookieblock") ? "cbNested" : "cb"].push(d);
      if (e === "allow" && pe === "cookieblock") cbExc.push(d);
    }

    const rules = [];
    let id = ID_MIN;
    const paused = g.TwilightSettings ? g.TwilightSettings.pausedList() : [];
    const disabled = [...new Set([...st.disabled, ...paused])].filter((h) => DOMAIN_RE.test(h));
    const add = (priority, action, domains, excluded, groupKey) => {
      if (!domains.length) return;
      const set = new Set(domains);
      const exc = excluded.filter((x) => underAny(x, set)).sort();
      const initEx = [...disabled, ...(groupKey ? ownerDomains[groupKey] || [] : [])];
      for (const part of chunks(domains.sort(), CHUNK)) {
        if (id > ID_MAX) return;
        const condition = { requestDomains: part, domainType: "thirdParty", excludedResourceTypes: ["main_frame"] };
        if (exc.length) condition.excludedRequestDomains = exc.slice(0, CHUNK);
        if (initEx.length) condition.excludedInitiatorDomains = [...new Set(initEx)].sort();
        rules.push({ id: id++, priority, action, condition });
      }
    };
    const BLOCK = { type: "block" };
    // Tolerated trackers (cookieblock): no cookies, and no Referer when the option is on
    // (blocked ones send nothing at all). Video downloads set their own Referer at 3e6.
    const STRIP = {
      type: "modifyHeaders",
      requestHeaders: [{ header: "cookie", operation: "remove" }, ...(st.referrer ? [{ header: "referer", operation: "remove" }] : [])],
      responseHeaders: [{ header: "set-cookie", operation: "remove" }],
    };
    const keys = [...groups.keys()].sort();
    for (const k of keys) {
      const gr = groups.get(k);
      add(PRIO.block, BLOCK, gr.block, blockExc, k);
      add(PRIO.blockNested, BLOCK, gr.blockNested, blockExc, k);
      add(PRIO.cookie, STRIP, gr.cb, cbExc, k);
      add(PRIO.cookieNested, STRIP, gr.cbNested, cbExc, k);
    }
    return rules;
  }

  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36) + ":" + s.length;
  }

  let rebuildTimer = 0;
  let rebuildChain = Promise.resolve();
  function scheduleRebuild() {
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      rebuildChain = rebuildChain.then(rebuild, rebuild);
    }, 250);
  }

  async function rebuild(force) {
    const dnr = chrome.declarativeNetRequest;
    if (!dnr) return;
    try {
      const addRules = buildRules();
      const h = hash(JSON.stringify(addRules));
      const existing = await dnr.getDynamicRules();
      const ours = existing.filter((r) => r.id >= ID_MIN && r.id <= ID_MAX);
      if (force !== true && chrome.storage.session) {
        const prev = (await chrome.storage.session.get(HASH_KEY))[HASH_KEY];
        if (prev === h && ours.length === addRules.length) return;
      }
      await dnr.updateDynamicRules({ removeRuleIds: ours.map((r) => r.id), addRules });
      if (chrome.storage.session) await chrome.storage.session.set({ [HASH_KEY]: h });
    } catch (e) {
      console.warn("Twilight trackers: DNR update failed", e);
    }
  }

  /* ---------- Init ---------- */

  async function init() {
    await PSL.ready;
    if (g.TwilightSettings) await g.TwilightSettings.pausedReady;
    try {
      const y = await loadJson("src/trackers/yellowlist.json");
      yellow = new Set(y.domains || []);
      for (const [k, list] of Object.entries(y.owners || {})) {
        ownerDomains[k] = list;
        for (const d of list) ownerOf.set(d, k);
      }
    } catch (e) {
      console.warn("Twilight trackers: yellowlist", e);
    }
    const saved = (await chrome.storage.local.get(KEY))[KEY];
    if (saved && typeof saved === "object") {
      st = Object.assign(blank(), saved);
      for (const k of ["snitch", "actions", "user"]) if (!st[k] || typeof st[k] !== "object") st[k] = {};
      for (const k of ["learned", "disabled"]) if (!Array.isArray(st[k])) st[k] = [];
      st.webrtc = st.webrtc === true;
      st.referrer = st.referrer !== false;
    }
    applyWebrtc();
    try {
      const seed = await getSeed();
      if (String(seed.version) !== st.seedVersion) {
        mergeSeed(seed, false);
        scheduleSave();
      }
    } catch (e) {
      console.warn("Twilight trackers: seed", e);
    }
    if (chrome.storage.session) {
      const o = (await chrome.storage.session.get(TABS_KEY))[TABS_KEY] || {};
      for (const [id, t] of Object.entries(o)) if (!tabs.has(+id) && t && t.d) tabs.set(+id, t);
    }
    invalidate();
    scheduleRebuild();
  }

  ready = init().catch((e) => console.warn("Twilight trackers: init", e));

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" || !changes.paused) return;
    Promise.resolve(ready).then(() => {
      invalidate();
      scheduleRebuild();
    });
  });

  /* ---------- WebRTC: hide the local IP (browser-wide setting, chrome.privacy) ---------- */

  const webrtcSetting = () =>
    chrome.privacy && chrome.privacy.network && chrome.privacy.network.webRTCIPHandlingPolicy;
  const OURS = ["controllable_by_this_extension", "controlled_by_this_extension"];

  /** "on" | "off" | "other" (another extension or a policy controls it) | "unsupported". */
  async function webrtcStatus() {
    const s = webrtcSetting();
    if (!s) return "unsupported";
    try {
      const d = await s.get({});
      if (!OURS.includes(d.levelOfControl)) return "other";
      return d.levelOfControl === "controlled_by_this_extension" ? "on" : "off";
    } catch (e) {
      return "unsupported";
    }
  }

  /** default_public_interface_only: WebRTC keeps working (calls), local addresses are not exposed. */
  async function applyWebrtc() {
    const s = webrtcSetting();
    if (!s) return;
    try {
      const d = await s.get({});
      if (!OURS.includes(d.levelOfControl)) return;
      if (st.webrtc && st.enabled) await s.set({ value: "default_public_interface_only" });
      else if (d.levelOfControl === "controlled_by_this_extension") await s.clear({});
    } catch (e) {
      console.warn("Twilight trackers: WebRTC", e);
    }
  }

  /* ---------- Popup API ---------- */

  async function hostForTab(tabId) {
    const t = tabs.get(tabId);
    if (t && t.host) return t.host;
    try {
      const tab = await chrome.tabs.get(tabId);
      return hostOf(tab.url || "");
    } catch (e) {
      return "";
    }
  }

  async function state(tabId) {
    await ready;
    const host = tabId !== undefined && tabId !== null ? await hostForTab(tabId) : "";
    const t = tabs.get(tabId);
    const counts = { blocked: 0, cookieblocked: 0, allowed: 0 };
    const domains = [];
    if (t && t.host === host) {
      for (const [d, e] of Object.entries(t.d)) {
        const s = eff(d);
        const b = base(d);
        domains.push({
          domain: d,
          base: b,
          state: s,
          user: st.user[d] || null,
          reasons: e.r.slice(),
          blocked: !!e.b,
          count: e.c,
          sites: (st.snitch[b] || []).length,
        });
        if (s === "block") counts.blocked++;
        else if (s === "cookieblock") counts.cookieblocked++;
        else counts.allowed++;
      }
    }
    domains.sort((a, b) => RANK[b.state] - RANK[a.state] || b.reasons.length - a.reasons.length
      || b.count - a.count || a.domain.localeCompare(b.domain));
    return {
      enabled: st.enabled,
      siteEnabled: !host || !disabledEntry(host),
      paused: !!host && isPaused(host),
      host: clean(host) || null,
      domains,
      counts,
      blockedRequests: t ? t.blocked : 0,
      learned: st.learned.length,
      known: Object.keys(st.actions).length,
      seedVersion: st.seedVersion,
      referrer: st.referrer,
      webrtc: st.webrtc,
      webrtcStatus: await webrtcStatus(),
    };
  }

  function changed() {
    invalidate();
    scheduleSave();
    scheduleRebuild();
  }

  /** tr-set: any of {enabled, webrtc, referrer}. */
  async function setOptions(msg) {
    if (typeof msg.enabled === "boolean") st.enabled = msg.enabled;
    if (typeof msg.referrer === "boolean") st.referrer = msg.referrer;
    if (typeof msg.webrtc === "boolean") st.webrtc = msg.webrtc;
    changed();
    await applyWebrtc();
  }

  function setEnabled(enabled) {
    st.enabled = !!enabled;
    changed();
    applyWebrtc();
  }

  function setDomain(domain, action) {
    domain = String(domain || "").toLowerCase().trim().replace(/\.$/, "");
    if (!DOMAIN_RE.test(domain)) throw new Error("domaine invalide");
    if (action === "reset") delete st.user[domain];
    else if (action in RANK) st.user[domain] = action;
    else throw new Error("action invalide");
    changed();
  }

  function setSite(host, enabled) {
    host = clean(host);
    if (!host || !DOMAIN_RE.test(host)) throw new Error("site invalide");
    if (enabled) st.disabled = st.disabled.filter((e) => !(host === e || host.endsWith("." + e)));
    else if (!disabledEntry(host)) st.disabled = [...st.disabled, host].sort();
    changed();
  }

  async function resetLearning() {
    mergeSeed(await getSeed(), true);
    changed();
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("tr-")) return false;
    if (!(sender.url || "").startsWith(url(""))) return false;
    let p;
    switch (msg.type) {
      case "tr-state":
        p = state(msg.tabId);
        break;
      case "tr-set":
        p = ready.then(() => setOptions(msg)).then(() => state(msg.tabId));
        break;
      case "tr-domain":
        p = ready.then(() => setDomain(msg.domain, msg.action)).then(() => state(msg.tabId));
        break;
      case "tr-site":
        p = ready.then(() => setSite(msg.host, msg.enabled)).then(() => state(msg.tabId));
        break;
      case "tr-reset":
        p = ready.then(resetLearning).then(() => state(msg.tabId));
        break;
      default:
        return false;
    }
    p.then((r) => sendResponse(r), (e) => sendResponse({ error: String((e && e.message) || e) }));
    return true;
  });

  g.TwilightTrackers = {
    get ready() { return ready; },
    blockedCount,
    onCount(fn) { countFns.add(fn); return () => countFns.delete(fn); },
    state,
    /** Would our own rules block this request? (adblock uses it to avoid counting a block twice) */
    wouldBlock: (reqHost, initiatorHost) => wouldBlock(reqHost, initiatorHost),
    // exposed for tests
    _t: { entropy, eff, buildRules, record, mergeSeed, wouldBlock, thirdParty, setDomain, setSite,
      setEnabled, get st() { return st; }, onRequest, cookieSignal, tabs },
  };
})(globalThis);
