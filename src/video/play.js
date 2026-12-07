/* Twilight — video playback helpers (content script, all frames, document_start).
 * - Speed per site: chrome.storage.local "videoRates" {host: rate}, set from the popup. Applied when
 *   a media element loads or starts playing; a speed the user then picks in the site's own player
 *   is left alone until the next video.
 * - Autoplay blocking: chrome.storage.sync "videoPlay".blockAutoplay. A play that does not follow a
 *   user gesture is paused (muted looping background videos without controls are left alone).
 * Picture-in-Picture is injected by src/video/bg.js (chrome.scripting, needs the user's gesture).
 * Nothing happens on a site where Twilight is paused ("Pause sur ce site"). */
(function () {
  "use strict";
  if (window.__twilightPlay) return;
  window.__twilightPlay = true;
  if (!globalThis.chrome || !chrome.storage) return;

  const S = globalThis.TwilightSettings;
  const HOST = S ? S.topHost() : "";
  const paused = () => !!(S && S.isPaused(HOST));
  const GESTURE_MS = 4000;

  let rate = 1;
  let blockAutoplay = false;
  let lastGesture = 0;
  const changed = new WeakSet(); // media whose speed we set (reset to 1x when the speed is cleared)
  const allowed = new WeakSet(); // media the user started: later plays (buffering, next video) pass

  const isMedia = (el) => !!el && (el.localName === "video" || el.localName === "audio");

  function setRate(el) {
    const want = paused() ? 1 : rate;
    if (want === 1 && !changed.has(el)) return; // never touch the site's own speed
    try {
      if (Math.abs(el.playbackRate - want) > 0.001) el.playbackRate = want;
      if (want === 1) changed.delete(el);
      else changed.add(el);
    } catch (e) {}
  }

  const applyAll = () => document.querySelectorAll("video, audio").forEach(setRate);

  function readRate(rates) {
    const r = rates && typeof rates === "object" ? +rates[HOST] : 1;
    rate = r > 0.1 && r <= 4 ? r : 1;
  }

  Promise.all([
    chrome.storage.local.get("videoRates"),
    chrome.storage.sync.get("videoPlay"),
    S ? S.pausedReady : null,
  ])
    .then(([l, s]) => {
      readRate(l.videoRates);
      blockAutoplay = !!(s.videoPlay && s.videoPlay.blockAutoplay);
      applyAll();
    })
    .catch(() => {});

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.videoRates) {
      readRate(changes.videoRates.newValue);
      applyAll();
    } else if (area === "sync" && changes.videoPlay) {
      const v = changes.videoPlay.newValue;
      blockAutoplay = !!(v && v.blockAutoplay);
    } else if (area === "sync" && changes.paused) {
      applyAll();
    }
  });

  /* Media events do not bubble: listen in the capture phase on the document. */
  document.addEventListener("loadedmetadata", (e) => isMedia(e.target) && setRate(e.target), true);

  for (const type of ["pointerdown", "keydown", "touchstart"]) {
    window.addEventListener(type, (e) => e.isTrusted && (lastGesture = Date.now()), true);
  }

  function userStarted() {
    if (Date.now() - lastGesture < GESTURE_MS) return true;
    const ua = navigator.userActivation;
    return !!(ua && ua.isActive);
  }

  document.addEventListener(
    "play",
    (e) => {
      const el = e.target;
      if (!isMedia(el)) return;
      setRate(el);
      if (!blockAutoplay || paused() || allowed.has(el)) return;
      if (userStarted()) {
        allowed.add(el);
        return;
      }
      if (el.localName === "video" && el.muted && el.loop && !el.controls) return; // decorative background
      try {
        el.pause();
      } catch (err) {}
    },
    true
  );
})();
