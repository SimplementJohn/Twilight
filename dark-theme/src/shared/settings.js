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

  g.TwilightSettings = {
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
