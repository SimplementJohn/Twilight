/* Twilight — video downloader, background part.
 * Detects videos per tab (network responses + DOM reports from src/video/detect.js),
 * downloads direct files with chrome.downloads and HLS streams through TwilightHLS
 * (offscreen document on Chrome, the background page itself on Firefox). */
(function (g) {
  "use strict";
  if (g.TwilightVideo) return;

  const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv|ogv)(\?|#|$)/i;
  const HLS_EXT = /\.m3u8(\?|#|$)/i;
  // YouTube streams are signed, split audio/video fragments: not supported.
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
      .map((i) => ({ ...i, title: t.title }));
  }

  function addItem(tabId, data) {
    if (tabId < 0 || !data.url || /^(blob|data|mediastream):/i.test(data.url)) return;
    let host;
    try {
      host = new URL(data.url).hostname;
    } catch (e) {
      return;
    }
    if (SKIP_HOST.test(host)) return;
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
    };
    t.items.set(item.id, item);
    if (item.kind === "hls") probeHls(tabId, item);
    notify(tabId);
    return item;
  }

  async function probeHls(tabId, item) {
    try {
      const info = await withReferer(tabId, () => g.TwilightHLS.probe(item.url));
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

  let ruleId = 9000;
  /** Run fn while extension requests (offscreen fetches, downloads) carry the page Referer. */
  async function withReferer(tabId, fn) {
    const t = tabs.get(tabId);
    const page = t && t.pageUrl;
    const dnr = chrome.declarativeNetRequest;
    if (!page || !dnr || !dnr.updateSessionRules) return fn();
    const id = ++ruleId;
    let origin = "";
    try {
      origin = new URL(page).origin;
    } catch (e) {}
    try {
      await dnr.updateSessionRules({
        addRules: [
          {
            id,
            priority: 1,
            action: {
              type: "modifyHeaders",
              requestHeaders: [
                { header: "Referer", operation: "set", value: page },
                ...(origin ? [{ header: "Origin", operation: "set", value: origin }] : []),
              ],
            },
            condition: { tabIds: [-1], resourceTypes: ["xmlhttprequest", "media", "other", "main_frame", "sub_frame"] },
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
    const base = (title || "video").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 110) || "video";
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
      const timer = setInterval(async () => {
        const [d] = await chrome.downloads.search({ id: downloadId });
        if (!d) return;
        if (d.totalBytes > 0 && onProgress) onProgress(d.bytesReceived / d.totalBytes);
        if (d.state === "complete") {
          clearInterval(timer);
          resolve();
        } else if (d.state === "interrupted") {
          clearInterval(timer);
          reject(new Error(d.error || "Interrompu"));
        }
      }, 500);
    });
  }

  async function downloadFile(tabId, item) {
    const t = tabState(tabId);
    const id = await withReferer(tabId, () =>
      chrome.downloads.download({ url: item.url, filename: filename(t.title, item, extFor(item)), conflictAction: "uniquify" })
    );
    await waitDownload(id, (p) => setStatus(tabId, item, "downloading", { progress: p }));
  }

  /* HLS: Chrome needs an offscreen document (no DOM / blob URLs in service workers). */
  const pending = new Map(); // job id -> { onProgress, resolve, reject }

  async function ensureOffscreen() {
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
    });

    for (const f of files) {
      const id = await chrome.downloads.download({ url: f.url, filename: filename(t.title, item, f.ext, f.suffix), conflictAction: "uniquify" });
      await waitDownload(id).catch(() => {});
      if (chrome.offscreen) chrome.runtime.sendMessage({ target: "offscreen", type: "tv-revoke", url: f.url }).catch(() => {});
      else URL.revokeObjectURL(f.url);
    }
  }

  async function startDownload(tabId, itemId, variant = 0) {
    const t = tabs.get(tabId);
    const item = t && t.items.get(itemId);
    if (!item || item.status === "downloading") return;
    if (item.drm) return setStatus(tabId, item, "error", { error: "Protégée (DRM)" });
    setStatus(tabId, item, "downloading", { progress: 0, error: "" });
    try {
      if (item.kind === "hls") await downloadHls(tabId, item, variant);
      else await downloadFile(tabId, item);
      setStatus(tabId, item, "done", { progress: 1 });
    } catch (e) {
      const msg = String((e && e.message) || e);
      setStatus(tabId, item, "error", { error: msg === "DRM" ? "Protégée (DRM)" : msg.slice(0, 80) });
    }
  }

  /* ---------- Messages ---------- */

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("tv-")) return false;
    const tabId = sender.tab ? sender.tab.id : msg.tabId;

    switch (msg.type) {
      case "tv-dom": // from detect.js
        if (sender.tab) {
          const s = tabState(tabId);
          if (sender.frameId === 0) {
            s.title = msg.title || s.title;
            s.pageUrl = cleanUrl(sender.tab.url || "");
          }
          for (const u of msg.urls || []) addItem(tabId, { url: u, frameId: sender.frameId });
        }
        break;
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
      case "tv-list":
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
