/* Twilight — skip YouTube sponsor segments (content script, YouTube top frame only).
 * Segments come from the public SponsorBlock database through the background (tv-sb: only a
 * 4-character prefix of the video id's SHA-256 leaves the browser). Off by default:
 * chrome.storage.sync "videoPlay".sponsor. Categories: sponsor, selfpromo, interaction. */
(function () {
  "use strict";
  if (window !== window.top || !/(^|\.)youtube\.com$/i.test(location.hostname)) return;
  if (window.__twilightSponsor) return;
  window.__twilightSponsor = true;
  if (!globalThis.chrome || !chrome.storage || !globalThis.TwilightVideoSites) return;

  const S = globalThis.TwilightSettings;
  const VS = globalThis.TwilightVideoSites;
  const paused = () => !!(S && S.isPaused(S.cleanHost(location.hostname)));

  let enabled = false;
  let vid = "";
  let segments = []; // [[start, end], ...] in seconds
  let lastSkip = 0;

  const currentId = () => VS.youtubeId(location.href) || "";

  async function refresh() {
    const id = enabled && !paused() ? currentId() : "";
    if (id === vid) return;
    vid = id;
    segments = [];
    if (!id) return;
    let r = null;
    try {
      r = await chrome.runtime.sendMessage({ type: "tv-sb", id });
    } catch (e) {}
    if (vid === id && r && Array.isArray(r.segments)) segments = r.segments;
  }

  Promise.all([chrome.storage.sync.get("videoPlay"), S ? S.pausedReady : null])
    .then(([s]) => {
      enabled = !!(s.videoPlay && s.videoPlay.sponsor);
      refresh();
    })
    .catch(() => {});

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" || !(changes.videoPlay || changes.paused)) return;
    if (changes.videoPlay) enabled = !!(changes.videoPlay.newValue && changes.videoPlay.newValue.sponsor);
    vid = "";
    refresh();
  });

  // YouTube is a single-page app: the video changes without a reload.
  window.addEventListener("yt-navigate-finish", refresh);
  if (globalThis.navigation && navigation.addEventListener) navigation.addEventListener("navigatesuccess", refresh);

  document.addEventListener(
    "timeupdate",
    (e) => {
      const v = e.target;
      if (!v || v.localName !== "video" || !segments.length || !enabled || paused()) return;
      if (currentId() !== vid) return refresh();
      if (document.querySelector(".ad-showing")) return; // ads play in the same element
      const t = v.currentTime;
      for (const [a, b] of segments) {
        if (t >= a && t < b - 0.3 && Date.now() - lastSkip > 800) {
          lastSkip = Date.now();
          v.currentTime = b;
          toast();
          break;
        }
      }
    },
    true
  );

  /* ---------- Small in-page notice ---------- */

  let box = null;
  let timer = 0;
  function toast() {
    if (!box) {
      box = document.createElement("div");
      box.setAttribute("data-twilight-video", "");
      box.style.cssText = "all:initial;position:fixed;left:18px;bottom:18px;z-index:2147483645;pointer-events:none";
      const root = box.attachShadow({ mode: "closed" });
      const p = document.createElement("div");
      p.textContent = "Twilight · sponsor passé";
      p.style.cssText =
        "font:13px system-ui,'Segoe UI',sans-serif;color:#EFEFEF;background:#1F1F1F;border:1px solid #303030;" +
        "border-left:3px solid #D97757;border-radius:10px;padding:8px 12px;box-shadow:0 10px 30px rgba(0,0,0,.45);" +
        "transition:opacity .3s;opacity:0";
      root.append(p);
      box.p = p;
    }
    if (!box.isConnected) document.documentElement.appendChild(box);
    requestAnimationFrame(() => (box.p.style.opacity = "1"));
    clearTimeout(timer);
    timer = setTimeout(() => (box.p.style.opacity = "0"), 2200);
  }
})();
