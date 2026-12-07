/* Twilight — video downloader, background part.
 * Detects videos per tab (network responses + DOM reports from src/video/detect.js),
 * downloads direct files with chrome.downloads, HLS streams through TwilightHLS
 * (offscreen document on Chrome, the background page itself on Firefox), and site
 * pages (YouTube, Vimeo, X, TikTok…) through the native companion (yt-dlp). */
(function (g) {
  "use strict";
  if (g.TwilightVideo) return;

  const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv|ogv)(\?|#|$)/i;
  const HLS_EXT = /\.m3u8(\?|#|$)/i;
  // YouTube's own stream fragments are never useful as files: YouTube goes through yt-dlp.
  const SKIP_HOST = /(^|\.)(googlevideo\.com|youtube\.com|youtube-nocookie\.com|ytimg\.com)$/i;
  const SEGMENT = /\.(ts|m4s|aac|m4a|mp3|vtt|webvtt)(\?|#|$)|[?&](range|bytestart|bytes)=|\/(seg|segment|chunk|frag)[-_]?\d/i;
  const MIN_SIZE = 400 * 1024;
  const OFFSCREEN = "src/video/offscreen.html";

  const tabs = new Map(); // tabId -> { items: Map(id -> item), title, pageUrl }
  const children = new Set(); // media playlists referenced by a master: hidden
  let seq = 1;

  /* ---------- Store ---------- */

  function tabState(tabId) {
    let t = tabs.get(tabId);
    if (!t) tabs.set(tabId, (t = { items: new Map(), title: "", pageUrl: "" }));
    return t;
  }

  const cleanUrl = (u) => u.split("#")[0];

  function visibleItems(tabId) {
    const t = tabs.get(tabId);
    if (!t) return [];
    return [...t.items.values()]
      .filter((i) => !(i.kind === "hls" && children.has(i.url)))
      .sort((a, b) => (b.focus || 0) - (a.focus || 0) || a.id - b.id)
      .map((i) => ({ ...i, title: i.title || t.title, thumb: i.thumb || (i.frameId ? "" : t.thumb) || "" }));
  }

  /** "Pause sur ce site" (shared sync list): nothing is detected on the tab's page. */
  function tabPaused(tabId) {
    const S = g.TwilightSettings;
    const t = tabs.get(tabId);
    return !!(S && t && t.pageUrl && S.isPaused(S.normalizeHost(t.pageUrl)));
  }

  function addItem(tabId, data) {
    if (tabId < 0 || !data.url || /^(blob|data|mediastream):/i.test(data.url)) return;
    if (tabPaused(tabId)) return;
    let host;
    try {
      host = new URL(data.url).hostname;
    } catch (e) {
      return;
    }
    if (data.kind !== "ytdlp" && SKIP_HOST.test(host)) return;
    const t = tabState(tabId);
    const url = cleanUrl(data.url);
    for (const it of t.items.values()) {
      if (it.url === url) {
        if (data.size && !it.size) it.size = data.size;
        if (data.focus) it.focus = data.focus;
        notify(tabId);
        return it;
      }
    }
    const item = {
      id: seq++,
      url,
      kind: data.kind || (HLS_EXT.test(url) ? "hls" : "file"),
      mime: data.mime || "",
      size: data.size || 0,
      frameId: data.frameId || 0,
      focus: data.focus || 0,
      status: "idle",
      progress: 0,
      generic: !!data.generic,
      analyze: !!data.analyze,
      thumb: data.thumb || (g.TwilightVideoSites ? g.TwilightVideoSites.quickThumb(url) : ""),
    };
    t.items.set(item.id, item);
    if (item.kind === "hls") probeHls(tabId, item);
    if (item.kind === "ytdlp") probeYtdlp(tabId, item);
    notify(tabId);
    return item;
  }

  async function probeHls(tabId, item) {
    try {
      const info = await withReferer(tabId, () => g.TwilightHLS.probe(item.url), item.url);
      item.drm = !!info.drm;
      item.variants = info.variants.map((v) => ({ resolution: v.resolution, height: v.height, bandwidth: v.bandwidth }));
      if (info.variants.length > 1 || info.variants[0].url !== item.url) {
        info.variants.forEach((v) => children.add(cleanUrl(v.url)));
        Object.values(info.audio || {}).flat().forEach((a) => children.add(cleanUrl(a.url)));
      }
      if (info.duration) item.duration = info.duration;
    } catch (e) {
      item.probeError = String(e.message || e);
    }
    notify(tabId);
  }

  /** yt-dlp messages are English and long: keep the useful part, in French. */
  function friendlyError(err, analyze) {
    const e = String(err || "");
    if (/unsupported url/i.test(e)) return analyze ? "Aucune vidéo reconnue par yt-dlp sur cette page" : "Page non prise en charge par yt-dlp";
    if (/sign in|login|cookies/i.test(e)) return "Connexion requise sur le site";
    if (/private/i.test(e)) return "Vidéo privée";
    if (/403|forbidden/i.test(e)) return "Refusé (403) : mettez à jour yt-dlp";
    if (/not available|unavailable|removed/i.test(e)) return "Vidéo indisponible";
    return e.slice(0, 120) || "Analyse impossible";
  }

  function probeYtdlp(tabId, item) {
    item.probing = true;
    g.TwilightCompanion.probe(`p${item.id}`, item.url, (m) => {
      item.probing = false;
      if (m.type === "probe") {
        item.title = m.title;
        item.duration = m.duration;
        item.extractor = m.extractor;
        item.thumb = m.thumbnail || item.thumb;
        item.live = m.live;
        item.variants = (m.heights || []).map((h) => ({ height: h }));
      } else if (m.missing) {
        item.needsCompanion = true;
      } else if (item.analyze) {
        item.probeError = friendlyError(m.error, true);
      } else if (item.generic) {
        // "Maybe yt-dlp knows this player": it does not, drop the suggestion.
        const t = tabs.get(tabId);
        if (t) t.items.delete(item.id);
      } else {
        item.probeError = friendlyError(m.error, false);
      }
      notify(tabId);
    });
  }

  const notifyTimers = new Map();
  function notify(tabId) {
    if (notifyTimers.has(tabId)) return;
    notifyTimers.set(
      tabId,
      setTimeout(async () => {
        notifyTimers.delete(tabId);
        const items = visibleItems(tabId);
        const { videoAlert = true } = await chrome.storage.sync.get("videoAlert");
        chrome.tabs.sendMessage(tabId, { type: "tv-update", items, alert: videoAlert }, { frameId: 0 }).catch(() => {});
        chrome.runtime.sendMessage({ type: "tv-popup-update", tabId, items }).catch(() => {});
      }, 150)
    );
  }

  chrome.tabs.onRemoved.addListener((tabId) => tabs.delete(tabId));

  // Paused on a site: drop what was found on its tabs (downloads in progress stay).
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" || !changes.paused) return;
    for (const [tabId, t] of tabs) {
      if (!tabPaused(tabId)) continue;
      for (const [id, it] of t.items) if (it.status !== "downloading") t.items.delete(id);
      notify(tabId);
    }
  });
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    const t = tabs.get(tabId);
    if (info.url && t && t.pageUrl && cleanUrl(info.url) !== t.pageUrl) {
      // Navigation: keep downloads in progress, drop the rest.
      for (const [id, it] of t.items) if (it.status !== "downloading") t.items.delete(id);
    }
    if (tab && (info.title || info.url)) {
      const s = tabState(tabId);
      s.title = tab.title || s.title;
      s.pageUrl = cleanUrl(tab.url || "");
    }
  });

  /* ---------- Network detection ---------- */

  function header(details, name) {
    const h = (details.responseHeaders || []).find((x) => x.name.toLowerCase() === name);
    return h ? h.value || "" : "";
  }

  chrome.webRequest.onHeadersReceived.addListener(
    (d) => {
      if (d.tabId < 0) return;
      const url = d.url;
      const ct = header(d, "content-type").toLowerCase();
      if (HLS_EXT.test(url) || /mpegurl/.test(ct)) {
        addItem(d.tabId, { url, kind: "hls", mime: "application/x-mpegurl", frameId: d.frameId });
        return;
      }
      const isVideo = ct.startsWith("video/") || (VIDEO_EXT.test(url) && !/^(text|application\/json)/.test(ct));
      if (!isVideo || ct === "video/mp2t" || SEGMENT.test(url)) return;
      const range = /\/(\d+)\s*$/.exec(header(d, "content-range"));
      const size = range ? +range[1] : +header(d, "content-length") || 0;
      if (size && size < MIN_SIZE) return;
      addItem(d.tabId, { url, kind: "file", mime: ct.split(";")[0], size, frameId: d.frameId });
    },
    { urls: ["<all_urls>"], types: ["media", "xmlhttprequest", "object", "other"] },
    ["responseHeaders"]
  );

  /* ---------- Referer for extension-side requests ---------- */

  const RULE_BASE = 9000;
  let ruleId = RULE_BASE;
  // Rules left by a worker that was killed mid-download would stay for the whole session.
  if (chrome.declarativeNetRequest && chrome.declarativeNetRequest.getSessionRules) {
    chrome.declarativeNetRequest
      .getSessionRules()
      .then((rules) => {
        const ids = rules.map((r) => r.id).filter((id) => id >= RULE_BASE);
        if (ids.length) return chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids });
      })
      .catch(() => {});
  }

  /** "cdn.media.example.com" -> ["cdn.media.example.com", "example.com"] */
  function domainsFor(url) {
    try {
      const h = new URL(url).hostname;
      const out = [h];
      const psl = g.TwilightPSL;
      if (psl && psl.loaded && !/^[\d.]+$|:/.test(h)) {
        const b = psl.base(h);
        if (b && b !== h && b.includes(".")) out.push(b);
      }
      return out;
    } catch (e) {
      return [];
    }
  }

  /**
   * Run fn while extension requests (offscreen fetches, downloads) to the media's hosts
   * carry the page Referer. Limited to those hosts: other extension requests made meanwhile
   * (CSS proxy for other tabs…) must not leak the page URL.
   */
  async function withReferer(tabId, fn, mediaUrl) {
    const t = tabs.get(tabId);
    const page = t && t.pageUrl;
    const dnr = chrome.declarativeNetRequest;
    const domains = [...new Set([...domainsFor(mediaUrl), ...domainsFor(page)])];
    if (!page || !dnr || !dnr.updateSessionRules || !domains.length) return fn();
    const id = ++ruleId + Math.floor(Math.random() * 1000) * 100; // unique across worker restarts
    let origin = "";
    try {
      origin = new URL(page).origin;
    } catch (e) {}
    try {
      await dnr.updateSessionRules({
        addRules: [
          {
            id,
            priority: 3000000,
            action: {
              type: "modifyHeaders",
              requestHeaders: [
                { header: "Referer", operation: "set", value: page },
                ...(origin ? [{ header: "Origin", operation: "set", value: origin }] : []),
              ],
            },
            condition: { tabIds: [-1], requestDomains: domains, resourceTypes: ["xmlhttprequest", "media", "other", "main_frame", "sub_frame"] },
          },
        ],
      });
    } catch (e) {
      return fn();
    }
    try {
      return await fn();
    } finally {
      dnr.updateSessionRules({ removeRuleIds: [id] }).catch(() => {});
    }
  }

  /* ---------- Downloads ---------- */

  function filename(title, item, ext, suffix = "") {
    let base = (title || "video").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 110).replace(/^[.\s]+|[.\s]+$/g, "") || "video";
    if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base)) base = "_" + base;
    const quality = item.chosenHeight ? ` ${item.chosenHeight}p` : "";
    return `${base}${quality}${suffix}.${ext}`;
  }

  function extFor(item) {
    if (/webm/.test(item.mime) || /\.webm(\?|$)/i.test(item.url)) return "webm";
    if (/quicktime/.test(item.mime) || /\.mov(\?|$)/i.test(item.url)) return "mov";
    if (/x-matroska/.test(item.mime) || /\.mkv(\?|$)/i.test(item.url)) return "mkv";
    return "mp4";
  }

  function setStatus(tabId, item, status, extra = {}) {
    Object.assign(item, { status }, extra);
    notify(tabId);
  }

  function waitDownload(downloadId, onProgress) {
    return new Promise((resolve, reject) => {
      const fail = (msg) => {
        clearInterval(timer);
        reject(new Error(msg));
      };
      const timer = setInterval(async () => {
        try {
          const [d] = await chrome.downloads.search({ id: downloadId });
          if (!d) return fail("Téléchargement supprimé");
          if (d.totalBytes > 0 && onProgress) onProgress(d.bytesReceived / d.totalBytes);
          if (d.state === "complete") {
            clearInterval(timer);
            resolve();
          } else if (d.state === "interrupted") fail(d.error || "Interrompu");
        } catch (e) {
          fail(String((e && e.message) || e));
        }
      }, 500);
    });
  }

  async function downloadFile(tabId, item) {
    const t = tabState(tabId);
    const id = await withReferer(tabId, () =>
      chrome.downloads.download({ url: item.url, filename: filename(t.title, item, extFor(item)), conflictAction: "uniquify" })
    , item.url);
    await waitDownload(id, (p) => setStatus(tabId, item, "downloading", { progress: p }));
  }

  /* HLS: Chrome needs an offscreen document (no DOM / blob URLs in service workers). */
  const pending = new Map(); // job id -> { onProgress, resolve, reject }

  let offscreenP = null;
  function ensureOffscreen() {
    if (!offscreenP) {
      offscreenP = (async () => {
        const has = chrome.runtime.getContexts
          ? (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length > 0
          : false;
        if (!has) {
          await chrome.offscreen.createDocument({
            url: OFFSCREEN,
            reasons: ["BLOBS"],
            justification: "Assemble HLS video segments into an MP4 file for download",
          });
        }
      })().finally(() => {
        offscreenP = null;
      });
    }
    return offscreenP;
  }

  async function downloadHls(tabId, item, variant) {
    const t = tabState(tabId);
    if (item.variants && item.variants[variant]) item.chosenHeight = item.variants[variant].height || 0;
    const onProgress = (p) => setStatus(tabId, item, "downloading", { progress: p });

    const files = await withReferer(tabId, async () => {
      if (chrome.offscreen) {
        await ensureOffscreen();
        const job = `job${item.id}-${Date.now()}`;
        return new Promise((resolve, reject) => {
          pending.set(job, { onProgress, resolve, reject });
          chrome.runtime.sendMessage({ target: "offscreen", type: "tv-hls", job, url: item.url, variant }).catch(reject);
        });
      }
      // Firefox: background page has a DOM.
      const out = await g.TwilightHLS.download(item.url, { variant, onProgress });
      return out.map((f) => ({ url: URL.createObjectURL(f.blob), ext: f.ext, suffix: f.suffix || "" }));
    }, item.url);

    for (const f of files) {
      const id = await chrome.downloads.download({ url: f.url, filename: filename(t.title, item, f.ext, f.suffix), conflictAction: "uniquify" });
      try {
        await waitDownload(id); // an interrupted save is an error, not "done"
      } finally {
        if (chrome.offscreen) chrome.runtime.sendMessage({ target: "offscreen", type: "tv-revoke", url: f.url }).catch(() => {});
        else URL.revokeObjectURL(f.url);
      }
    }
  }

  function downloadYtdlp(tabId, item, variant) {
    if (item.needsCompanion) throw new Error("Compagnon non installé");
    const v = item.variants && item.variants[variant];
    return new Promise((resolve, reject) => {
      g.TwilightCompanion.download(`d${item.id}`, item.url, v ? v.height : 0, (m) => {
        if (m.type === "progress") setStatus(tabId, item, "downloading", { progress: m.p, speed: m.speed, eta: m.eta });
        else if (m.type === "done") {
          item.file = m.file;
          resolve();
        } else if (m.type === "error") {
          if (m.missing) item.needsCompanion = true;
          reject(new Error(m.error || "Erreur"));
        }
      });
    });
  }

  async function startDownload(tabId, itemId, variant = 0) {
    const t = tabs.get(tabId);
    const item = t && t.items.get(itemId);
    if (!item || item.status === "downloading") return;
    if (item.drm) return setStatus(tabId, item, "error", { error: "Protégée (DRM)" });
    setStatus(tabId, item, "downloading", { progress: 0, error: "" });
    try {
      if (item.kind === "hls") await downloadHls(tabId, item, variant);
      else if (item.kind === "ytdlp") await downloadYtdlp(tabId, item, variant);
      else await downloadFile(tabId, item);
      setStatus(tabId, item, "done", { progress: 1 });
    } catch (e) {
      const msg = String((e && e.message) || e);
      setStatus(tabId, item, "error", { error: msg === "DRM" ? "Protégée (DRM)" : msg.slice(0, 80) });
    }
  }

  /* ---------- Picture-in-Picture (Alt+Shift+P): injected with the command's gesture ---------- */

  chrome.commands.onCommand.addListener(async (command, tab) => {
    if (command !== "pip") return;
    if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.id < 0) return;
    chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["src/video/pip.js"] }).catch(() => {});
  });

  /* ---------- SponsorBlock (src/video/sponsor.js): k-anonymous lookup, cached per session ---------- */

  const SB_API = "https://sponsor.ajay.app/api/skipSegments/";
  const SB_CATEGORIES = ["sponsor", "selfpromo", "interaction"];
  const SB_TTL = 3600 * 1000;
  const sbMemo = new Map(); // id -> {at, segments}

  async function sha256Hex(text) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  /** Skip segments [[start, end]] of a YouTube video; [] when none, when off or on error. */
  async function sponsorSegments(id) {
    if (!/^[\w-]{11}$/.test(String(id || ""))) return [];
    const { videoPlay } = await chrome.storage.sync.get("videoPlay");
    if (!(videoPlay && videoPlay.sponsor)) return [];
    const hit = sbMemo.get(id);
    if (hit && Date.now() - hit.at < SB_TTL) return hit.segments;
    let segments = [];
    try {
      const prefix = (await sha256Hex(id)).slice(0, 4);
      const url = SB_API + prefix + "?categories=" + encodeURIComponent(JSON.stringify(SB_CATEGORIES));
      const res = await fetch(url, { credentials: "omit", cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        const video = Array.isArray(data) ? data.find((d) => d && d.videoID === id) : null;
        segments = ((video && video.segments) || [])
          .filter((s) => SB_CATEGORIES.includes(s.category) && (!s.actionType || s.actionType === "skip"))
          .map((s) => s.segment)
          .filter((s) => Array.isArray(s) && s.length === 2 && s[1] > s[0])
          .sort((a, b) => a[0] - b[0]);
      } else if (res.status !== 404) {
        return []; // server trouble: try again next time
      }
    } catch (e) {
      return [];
    }
    sbMemo.set(id, { at: Date.now(), segments });
    if (sbMemo.size > 200) sbMemo.delete(sbMemo.keys().next().value);
    return segments;
  }

  /* ---------- Messages ---------- */

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("tv-")) return false;
    // Extension pages (popup, even opened in a tab) name the tab; content scripts are their tab.
    const fromPage = (sender.url || "").startsWith(chrome.runtime.getURL(""));
    const tabId = fromPage || !sender.tab ? msg.tabId : sender.tab.id;
    if (fromPage) sender = { ...sender, tab: undefined };

    switch (msg.type) {
      case "tv-dom": // from detect.js
        if (sender.tab) {
          const s = tabState(tabId);
          if (sender.frameId === 0) {
            s.title = msg.title || s.title;
            if (msg.thumb && /^https:/.test(msg.thumb)) s.thumb = msg.thumb;
            s.pageUrl = cleanUrl(sender.tab.url || "");
          }
          for (const u of msg.urls || []) addItem(tabId, { url: u, frameId: sender.frameId });
        }
        break;
      case "tv-site": // video page URLs (YouTube, Vimeo…) from detect.js
        if (sender.tab) {
          const s = tabState(tabId);
          if (sender.frameId === 0) s.pageUrl = cleanUrl(sender.tab.url || "");
          for (const u of msg.urls || []) addItem(tabId, { url: u, kind: "ytdlp", generic: !!msg.generic, frameId: sender.frameId });
        }
        break;
      case "tv-analyze": // popup: "Analyser cette page" with yt-dlp
        chrome.tabs
          .get(tabId)
          .then((t) => {
            // Canonical video URL when the page is a known video page, else the page as is.
            const canon = g.TwilightVideoSites && g.TwilightVideoSites.siteUrl(t.url);
            const it = addItem(tabId, { url: canon || t.url, kind: "ytdlp", analyze: !canon });
            // Analyse again after a failure (the user asked explicitly).
            if (it && it.probeError && !it.probing) {
              it.probeError = "";
              probeYtdlp(tabId, it);
            }
          })
          .catch(() => {});
        break;
      case "tv-companion":
        g.TwilightCompanion.ping().then((st) => {
          // Just installed: retry the items that were waiting for it.
          if (st && st.state === "ok") {
            for (const [tid, t] of tabs) {
              for (const it of t.items.values()) {
                if (it.kind === "ytdlp" && it.needsCompanion) {
                  it.needsCompanion = false;
                  probeYtdlp(tid, it);
                }
              }
            }
          }
          sendResponse(st);
        });
        return true;
      case "tv-companion-update":
        g.TwilightCompanion.update();
        break;
      case "tv-reveal": {
        const it = tabs.get(tabId) && tabs.get(tabId).items.get(msg.id);
        if (it && it.file) g.TwilightCompanion.reveal(it.file);
        break;
      }
      case "tv-cancel": {
        const it = tabs.get(tabId) && tabs.get(tabId).items.get(msg.id);
        if (it && it.kind === "ytdlp") g.TwilightCompanion.cancel(`d${it.id}`);
        break;
      }
      case "tv-target-pick": { // a video element was clicked in target mode
        const now = Date.now();
        if (msg.url) addItem(tabId, { url: msg.url, frameId: sender.frameId, focus: now });
        else {
          // blob: (MSE) player: focus what the network saw in that frame.
          const t = tabs.get(tabId);
          if (t) for (const it of t.items.values()) if (it.frameId === sender.frameId) it.focus = now;
        }
        chrome.tabs.sendMessage(tabId, { type: "tv-target-end" }).catch(() => {});
        chrome.tabs.sendMessage(tabId, { type: "tv-open" }, { frameId: 0 }).catch(() => {});
        notify(tabId);
        break;
      }
      case "tv-sb": // sponsor.js asks for the segments of a YouTube video
        sponsorSegments(msg.id).then((segments) => sendResponse({ segments }), () => sendResponse({ segments: [] }));
        return true;
      case "tv-list":
        if (!tabs.has(tabId) && tabId >= 0) {
          // Worker restarted since the page loaded: ask every frame to report again.
          tabState(tabId);
          chrome.tabs.sendMessage(tabId, { type: "tv-rescan" }).catch(() => {});
        }
        sendResponse({ items: visibleItems(tabId) });
        return false;
      case "tv-download":
        startDownload(tabId, msg.id, msg.variant || 0);
        break;
      case "tv-target":
        chrome.tabs.sendMessage(tabId, { type: "tv-target-start" }).catch(() => {});
        break;
      case "tv-progress": {
        const p = pending.get(msg.job);
        if (p) p.onProgress(msg.p);
        break;
      }
      case "tv-hls-done": {
        const p = pending.get(msg.job);
        if (p) {
          pending.delete(msg.job);
          if (msg.error) p.reject(new Error(msg.error));
          else p.resolve(msg.files);
        } else if (Array.isArray(msg.files)) {
          for (const f of msg.files) chrome.runtime.sendMessage({ target: "offscreen", type: "tv-revoke", url: f.url }).catch(() => {});
        }
        break;
      }
      default:
        return false;
    }
    sendResponse({ ok: true });
    return false;
  });

  g.TwilightVideo = { visibleItems };
})(globalThis);
