/* Twilight — background (service worker on Chrome/Edge, event page on Firefox). */
if (typeof importScripts === "function" && typeof TwilightSettings === "undefined") {
  importScripts("shared/settings.js");
}

const S = globalThis.TwilightSettings;

/* ---------- Badge ---------- */

async function updateBadge(tab, settings) {
  if (!tab || tab.id === undefined || tab.id < 0) return;
  const host = S.normalizeHost(tab.url || "");
  let text = "";
  if (host && (!settings.enabled || S.isExcluded(host, settings.excluded))) text = "OFF";
  try {
    await chrome.action.setBadgeText({ tabId: tab.id, text });
    if (text) {
      await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#303030" });
      if (chrome.action.setBadgeTextColor) {
        await chrome.action.setBadgeTextColor({ tabId: tab.id, color: "#EFEFEF" });
      }
    }
  } catch (e) {
    /* tab closed meanwhile */
  }
}

async function updateAllBadges() {
  const settings = await S.getSettings();
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((t) => updateBadge(t, settings)));
}

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    updateBadge(tab, await S.getSettings());
  } catch (e) {}
});

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.url || info.status === "loading") updateBadge(tab, await S.getSettings());
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && (changes.enabled || changes.excluded)) updateAllBadges();
});

chrome.runtime.onInstalled.addListener(updateAllBadges);
chrome.runtime.onStartup.addListener(updateAllBadges);

/* ---------- Keyboard shortcut ---------- */

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "toggle-site") return;
  if (!tab || !tab.url) {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  }
  const host = tab && S.normalizeHost(tab.url || "");
  if (host) await S.toggleSite(host);
});

/* ---------- Cross-origin stylesheet proxy ---------- */

const cssCache = new Map();
const MAX_CSS = 5 * 1024 * 1024;

async function fetchCss(url) {
  if (cssCache.has(url)) return cssCache.get(url);
  const p = (async () => {
    const res = await fetch(url, { credentials: "omit", cache: "force-cache" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const text = await res.text();
    if (text.length > MAX_CSS) throw new Error("CSS too large");
    return text;
  })();
  cssCache.set(url, p);
  if (cssCache.size > 300) cssCache.delete(cssCache.keys().next().value);
  p.catch(() => cssCache.delete(url));
  return p;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "twilight-fetch-css" || typeof msg.url !== "string") return false;
  if (!/^https?:\/\//i.test(msg.url)) {
    sendResponse({ ok: false });
    return false;
  }
  fetchCss(msg.url)
    .then((text) => sendResponse({ ok: true, text }))
    .catch((e) => sendResponse({ ok: false, error: String(e) }));
  return true;
});
