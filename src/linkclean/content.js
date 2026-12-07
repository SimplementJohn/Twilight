/* Twilight — Liens propres : copy cleaning (content script, all frames, document_start).
 * Copying a selected URL that carries tracking parameters puts the cleaned URL in the
 * clipboard instead. Page links (href) are never rewritten. Also writes the clipboard for
 * the "Copier le lien propre" context menu (message "lc-write" from the background). */
(function () {
  "use strict";
  if (globalThis.__twilightLinkClean) return;
  globalThis.__twilightLinkClean = true;

  const C = globalThis.TwilightLinkCleaner;
  if (!C || !globalThis.chrome || !chrome.storage) return;

  let settings = { enabled: true, copy: true, excluded: [] };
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
      excluded: Array.isArray(s.excluded) ? s.excluded : [],
    };
  }

  chrome.storage.sync.get("linkclean").then((r) => apply(r.linkclean), () => {});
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
