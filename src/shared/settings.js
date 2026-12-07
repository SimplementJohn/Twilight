/* Twilight — shared settings helpers (content scripts, background, popup). */
(function (g) {
  "use strict";
  if (g.TwilightSettings) return;

  const DEFAULTS = { enabled: true, excluded: [] };

  /** Hostname from a URL, lowercased, without "www.". null for unsupported pages. */
  function normalizeHost(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== "http:" && u.protocol !== "https:") return null;
      return cleanHost(u.hostname);
    } catch (e) {
      return null;
    }
  }

  function cleanHost(host) {
    return (host || "").toLowerCase().replace(/^www\./, "") || null;
  }

  /** Entry of the list that excludes host (exact or parent domain), or null. */
  function matchExcluded(host, list) {
    if (!host || !Array.isArray(list)) return null;
    for (const e of list) {
      if (host === e || host.endsWith("." + e)) return e;
    }
    return null;
  }

  function isExcluded(host, list) {
    return matchExcluded(host, list) !== null;
  }

  async function getSettings() {
    const s = await chrome.storage.sync.get(DEFAULTS);
    return {
      enabled: s.enabled !== false,
      excluded: Array.isArray(s.excluded) ? s.excluded : [],
    };
  }

  async function setEnabled(enabled) {
    await chrome.storage.sync.set({ enabled: !!enabled });
  }

  /** active=false adds host to the exclusion list; active=true removes every entry that matches it. */
  async function setSiteActive(host, active) {
    if (!host) return;
    const { excluded } = await getSettings();
    let next;
    if (active) {
      next = excluded.filter((e) => !(host === e || host.endsWith("." + e)));
    } else {
      next = excluded.includes(host) ? excluded : [...excluded, host].sort();
    }
    await chrome.storage.sync.set({ excluded: next });
  }

  async function toggleSite(host) {
    if (!host) return;
    const { excluded } = await getSettings();
    await setSiteActive(host, isExcluded(host, excluded));
  }

  async function removeExcluded(entry) {
    const { excluded } = await getSettings();
    await chrome.storage.sync.set({ excluded: excluded.filter((e) => e !== entry) });
  }

  /* ---------- "Pause sur ce site": sync `paused` [hosts], read by every tool on top of its own list ---------- */

  let pausedCache = [];
  const asList = (v) => (Array.isArray(v) ? v.filter((h) => typeof h === "string" && h) : []);
  const hasStorage = typeof chrome !== "undefined" && chrome.storage && chrome.storage.sync;
  const pausedReady = hasStorage
    ? chrome.storage.sync.get({ paused: [] }).then((r) => (pausedCache = asList(r.paused)), () => pausedCache)
    : Promise.resolve(pausedCache);
  // Registered before any tool listener (this file loads first): tools reacting to a `paused`
  // change already see the new list through pausedList() / isPaused().
  if (hasStorage) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "sync" && changes.paused) pausedCache = asList(changes.paused.newValue);
    });
  }

  /** Current paused hosts (cached, kept in sync). */
  function pausedList() {
    return pausedCache;
  }

  async function getPaused() {
    await pausedReady;
    return pausedCache;
  }

  function isPaused(host, list) {
    return matchExcluded(host, list || pausedCache) !== null;
  }

  /** Content scripts: host of the top page (an iframe follows the page it is in). */
  function topHost() {
    let h = "";
    try {
      h = location.hostname;
      if (window.top !== window) {
        const a = location.ancestorOrigins;
        h = a && a.length ? new URL(a[a.length - 1]).hostname : window.top.location.hostname;
      }
    } catch (e) {}
    return cleanHost(h);
  }

  /** paused=true adds host; false removes every entry covering it (parents included). */
  async function setPaused(host, paused) {
    if (!host) return;
    const r = await chrome.storage.sync.get({ paused: [] });
    const cur = asList(r.paused);
    const next = paused
      ? cur.includes(host) ? cur : [...cur, host].sort()
      : cur.filter((e) => !(host === e || host.endsWith("." + e)));
    pausedCache = next;
    await chrome.storage.sync.set({ paused: next });
  }

  g.TwilightSettings = {
    pausedReady,
    pausedList,
    getPaused,
    isPaused,
    setPaused,
    topHost,
    DEFAULTS,
    normalizeHost,
    cleanHost,
    matchExcluded,
    isExcluded,
    getSettings,
    setEnabled,
    setSiteActive,
    toggleSite,
    removeExcluded,
  };
})(globalThis);
