/* Twilight — background (service worker on Chrome/Edge, event page on Firefox).
 * Dark theme: badge, shortcut, cross-origin CSS proxy. Picker shortcut. Video downloader: src/video/bg.js. */

// Also read by scripts/build-firefox.mjs to write background.scripts of dist/firefox.
const BG_SCRIPTS = [
  "shared/settings.js",
  "shared/video-sites.js",
  "video/hls.js",
  "video/companion.js",
  "video/bg.js",
  "adblock/bg.js",
  "trackers/psl.js",
  "trackers/bg.js",
  "linkclean/params.js",
  "linkclean/clean.js",
  "linkclean/bg.js",
  "cookies/bg.js",
];

if (typeof importScripts === "function" && typeof TwilightSettings === "undefined") {
  // Chrome service worker. Firefox loads the same files through background.scripts (dist/firefox).
  // A read can fail transiently (unpacked folder on a network share, files being rewritten):
  // retry each file so one failed fetch does not kill the whole worker.
  for (const f of BG_SCRIPTS) {
    for (let attempt = 1; ; attempt++) {
      try {
        importScripts(f);
        break;
      } catch (e) {
        if (attempt >= 3) throw e;
      }
    }
  }
}

const S = globalThis.TwilightSettings;

/* ---------- Badge ---------- */

/** Ads + trackers blocked on the tab; "OFF" only when the theme is off there and nothing was blocked. */
function blockedOn(tabId) {
  let n = 0;
  try {
    if (globalThis.TwilightAdblock) n += globalThis.TwilightAdblock.getCount(tabId) || 0;
    if (globalThis.TwilightTrackers) n += globalThis.TwilightTrackers.blockedCount(tabId) || 0;
  } catch (e) {}
  return n;
}

async function updateBadge(tab, settings) {
  if (!tab || tab.id === undefined || tab.id < 0) return;
  await S.pausedReady;
  const host = S.normalizeHost(tab.url || "");
  const n = blockedOn(tab.id);
  let text = "";
  let count = false;
  if (n > 0) {
    text = n > 999 ? "999+" : String(n);
    count = true;
  } else if (host && (!settings.enabled || S.isExcluded(host, settings.excluded) || S.isPaused(host))) text = "OFF";
  try {
    await chrome.action.setBadgeText({ tabId: tab.id, text });
    if (text) {
      await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: count ? "#D97757" : "#303030" });
      if (chrome.action.setBadgeTextColor) {
        await chrome.action.setBadgeTextColor({ tabId: tab.id, color: count ? "#191919" : "#EFEFEF" });
      }
    }
  } catch (e) {
    /* tab closed meanwhile */
  }
}

/* Count changes (already throttled 250 ms by the modules): one badge refresh per tab per 500 ms. */
const badgeTimers = new Map();
function scheduleBadge(tabId) {
  if (tabId == null || tabId < 0 || badgeTimers.has(tabId)) return;
  badgeTimers.set(
    tabId,
    setTimeout(async () => {
      badgeTimers.delete(tabId);
      try {
        updateBadge(await chrome.tabs.get(tabId), await S.getSettings());
      } catch (e) {}
    }, 500)
  );
}
if (globalThis.TwilightAdblock) globalThis.TwilightAdblock.onCount((tabId) => scheduleBadge(tabId));
if (globalThis.TwilightTrackers) globalThis.TwilightTrackers.onCount((tabId) => scheduleBadge(tabId));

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
  if (area === "sync" && (changes.enabled || changes.excluded || changes.paused)) updateAllBadges();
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
  if (host) await S.toggleSite(host).catch((e) => console.warn("Twilight: toggle-site", e));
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
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h === "::1") return true;
  if (!h.includes(".") && !h.includes(":")) return true; // single-label intranet name
  if (h.startsWith("::ffff:")) return true; // IPv4-mapped IPv6
  if (h === "::" || h === "0.0.0.0") return true;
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
 * Color picker — the system eyedropper runs in the popup (it needs a user
 * activation there). The shortcut opens the popup with the button focused.
 * ==================================================================== */

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "pick-screen") return;
  try {
    // No await before openPopup: Firefox only allows it inside the user-action handler.
    chrome.storage.session.set({ pickShortcut: Date.now() });
    await chrome.action.openPopup();
  } catch (e) {
    /* openPopup unavailable (old browser): the user can click the toolbar icon */
  }
});

/* ======================================================================
 * Site reports — "Signaler ce site": screenshot + diagnostics saved to
 * Documents/Twilight/<host>_<date>/ (rapport.md + capture.jpg) through the companion
 * (the downloads API can only write under Downloads), else Downloads/Twilight-rapports/.
 * Handed over to Claude for engine or site-specific fixes (src/dark/sites.js).
 * ==================================================================== */

const REPORT_DIR = "Twilight-rapports";

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

const mdEscape = (v) => String(v == null ? "" : v).replace(/\|/g, "\\|").replace(/\n/g, " ");

function table(rows, cols) {
  if (!rows || !rows.length) return "_Aucun._\n";
  let out = `| ${cols.join(" | ")} |\n| ${cols.map(() => "---").join(" | ")} |\n`;
  for (const r of rows) out += `| ${cols.map((c) => mdEscape(r[c])).join(" | ")} |\n`;
  return out;
}

function reportMarkdown({ host, url, note, diag, version, date, ua }) {
  const d = diag || {};
  const s = d.sheets || {};
  return `# Rapport Twilight — ${host}

- **URL** : ${url}
- **Date** : ${date}
- **Version** : Twilight ${version}
- **Navigateur** : ${ua}
- **Note** : ${note ? note.replace(/\n/g, " ") : "_(aucune)_"}

![capture](capture.jpg)

## État du thème
- Thème appliqué : ${d.themeRunning ? "oui" : "non"}
- Site détecté comme déjà sombre : ${d.detectedAsAlreadyDark ? "oui" : "non"}
- Correctif spécifique existant : ${d.siteFix ? "oui" : "non"}
- Feuilles CSS : ${s.total || 0} (lisibles ${s.readable || 0}, cross-origin ${s.crossOrigin || 0}, récupérées ${s.fetched || 0}, échecs ${s.fetchFailed || 0})
- CSS généré : ${d.overrideCssBytes || 0} octets
- Fenêtre : ${d.viewport || "?"}
${d.error ? `- Erreur diagnostic : ${d.error}\n` : ""}${!diag ? "- Diagnostic indisponible (script de contenu absent sur cette page).\n" : ""}
${s.failedUrls && s.failedUrls.length ? `- Feuilles non récupérées : ${s.failedUrls.join(", ")}
` : ""}
## Zones restées claires
${table(d.lightAreas, ["selector", "background", "size", "source"])}
## Texte peu lisible (contraste < 3), regroupé par couleurs
${table(d.lowContrastText, ["count", "color", "background", "ratio", "examples", "selector", "source"])}
## Champs de formulaire
${table(d.formFields, ["ok", "type", "color", "background", "ratio", "selector", "source"])}
## Icônes invisibles
${table(d.darkIcons, ["selector", "fill", "background"])}
_« source » = dernière règle du site qui s'applique (approximation, sans spécificité)._

## Pour Claude
Corriger d'abord le moteur générique (\`src/dark/color.js\`, \`src/dark/rewriter.js\`) si le problème peut toucher d'autres sites ;
sinon ajouter une entrée \`"${host}"\` dans \`src/dark/sites.js\`.

<details><summary>Diagnostic brut (JSON)</summary>

\`\`\`json
${JSON.stringify(diag, null, 2)}
\`\`\`
</details>
`;
}

/** Save text or a data URL into Downloads. Chrome SW: data URLs. Firefox: blob URLs. */
async function saveToDownloads(filename, data, mime) {
  let url;
  const canBlob = typeof document !== "undefined" && typeof URL.createObjectURL === "function";
  if (data.startsWith("data:")) {
    if (canBlob) url = URL.createObjectURL(await (await fetch(data)).blob());
    else url = data;
  } else if (canBlob) {
    url = URL.createObjectURL(new Blob([data], { type: mime }));
  } else {
    url = `data:${mime};charset=utf-8,${encodeURIComponent(data)}`;
  }
  const id = await chrome.downloads.download({ url, filename, conflictAction: "uniquify", saveAs: false });
  if (url.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(url), 60000);
  return id;
}

function dataUrlToBase64(dataUrl) {
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

function textToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function saveReport(tabId, note) {
  const tab = await chrome.tabs.get(tabId);
  const host = S.normalizeHost(tab.url || "") || "page";
  const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 75 });
  let diag = null;
  try {
    diag = await chrome.tabs.sendMessage(tabId, { type: "twilight-diagnose" }, { frameId: 0 });
  } catch (e) {}
  const date = stamp();
  const name = `${host}_${date}`;
  const md = reportMarkdown({
    host,
    url: tab.url,
    note,
    diag,
    version: chrome.runtime.getManifest().version,
    date: date.replace("_", " ").replace(/-(\d\d)-(\d\d)$/, ":$1:$2"),
    ua: navigator.userAgent,
  });
  let folder = null;
  let path = null;
  // Documents/Twilight/ through the companion when it is installed.
  if (globalThis.TwilightCompanion) {
    const res = await globalThis.TwilightCompanion.saveReport(name, [
      { name: "rapport.md", data: textToBase64(md) },
      { name: "capture.jpg", data: dataUrlToBase64(shot) },
    ]);
    if (res && res.path) {
      path = res.path;
      folder = `Documents/Twilight/${name}`;
    }
  }
  if (!folder) {
    folder = `Téléchargements/${REPORT_DIR}/${name}`;
    await saveToDownloads(`${REPORT_DIR}/${name}/capture.jpg`, shot, "image/jpeg");
    await saveToDownloads(`${REPORT_DIR}/${name}/rapport.md`, md, "text/markdown");
  }

  const { reports = [] } = await chrome.storage.local.get("reports");
  reports.unshift({ host, folder, path, date, note: note || "" });
  await chrome.storage.local.set({ reports: reports.slice(0, 100) });
  return { folder, path };
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.type !== "twilight-open-reports") return false;
  // Documents/Twilight when the companion is there, else the Downloads folder.
  const C = globalThis.TwilightCompanion;
  (C ? C.openReports() : Promise.resolve(false)).then((ok) => ok || chrome.downloads.showDefaultFolder());
  return false;
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "twilight-report") return false;
  saveReport(msg.tabId, msg.note)
    .then((r) => sendResponse({ ok: true, ...r }))
    .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
  return true;
});
