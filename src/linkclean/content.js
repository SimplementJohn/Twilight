/* Twilight — Liens propres (content script, all frames, document_start).
 * - Copy cleaning: copying a selected URL that carries tracking parameters puts the cleaned URL
 *   in the clipboard instead. Page links (href) are never rewritten.
 * - Shortener links (bit.ly, t.co…) clicked: the background resolves, cleans and opens them.
 * - AMP pages (top frame): replaced by their canonical page.
 * Also writes the clipboard for the "Copier le lien propre" context menu (message "lc-write"). */
(function () {
  "use strict";
  if (globalThis.__twilightLinkClean) return;
  globalThis.__twilightLinkClean = true;

  const C = globalThis.TwilightLinkCleaner;
  if (!C || !globalThis.chrome || !chrome.storage) return;

  let settings = { enabled: true, copy: true, amp: true, unshorten: true, excluded: [] };
  const S = globalThis.TwilightSettings;
  let pageHost = "";
  try {
    pageHost = C.hostOf(location.hostname);
  } catch (e) {}
  const topHost = S ? S.topHost() || pageHost : pageHost;
  const paused = () => !!(S && (S.isPaused(topHost) || S.isPaused(pageHost)));

  function apply(v) {
    const s = v && typeof v === "object" ? v : {};
    settings = {
      enabled: s.enabled !== false,
      copy: s.copy !== false,
      amp: s.amp !== false,
      unshorten: s.unshorten !== false,
      excluded: Array.isArray(s.excluded) ? s.excluded : [],
    };
  }

  const loaded = Promise.all([
    chrome.storage.sync.get("linkclean").then((r) => apply(r.linkclean), () => {}),
    S ? S.pausedReady : null,
  ]);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.linkclean) apply(changes.linkclean.newValue);
  });

  /** Selected text, including inside <input> / <textarea> (not part of getSelection()). */
  function selectedText() {
    const el = document.activeElement;
    if (el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && /^(text|url|search)$/i.test(el.type || "text")))) {
      try {
        if (typeof el.selectionStart === "number" && el.selectionEnd > el.selectionStart) {
          return el.value.slice(el.selectionStart, el.selectionEnd);
        }
      } catch (e) {}
    }
    const sel = document.getSelection ? document.getSelection() : null;
    return sel ? sel.toString() : "";
  }

  function cleaned(text) {
    const t = (text || "").trim();
    if (!/^https?:\/\/\S+$/i.test(t) || t.length > 8192) return null;
    const r = C.cleanUrl(t, { excluded: settings.excluded });
    return r.removed.length ? r : null;
  }

  // Capture on window: runs before the page's own copy handlers (they can still override).
  window.addEventListener(
    "copy",
    (e) => {
      if (!settings.enabled || !settings.copy || !e.clipboardData) return;
      if (C.matchExcluded(pageHost, settings.excluded) || paused()) return;
      const r = cleaned(selectedText());
      if (!r) return;
      e.clipboardData.setData("text/plain", r.url);
      e.preventDefault();
      try {
        chrome.runtime.sendMessage({ type: "lc-copied", removed: r.removed }).catch(() => {});
      } catch (err) {
        /* extension reloaded: old content script */
      }
    },
    true
  );

  const off = () =>
    !settings.enabled || paused() || !!C.matchExcluded(pageHost, settings.excluded) || !!C.matchExcluded(topHost, settings.excluded);

  /* ---------- "Déplier les liens courts": the background resolves, cleans and opens ---------- */

  window.addEventListener(
    "click",
    (e) => {
      if (!settings.unshorten || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const a = (e.composedPath ? e.composedPath() : [e.target]).find((n) => n && n.localName === "a" && n.href);
      if (!a || !C.isShortener(a.href) || off()) return;
      const target = (a.getAttribute("target") || "").toLowerCase();
      const newTab = target === "_blank";
      // Navigations of this frame only from the top page; iframes keep their own links.
      const top = window === window.top;
      if (!newTab && !(target === "_top" || (top && (target === "" || target === "_self")))) return;
      const href = a.href;
      e.preventDefault();
      e.stopImmediatePropagation();
      const fallback = () => (newTab ? window.open(href, "_blank", "noopener") : location.assign(href));
      try {
        chrome.runtime.sendMessage({ type: "lc-unshorten", url: href, newTab }).then((r) => (r && r.ok ? 0 : fallback()), fallback);
      } catch (err) {
        fallback(); // extension reloaded: old content script
      }
    },
    true
  );

  /* ---------- "Contourner les pages AMP": AMP page -> its canonical page (top frame) ---------- */

  function ampRedirect() {
    if (window !== window.top || !settings.amp || off()) return;
    const html = document.documentElement;
    if (!html || !(html.hasAttribute("amp") || html.hasAttribute("⚡"))) return;
    const link = document.querySelector('link[rel="canonical"][href]');
    if (!link) return;
    let can;
    try {
      can = new URL(link.getAttribute("href"), location.href);
    } catch (e) {
      return;
    }
    const bare = (u) => String(u).split("#")[0];
    if (!/^https?:$/.test(can.protocol) || bare(can.href) === bare(location.href)) return;
    // Came from the canonical page (its own "AMP" link, or back from it): leave the user there.
    if (document.referrer && bare(document.referrer) === bare(can.href)) return;
    const key = "twilight-amp:" + bare(location.href);
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch (e) {}
    location.replace(C.cleanUrl(can.href, { excluded: settings.excluded }).url);
  }

  if (window === window.top) {
    const domReady = new Promise((r) =>
      document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", r, { once: true }) : r()
    );
    Promise.all([loaded, domReady]).then(ampRedirect, () => {});
  }

  /* ---------- Clipboard write for the context menu ---------- */

  function writeViaCopyEvent(text) {
    let done = false;
    const onCopy = (e) => {
      e.stopImmediatePropagation();
      e.clipboardData.setData("text/plain", text);
      e.preventDefault();
      done = true;
    };
    document.addEventListener("copy", onCopy, true);
    try {
      document.execCommand("copy");
    } catch (e) {}
    document.removeEventListener("copy", onCopy, true);
    return done;
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== "lc-write" || typeof msg.text !== "string") return false;
    if (writeViaCopyEvent(msg.text)) {
      sendResponse({ ok: true });
      return false;
    }
    navigator.clipboard.writeText(msg.text).then(
      () => sendResponse({ ok: true }),
      (e) => sendResponse({ ok: false, error: String(e) })
    );
    return true;
  });
})();
