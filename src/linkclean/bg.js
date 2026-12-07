/* Twilight — Liens propres (background).
 * Navigation cleaning with declarativeNetRequest dynamic rules 3000-3084 (redirect +
 * queryTransform.removeParams), AMP redirects 3085-3089 (regexSubstitution, priority 1.55e6),
 * "recharger sans nettoyage" with session rules 3090-3099, shortener resolution (lc-unshorten),
 * counting through webNavigation, context menu "Copier le lien propre", popup messages (lc-*).
 * Needs src/shared/settings.js, src/linkclean/params.js, src/linkclean/clean.js loaded first. */
(function (g) {
  "use strict";
  if (g.TwilightLinkClean) return;

  const C = g.TwilightLinkCleaner;
  const S = g.TwilightSettings;
  const dnr = chrome.declarativeNetRequest;
  const KEY = "linkclean";
  const STATS_KEY = "linkcleanStats";
  const DEFAULTS = { enabled: true, excluded: [], copy: true, amp: true, unshorten: true };
  const UNSHORT_MS = 3000;
  const MAX_PARAMS = 300;
  const ONCE_MS = 60000;
  const MENU_ID = "lc-copy-link";

  /** "dnr" (rules), "nav" (fallback: tabs.update on navigation, if DNR transform is refused), "off". */
  let mode = "dnr";
  let dnrBroken = false;

  /* ---------- Settings ---------- */

  function normalize(v) {
    const s = v && typeof v === "object" ? v : {};
    return {
      enabled: s.enabled !== false,
      copy: s.copy !== false,
      amp: s.amp !== false,
      unshorten: s.unshorten !== false,
      excluded: Array.isArray(s.excluded) ? s.excluded.filter((e) => typeof e === "string" && e) : [],
    };
  }

  let cache = null;
  async function getSettings() {
    if (cache) return cache;
    const r = await chrome.storage.sync.get(KEY);
    cache = normalize(r[KEY] || DEFAULTS);
    return cache;
  }

  async function saveSettings(patch) {
    const next = { ...(await getSettings()), ...patch };
    cache = normalize(next);
    await chrome.storage.sync.set({ [KEY]: cache });
    return cache;
  }

  /** Own exceptions + hosts where Twilight is paused ("Pause sur ce site"). */
  const effExcluded = (s) => [...new Set([...s.excluded, ...(S ? S.pausedList() : [])])];

  /* ---------- DNR rules (atomic rebuild) ---------- */

  const inRange = (id) => id >= C.RULE_FIRST && id <= C.RULE_LAST_DYNAMIC;
  const sortKeys = (v) =>
    Array.isArray(v)
      ? v.map(sortKeys)
      : v && typeof v === "object"
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]))
      : v;
  const sig = (rules) => JSON.stringify(sortKeys([...rules].sort((a, b) => a.id - b.id)));

  let syncing = Promise.resolve();
  function syncRules() {
    syncing = syncing.then(doSync, doSync);
    return syncing;
  }

  async function doSync() {
    const s = await getSettings();
    if (S) await S.pausedReady;
    if (!dnr || !dnr.updateDynamicRules) {
      mode = s.enabled ? "nav" : "off";
      return;
    }
    const want = s.enabled && !dnrBroken ? C.buildRules(effExcluded(s), { amp: s.amp }) : [];
    let current = [];
    try {
      current = (await dnr.getDynamicRules()).filter((r) => inRange(r.id));
    } catch (e) {}
    if (sig(current) !== sig(want)) {
      try {
        await dnr.updateDynamicRules({ removeRuleIds: current.map((r) => r.id), addRules: want });
      } catch (e) {
        // Browser without queryTransform support: clean top-level navigations by hand.
        console.warn("Twilight Liens propres : règles DNR refusées, repli navigation.", e);
        dnrBroken = true;
        try {
          await dnr.updateDynamicRules({ removeRuleIds: current.map((r) => r.id) });
        } catch (e2) {}
      }
    }
    mode = !s.enabled ? "off" : dnrBroken ? "nav" : "dnr";
  }

  /* ---------- Per-tab state (last cleaned link) ---------- */

  const pending = new Map(); // tabId -> { orig, removed[] } between onBeforeNavigate and onCommitted
  let tabsState = null; // tabId -> { url, orig, removed[], at }

  // One shared load: a second caller during the await must get the same object, not a throwaway {}.
  let tabsLoad = null;
  function loadTabs() {
    if (!tabsLoad) {
      tabsLoad = (async () => {
        let saved = {};
        try {
          saved = (await chrome.storage.session.get("lcTabs")).lcTabs || {};
        } catch (e) {}
        tabsState = saved;
        return tabsState;
      })();
    }
    return tabsLoad;
  }

  function saveTabs() {
    try {
      chrome.storage.session.set({ lcTabs: tabsState }).catch(() => {});
    } catch (e) {}
  }

  /* ---------- Stats ---------- */

  let statsChain = Promise.resolve();
  function bump(removed) {
    if (!removed || !removed.length) return;
    statsChain = statsChain
      .then(async () => {
        const st = (await chrome.storage.local.get(STATS_KEY))[STATS_KEY] || {};
        const total = (st.total || 0) + 1;
        let per = st.perParam && typeof st.perParam === "object" ? st.perParam : {};
        for (const p of removed) {
          const k = String(p).toLowerCase().slice(0, 60);
          per[k] = (per[k] || 0) + 1;
        }
        const keys = Object.keys(per);
        if (keys.length > MAX_PARAMS) {
          per = Object.fromEntries(keys.sort((a, b) => per[b] - per[a]).slice(0, MAX_PARAMS).map((k) => [k, per[k]]));
        }
        await chrome.storage.local.set({ [STATS_KEY]: { total, perParam: per } });
      })
      .catch(() => {});
  }

  /* ---------- "Recharger sans nettoyage" (session allow rule) ---------- */

  async function loadOnce() {
    try {
      return (await chrome.storage.session.get("lcOnce")).lcOnce || {};
    } catch (e) {
      return {};
    }
  }

  async function saveOnce(o) {
    try {
      await chrome.storage.session.set({ lcOnce: o });
    } catch (e) {}
  }

  const onceTabs = new Set(); // nav-mode fallback: tabs not to clean

  async function removeOnce(ids) {
    if (!ids.length) return;
    const o = await loadOnce();
    for (const id of ids) {
      if (o[id]) onceTabs.delete(o[id].tabId);
      delete o[id];
    }
    await saveOnce(o);
    if (dnr && dnr.updateSessionRules) {
      try {
        await dnr.updateSessionRules({ removeRuleIds: ids.map(Number) });
      } catch (e) {}
    }
  }

  /** Drop expired once-rules and orphans (worker restarted, timers lost). */
  async function purgeOnce() {
    const o = await loadOnce();
    const now = Date.now();
    const stale = Object.keys(o).filter((id) => o[id].exp <= now);
    if (dnr && dnr.getSessionRules) {
      try {
        for (const r of await dnr.getSessionRules()) {
          if (r.id >= C.SESSION_FIRST && r.id <= C.SESSION_LAST && !o[r.id]) stale.push(String(r.id));
        }
      } catch (e) {}
    }
    await removeOnce([...new Set(stale)]);
  }

  async function reloadWithoutCleaning(tabId) {
    const tab = await chrome.tabs.get(tabId);
    const st = (await loadTabs())[tabId];
    const target = st && sameDoc(st.url, tab.url) ? st.orig : tab.url;
    const host = S.normalizeHost(target);
    if (!host) throw new Error("Page non prise en charge");
    await purgeOnce();
    const o = await loadOnce();
    // Reuse this tab's rule, else the first free id (oldest one if all are taken).
    let id = Object.keys(o).find((k) => o[k].tabId === tabId);
    if (!id) {
      for (let i = C.SESSION_FIRST; i <= C.SESSION_LAST && !id; i++) if (!o[i]) id = String(i);
    }
    if (!id) {
      id = Object.keys(o).sort((a, b) => o[a].exp - o[b].exp)[0];
      await removeOnce([id]);
    }
    let hostname = host;
    try {
      hostname = new URL(target).hostname.toLowerCase();
    } catch (e) {}
    if (dnr && dnr.updateSessionRules && mode === "dnr") {
      await dnr.updateSessionRules({
        removeRuleIds: [Number(id)],
        addRules: [
          {
            id: Number(id),
            priority: C.ONCE_PRIORITY,
            action: { type: "allow" },
            condition: { tabIds: [tabId], requestDomains: [hostname], resourceTypes: ["main_frame", "sub_frame"] },
          },
        ],
      });
    }
    onceTabs.add(tabId);
    o[id] = { tabId, exp: Date.now() + ONCE_MS, commits: 0 };
    await saveOnce(o);
    setTimeout(() => purgeOnce(), ONCE_MS + 500);
    pending.delete(tabId);
    if (target === tab.url) await chrome.tabs.reload(tabId);
    else await chrome.tabs.update(tabId, { url: target });
    return { url: target };
  }

  /** The once-rule ends when the reloaded page commits (the next navigation is cleaned again). */
  async function onceCommit(tabId) {
    const o = await loadOnce();
    const ids = Object.keys(o).filter((k) => o[k].tabId === tabId);
    if (!ids.length) return false;
    await removeOnce(ids);
    return true;
  }

  /* ---------- Navigation tracking ---------- */

  function sameDoc(a, b) {
    return String(a || "").split("#")[0] === String(b || "").split("#")[0];
  }

  function samePage(a, b) {
    try {
      const x = new URL(a);
      const y = new URL(b);
      return x.origin === y.origin && x.pathname === y.pathname;
    } catch (e) {
      return false;
    }
  }

  function paramsIn(url) {
    const names = new Set();
    try {
      for (const k of new URL(url).searchParams.keys()) names.add(k.toLowerCase());
    } catch (e) {}
    return names;
  }

  async function noteCandidate(tabId, url) {
    const s = await getSettings();
    if (!s.enabled || onceTabs.has(tabId)) return null;
    const r = C.cleanUrl(url, { excluded: effExcluded(s) });
    if (!r.removed.length) return null;
    pending.set(tabId, { orig: url, clean: r.url, removed: r.removed });
    return r;
  }

  if (chrome.webNavigation) {
    chrome.webNavigation.onBeforeNavigate.addListener(async (d) => {
      if (d.frameId !== 0 || d.tabId < 0) return;
      const prev = pending.get(d.tabId);
      // Keep the candidate when this navigation is our own nav-mode rewrite of it.
      if (!(prev && prev.clean === d.url)) pending.delete(d.tabId);
      const r = await noteCandidate(d.tabId, d.url);
      // Fallback when DNR transform is unavailable: top-level navigations only.
      if (r && mode === "nav" && r.url !== d.url) {
        chrome.tabs.update(d.tabId, { url: r.url }).catch(() => {});
      }
    });

    chrome.webNavigation.onCommitted.addListener(async (d) => {
      if (d.frameId !== 0 || d.tabId < 0) return;
      const p = pending.get(d.tabId);
      pending.delete(d.tabId);
      const allowed = await onceCommit(d.tabId);
      if (!p || allowed) return;
      // Only count what is really gone from the committed URL, on the expected page
      // (not a server redirect elsewhere, a captcha page…).
      if (!samePage(d.url, p.clean)) return;
      const left = paramsIn(d.url);
      const removed = p.removed.filter((n) => !left.has(n.toLowerCase()));
      if (!removed.length) return;
      const st = await loadTabs();
      st[d.tabId] = { url: d.url, orig: p.orig, removed, at: Date.now() };
      saveTabs();
      bump(removed);
    });
  }

  // Server redirects (t.co, newsletters…) can add tracking after onBeforeNavigate.
  if (chrome.webRequest && chrome.webRequest.onBeforeRedirect) {
    try {
      chrome.webRequest.onBeforeRedirect.addListener(
        (d) => {
          if (d.type !== "main_frame" || d.tabId < 0 || !d.redirectUrl) return;
          noteCandidate(d.tabId, d.redirectUrl).catch(() => {});
        },
        { urls: ["<all_urls>"], types: ["main_frame"] }
      );
    } catch (e) {}
  }

  chrome.tabs.onRemoved.addListener(async (tabId) => {
    pending.delete(tabId);
    const st = await loadTabs();
    if (st[tabId]) {
      delete st[tabId];
      saveTabs();
    }
    const o = await loadOnce();
    const ids = Object.keys(o).filter((k) => o[k].tabId === tabId);
    if (ids.length) removeOnce(ids);
  });

  /* ---------- Context menu ---------- */

  function createMenu() {
    if (!chrome.contextMenus) return;
    const create = () =>
      chrome.contextMenus.create({ id: MENU_ID, title: "Copier le lien propre", contexts: ["link"] }, () => void chrome.runtime.lastError);
    try {
      chrome.contextMenus.remove(MENU_ID, () => {
        void chrome.runtime.lastError;
        create();
      });
    } catch (e) {
      create();
    }
  }

  async function writeClipboard(tab, frameId, text) {
    if (tab && tab.id >= 0) {
      try {
        const r = await chrome.tabs.sendMessage(tab.id, { type: "lc-write", text }, { frameId: frameId || 0 });
        if (r && r.ok) return true;
      } catch (e) {}
    }
    // Firefox background page has navigator.clipboard (clipboardWrite); a service worker does not.
    try {
      if (g.navigator && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {}
    return false;
  }

  if (chrome.contextMenus && chrome.contextMenus.onClicked) {
    chrome.contextMenus.onClicked.addListener((info, tab) => {
      if (info.menuItemId !== MENU_ID || !info.linkUrl) return;
      const r = C.cleanUrl(info.linkUrl);
      writeClipboard(tab, info.frameId, r.url).then((ok) => {
        if (ok && r.removed.length) bump(r.removed);
      });
    });
  }

  /* ---------- "Déplier les liens courts": resolve a shortener on click ---------- */

  /** Final URL after the shortener's HTTP redirects (HEAD, then GET cut after the headers), or null. */
  async function resolveShort(url) {
    for (const method of ["HEAD", "GET"]) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), UNSHORT_MS);
      try {
        const res = await fetch(url, { method, redirect: "follow", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: ctl.signal });
        if (method === "GET") ctl.abort(); // the headers are enough: drop the body
        if (res.url && res.url !== url && /^https?:/i.test(res.url)) return res.url;
      } catch (e) {
        /* timeout, network error, HEAD refused: try GET, then give up */
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  }

  async function unshorten(msg, sender) {
    const tab = sender.tab;
    const src = String(msg.url || "");
    const s = await getSettings();
    if (!tab || !s.enabled || !s.unshorten || !C.isShortener(src)) return { ok: false };
    const final = await resolveShort(src);
    const r = final ? C.cleanUrl(final, { excluded: effExcluded(s) }) : { url: src, removed: [] };
    if (final) bump(["(lien court)", ...r.removed]);
    if (msg.newTab) {
      await chrome.tabs.create({ url: r.url, openerTabId: tab.id, index: tab.index + 1, windowId: tab.windowId, active: true });
    } else {
      await chrome.tabs.update(tab.id, { url: r.url });
    }
    return { ok: true, url: r.url, resolved: !!final };
  }

  /* ---------- Popup state ---------- */

  async function stateFor(tabId) {
    const s = await getSettings();
    let tab = null;
    try {
      if (typeof tabId === "number") tab = await chrome.tabs.get(tabId);
    } catch (e) {}
    const host = tab ? S.normalizeHost(tab.url || "") : null;
    const excludedBy = host ? S.matchExcluded(host, s.excluded) : null;
    const st = (await loadTabs())[tabId];
    const stats = (await chrome.storage.local.get(STATS_KEY))[STATS_KEY] || {};
    const per = stats.perParam || {};
    const o = await loadOnce();
    return {
      enabled: s.enabled,
      copy: s.copy,
      amp: s.amp,
      unshorten: s.unshorten,
      mode,
      host,
      siteEnabled: !excludedBy,
      paused: !!host && S.isPaused(host),
      excludedBy,
      excluded: [...s.excluded].sort(),
      lastCleaned: st ? { url: st.url, orig: st.orig, removed: st.removed, at: st.at, current: !!tab && sameDoc(st.url, tab.url) } : null,
      once: Object.values(o).some((x) => x.tabId === tabId),
      total: stats.total || 0,
      top: Object.keys(per)
        .sort((a, b) => per[b] - per[a])
        .slice(0, 10)
        .map((param) => ({ param, count: per[param] })),
    };
  }

  async function setSite(host, enabled) {
    host = S.cleanHost(host);
    if (!host) return getSettings();
    const s = await getSettings();
    const excluded = enabled
      ? s.excluded.filter((e) => !(host === e || host.endsWith("." + e)))
      : s.excluded.includes(host)
      ? s.excluded
      : [...s.excluded, host].sort();
    return saveSettings({ excluded });
  }

  /* ---------- Messages ---------- */

  async function handle(msg, sender) {
    switch (msg.type) {
      case "lc-state":
        return stateFor(msg.tabId);
      case "lc-set": {
        const patch = {};
        if (typeof msg.enabled === "boolean") patch.enabled = msg.enabled;
        if (typeof msg.copy === "boolean") patch.copy = msg.copy;
        if (typeof msg.amp === "boolean") patch.amp = msg.amp;
        if (typeof msg.unshorten === "boolean") patch.unshorten = msg.unshorten;
        await saveSettings(patch);
        await syncRules();
        return stateFor(msg.tabId);
      }
      case "lc-site":
        await setSite(msg.host, !!msg.enabled);
        await syncRules();
        return stateFor(msg.tabId);
      case "lc-unexclude": {
        const s = await getSettings();
        await saveSettings({ excluded: s.excluded.filter((e) => e !== msg.entry) });
        await syncRules();
        return stateFor(msg.tabId);
      }
      case "lc-once":
        return { ok: true, ...(await reloadWithoutCleaning(msg.tabId)) };
      case "lc-clean":
        return C.cleanUrl(msg.url);
      case "lc-unshorten": // content script: a shortener link was clicked
        return unshorten(msg, sender);
      case "lc-copied": // content script cleaned a copied URL
        if (sender.tab) bump(Array.isArray(msg.removed) ? msg.removed.slice(0, 50) : []);
        return { ok: true };
      case "lc-reset-stats":
        await chrome.storage.local.remove(STATS_KEY);
        return stateFor(msg.tabId);
      default:
        return undefined;
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("lc-")) return false;
    if (msg.type === "lc-write") return false; // for content scripts
    handle(msg, sender).then(
      (r) => sendResponse(r),
      (e) => sendResponse({ ok: false, error: String((e && e.message) || e) })
    );
    return true;
  });

  /* ---------- Lifecycle ---------- */

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && (changes[KEY] || changes.paused)) {
      if (changes[KEY]) cache = normalize(changes[KEY].newValue || DEFAULTS);
      syncRules();
    }
  });

  chrome.runtime.onInstalled.addListener(() => {
    createMenu();
    syncRules();
  });
  chrome.runtime.onStartup.addListener(() => {
    createMenu();
    syncRules();
  });

  // Lazy check on every worker wake-up: no-op when the rules already match the settings.
  syncRules();
  purgeOnce().catch(() => {});

  g.TwilightLinkClean = { syncRules, getSettings, stateFor, cleanUrl: C.cleanUrl, get mode() { return mode; } };
})(globalThis);
