/* Twilight — background (service worker on Chrome/Edge, event page on Firefox).
 * Dark theme: badge, shortcut, cross-origin CSS proxy. Color picker: on-demand injection. */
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

/** localhost, loopback, private and link-local ranges. */
function isPrivateHost(hostname) {
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h === "::1") return true;
  if (/^(fc|fd|fe80)/.test(h) && h.includes(":")) return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!m) return false;
  const [a, b] = [+m[1], +m[2]];
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

/** Only fetch public CSS, or private CSS for a page that is itself on a private host. */
function cssAllowed(url, sender) {
  if (!sender || !sender.tab) return false;
  let target;
  try {
    target = new URL(url);
  } catch (e) {
    return false;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return false;
  if (!isPrivateHost(target.hostname)) return true;
  try {
    return isPrivateHost(new URL(sender.url || sender.tab.url).hostname);
  } catch (e) {
    return false;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "twilight-fetch-css" || typeof msg.url !== "string") return false;
  if (!cssAllowed(msg.url, sender)) {
    sendResponse({ ok: false });
    return false;
  }
  fetchCss(msg.url)
    .then((text) => sendResponse({ ok: true, text }))
    .catch((e) => sendResponse({ ok: false, error: String(e) }));
  return true;
});

/* ======================================================================
 * Color picker — injected on demand into the active tab.
 * ==================================================================== */

const PICKER_SCRIPT = "src/picker/picker.js";

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function injectPicker(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: [PICKER_SCRIPT] });
}

/** Picker cannot run on this tab (browser internal page, store): flash a "!" badge, no window. */
async function signalUnsupported(tab) {
  if (!tab || tab.id === undefined) return;
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#D97757" });
    await chrome.action.setBadgeText({ tabId: tab.id, text: "!" });
    setTimeout(async () => {
      try {
        await updateBadge(await chrome.tabs.get(tab.id), await S.getSettings());
      } catch (e) {}
    }, 2000);
  } catch (e) {}
}

async function startTabPicker(tab) {
  tab = tab || (await getActiveTab());
  if (!tab) return;
  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    await injectPicker(tab.id);
    await chrome.tabs.sendMessage(tab.id, { type: "tp-start", mode: "tab", dataUrl });
  } catch (e) {
    // Browser internal page or store: scripts are not allowed there.
    await signalUnsupported(tab);
  }
}

async function startScreenPicker(tab) {
  tab = tab || (await getActiveTab());
  try {
    await injectPicker(tab.id);
    await chrome.tabs.sendMessage(tab.id, { type: "tp-start", mode: "screen" });
  } catch (e) {
    await signalUnsupported(tab);
  }
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "pick-tab") startTabPicker(tab);
  else if (command === "pick-screen") startScreenPicker(tab);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return false;
  if (msg.type === "tp-pick-tab") startTabPicker(sender.tab);
  else if (msg.type === "tp-pick-screen") startScreenPicker(sender.tab);
  else return false;
  sendResponse({ ok: true });
  return false;
});
