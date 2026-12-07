/* Twilight — cookie banners, background part.
 * Settings: chrome.storage.sync "cookies" {enabled, excluded[]} (same host semantics as the
 * dark theme). Stats: chrome.storage.local "cookiesStats" {total, perHost{host:{count,last,cmp}}}.
 * Per-tab state (what was refused on the current page) in chrome.storage.session, so it
 * survives the service worker going to sleep.
 * Messages: ck-handled (content script), ck-state / ck-set / ck-site / ck-remove / ck-retry (popup). */
(function (g) {
  "use strict";
  if (g.TwilightCookies) return;

  const S = g.TwilightSettings;
  const KEY = "cookies";
  const STATS = "cookiesStats";
  const TABS = "ckTabs";
  const MAX_HOSTS = 500;

  /* ---------- Settings ---------- */

  async function getSettings() {
    const s = (await chrome.storage.sync.get(KEY))[KEY] || {};
    return { enabled: s.enabled !== false, excluded: Array.isArray(s.excluded) ? s.excluded : [] };
  }

  async function saveSettings(next) {
    await chrome.storage.sync.set({ [KEY]: { enabled: next.enabled !== false, excluded: next.excluded || [] } });
  }

  async function setEnabled(enabled) {
    const s = await getSettings();
    s.enabled = !!enabled;
    await saveSettings(s);
  }

  /** enabled=false adds host to the exclusion list; enabled=true removes every entry covering it. */
  async function setSiteEnabled(host, enabled) {
    host = S.cleanHost(host);
    if (!host) return;
    const s = await getSettings();
    if (enabled) s.excluded = s.excluded.filter((e) => !(host === e || host.endsWith("." + e)));
    else if (!s.excluded.includes(host)) s.excluded = [...s.excluded, host].sort();
    await saveSettings(s);
  }

  async function removeExcluded(entry) {
    const s = await getSettings();
    s.excluded = s.excluded.filter((e) => e !== entry);
    await saveSettings(s);
  }

  /* ---------- Stats (writes serialized) ---------- */

  let queue = Promise.resolve();
  const serial = (fn) => (queue = queue.then(fn, fn));

  async function addStatRaw(host, cmp) {
    {
      const st = (await chrome.storage.local.get(STATS))[STATS] || {};
      const perHost = st.perHost && typeof st.perHost === "object" ? st.perHost : {};
      const h = perHost[host] || { count: 0 };
      perHost[host] = { count: (h.count || 0) + 1, last: Date.now(), cmp: cmp || h.cmp || "" };
      const keys = Object.keys(perHost);
      if (keys.length > MAX_HOSTS) {
        keys.sort((a, b) => (perHost[a].last || 0) - (perHost[b].last || 0));
        for (const k of keys.slice(0, keys.length - MAX_HOSTS)) delete perHost[k];
      }
      await chrome.storage.local.set({ [STATS]: { total: (st.total || 0) + 1, perHost } });
    }
  }

  async function getStats() {
    const st = (await chrome.storage.local.get(STATS))[STATS] || {};
    return { total: st.total || 0, perHost: st.perHost || {} };
  }

  /* ---------- Per-tab state ---------- */

  const area = chrome.storage.session || chrome.storage.local;

  async function tabSetRaw(tabId, value) {
    const t = (await area.get(TABS))[TABS] || {};
    if (value) t[tabId] = value;
    else if (t[tabId]) delete t[tabId];
    else return;
    await area.set({ [TABS]: t });
  }
  const tabSet = (tabId, value) => serial(() => tabSetRaw(tabId, value));

  async function tabGet(tabId) {
    const t = (await area.get(TABS))[TABS] || {};
    return t[tabId] || null;
  }

  function onHandled(msg, sender) {
    return serial(() => handledRaw(msg, sender));
  }

  async function handledRaw(msg, sender) {
    const tab = sender.tab;
    if (!tab || tab.id == null || tab.id < 0) return;
    const host = S.cleanHost(msg.host) || S.normalizeHost(tab.url || "");
    if (!host) return;
    const cmp = String(msg.cmp || "").slice(0, 60);
    const method = ["click", "settings", "hidden"].includes(msg.method) ? msg.method : "click";
    const prev = await tabGet(tab.id);
    // One count per page; a real refusal (from the CMP iframe) wins over a parent's "hidden".
    if (prev && prev.url === tab.url && (prev.method !== "hidden" || method === "hidden")) return;
    await tabSetRaw(tab.id, { cmp, method, host, url: tab.url || "", at: Date.now() });
    if (!prev || prev.url !== tab.url) await addStatRaw(host, cmp);
  }

  // A new top-level page clears the tab's state.
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (info.status === "loading" && info.url) tabSet(tabId, null);
  });
  chrome.tabs.onRemoved.addListener((tabId) => tabSet(tabId, null));

  async function state(tabId) {
    let url = "";
    try {
      url = (await chrome.tabs.get(tabId)).url || "";
    } catch (e) {}
    const host = S.normalizeHost(url);
    const s = await getSettings();
    const st = await getStats();
    const t = tabId != null ? await tabGet(tabId) : null;
    const handled = t && t.url === url ? { cmp: t.cmp, method: t.method } : null;
    return {
      enabled: s.enabled,
      siteEnabled: !!host && !S.matchExcluded(host, s.excluded),
      paused: !!host && S.isPaused(host, await S.getPaused()),
      excludedBy: host ? S.matchExcluded(host, s.excluded) : null,
      excluded: s.excluded,
      host,
      supported: !!host,
      handledOnTab: handled,
      total: st.total,
      hostCount: host && st.perHost[host] ? st.perHost[host].count : 0,
    };
  }

  async function retry(tabId) {
    if (tabId == null) return false;
    await tabSet(tabId, null);
    try {
      await chrome.tabs.sendMessage(tabId, { type: "ck-retry" }); // every frame of the tab
      return true;
    } catch (e) {
      return false; // no content script (internal page, or tab opened before install)
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("ck-")) return false;
    const fromPage = (sender.url || "").startsWith(chrome.runtime.getURL(""));
    let p;
    switch (msg.type) {
      case "ck-handled":
        if (fromPage) return false;
        onHandled(msg, sender).catch(() => {});
        return false;
      case "ck-state":
        p = state(msg.tabId);
        break;
      case "ck-set":
        p = setEnabled(msg.enabled).then(() => state(msg.tabId));
        break;
      case "ck-site":
        p = setSiteEnabled(msg.host, msg.enabled).then(() => state(msg.tabId));
        break;
      case "ck-remove":
        p = removeExcluded(msg.entry).then(() => state(msg.tabId));
        break;
      case "ck-retry":
        p = retry(msg.tabId).then((ok) => ({ ok }));
        break;
      default:
        return false;
    }
    p.then(sendResponse, (e) => sendResponse({ error: String((e && e.message) || e) }));
    return true;
  });

  g.TwilightCookies = { getSettings, setEnabled, setSiteEnabled, removeExcluded, getStats, state, retry };
})(globalThis);
