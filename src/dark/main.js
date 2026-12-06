/* Twilight — content script entry: lifecycle, observers, live enable/disable. */
(function () {
  "use strict";
  if (window.__twilightLoaded) return;
  window.__twilightLoaded = true;

  const type = document.contentType || "text/html";
  if (!/^(text\/html|application\/xhtml\+xml|text\/plain)$/.test(type)) return;

  const S = globalThis.TwilightSettings;
  const C = globalThis.TwilightColor;
  const R = globalThis.TwilightRewriter;
  const host = S.cleanHost(location.hostname);

  const BASE_CSS = `
html{background-color:#191919 !important;color-scheme:dark !important}
:where(html,body){color:#EFEFEF}
:where(input,textarea,select,button){background-color:#1F1F1F;color:#EFEFEF;border-color:#303030}
:where(:link){color:#9DB8E8}
:where(:visited){color:#B9A3D9}
::selection{background-color:#303030 !important;color:#EFEFEF !important}
::placeholder{color:#7D7D7D}
*{scrollbar-color:#303030 #191919}
`;

  /* Pre-paint: dark background immediately, before settings arrive, to avoid a white flash. */
  const prePaint = makeStyle("html{background-color:#191919 !important}", "pre");
  document.documentElement.appendChild(prePaint);

  let running = false;
  let nativeDark = false;
  let baseStyle = null;
  let mainStyle = null;
  let observer = null;
  let timer = null;
  let interval = null;
  let lastCss = "";
  let sheetCache = new WeakMap(); // CSSStyleSheet -> {n, css}
  const remoteCss = new Map(); // url -> css | null (pending)
  const pendingEls = new Set();

  function makeStyle(css, kind) {
    const el = document.createElement("style");
    el.setAttribute("data-twilight", kind);
    el.textContent = css;
    return el;
  }

  /* ---------- Stylesheets ---------- */

  function isOwn(sheet) {
    const n = sheet.ownerNode;
    return n && n.nodeType === 1 && n.hasAttribute("data-twilight");
  }

  function fetchRemote(url, depth = 0) {
    if (remoteCss.has(url) || depth > 2) return;
    remoteCss.set(url, null);
    chrome.runtime
      .sendMessage({ type: "twilight-fetch-css", url })
      .then((res) => {
        if (!res || !res.ok) {
          remoteCss.set(url, "");
          return;
        }
        let css = "";
        try {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(res.text); // @import rules are dropped here, handled below
          css = R.processRules(sheet.cssRules);
        } catch (e) {}
        const imports = [];
        res.text.replace(/@import\s+(?:url\()?\s*['"]?([^'")\s;]+)/gi, (_, u) => {
          try {
            imports.push(new URL(u, url).href);
          } catch (e) {}
        });
        remoteCss.set(url, { css, imports });
        imports.forEach((u) => fetchRemote(u, depth + 1));
        sheetCache = new WeakMap(); // sheets that @import this URL cached "" for it
        schedule();
      })
      .catch(() => remoteCss.set(url, ""));
  }

  function remoteText(url, seen = new Set()) {
    if (seen.has(url)) return "";
    seen.add(url);
    const r = remoteCss.get(url);
    if (!r) return "";
    return r.imports.map((u) => remoteText(u, seen)).join("\n") + r.css;
  }

  function sheetCss(sheet) {
    let rules = null;
    try {
      rules = sheet.cssRules;
    } catch (e) {}
    if (!rules) {
      if (sheet.href) {
        if (!remoteCss.has(sheet.href)) fetchRemote(sheet.href);
        return R.wrapMedia(remoteText(sheet.href), sheet.media && sheet.media.mediaText);
      }
      return "";
    }
    const cached = sheetCache.get(sheet);
    if (cached && cached.n === rules.length) return cached.css;
    const css = R.wrapMedia(R.processRules(rules, (u) => fetchRemote(u)), sheet.media && sheet.media.mediaText);
    sheetCache.set(sheet, { n: rules.length, css });
    return css;
  }

  function rebuildSheets(secondPass = false) {
    if (!running) return;
    const varsBefore = R.varsVersion;
    const parts = [];
    const sheets = [...document.styleSheets];
    if (document.adoptedStyleSheets) sheets.push(...document.adoptedStyleSheets);
    for (const sheet of sheets) {
      if (sheet.disabled || isOwn(sheet)) continue;
      const css = sheetCss(sheet);
      if (css) parts.push(css);
    }
    // New custom properties were found: sheets processed before them could not resolve
    // their var() chains, so redo the whole pass once with the complete registry.
    if (!secondPass && R.varsVersion !== varsBefore) {
      sheetCache = new WeakMap();
      return rebuildSheets(true);
    }
    const css = parts.join("\n");
    if (css !== lastCss) {
      lastCss = css;
      mainStyle.textContent = css;
    }
    keepLast();
  }

  /** Our override sheet must stay the last element of <html> to win on source order. */
  function keepLast() {
    const root = document.documentElement;
    if (root && root.lastElementChild !== mainStyle) root.appendChild(mainStyle);
  }

  /* ---------- Scheduling ---------- */

  function schedule() {
    if (timer || !running) return;
    timer = setTimeout(flush, 30);
  }

  function flush() {
    timer = null;
    if (!running) return;
    rebuildSheets(); // first: fills the custom property registry used by inline styles
    for (const el of pendingEls) {
      if (el.isConnected) R.processInlineTree(el);
    }
    pendingEls.clear();
  }

  function onMutations(list) {
    for (const m of list) {
      if (m.type === "attributes") {
        pendingEls.add(m.target);
        continue;
      }
      const t = m.target;
      if (t.nodeType === 1 && (t.localName === "style" || t.hasAttribute?.("data-twilight"))) {
        // text of a <style> changed (ignore our own nodes)
        continue;
      }
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1 || n.hasAttribute("data-twilight")) continue;
        pendingEls.add(n);
      }
    }
    schedule();
  }

  function onLoadCapture(e) {
    const t = e.target;
    if (t && (t.localName === "link" || t.localName === "style")) schedule();
  }

  /* ---------- Already-dark detection ---------- */

  function siteIsDark() {
    // Read the page's own colors: switch off our sheets and undo our inline rewrites on <html>/<body>.
    const own = [prePaint, baseStyle, mainStyle].filter(Boolean);
    own.forEach((s) => s.sheet && (s.sheet.disabled = true));
    const roots = [document.documentElement, document.body].filter(Boolean);
    roots.forEach((el) => R.restoreInline(el));
    let result = false;
    try {
      const pick = (el) => {
        if (!el) return null;
        const c = C.parseColor(getComputedStyle(el).backgroundColor);
        return c && c.a > 0.5 ? c : null;
      };
      const c = pick(document.body) || pick(document.documentElement) || { r: 255, g: 255, b: 255, a: 1 };
      result = C.luminance(c) < 0.15;
    } finally {
      own.forEach((s) => s.sheet && (s.sheet.disabled = false));
      if (!result) roots.forEach((el) => R.processInline(el));
    }
    return result;
  }

  function checkNativeDark() {
    if (!running || !document.body) return;
    if (siteIsDark()) {
      nativeDark = true;
      stop();
    }
  }

  /* ---------- Lifecycle ---------- */

  function start() {
    if (running || nativeDark) return;
    running = true;
    baseStyle = baseStyle || makeStyle(BASE_CSS, "base");
    mainStyle = mainStyle || makeStyle("", "main");
    const root = document.documentElement;
    root.insertBefore(baseStyle, root.firstChild); // lowest priority
    root.appendChild(mainStyle);

    observer = new MutationObserver(onMutations);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "bgcolor", "fill", "stroke", "color"],
    });
    document.addEventListener("load", onLoadCapture, true);
    interval = setInterval(() => document.visibilityState === "visible" && rebuildSheets(), 2000);

    pendingEls.add(root);
    schedule();

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", checkNativeDark, { once: true });
    } else {
      checkNativeDark();
    }
    window.addEventListener("load", checkNativeDark, { once: true });
  }

  function stop() {
    if (!running) return;
    running = false;
    clearTimeout(timer);
    timer = null;
    clearInterval(interval);
    if (observer) observer.disconnect();
    observer = null;
    document.removeEventListener("load", onLoadCapture, true);
    pendingEls.clear();
    baseStyle && baseStyle.remove();
    mainStyle && mainStyle.remove();
    if (mainStyle) mainStyle.textContent = "";
    lastCss = "";
    sheetCache = new WeakMap();
    R.restoreAllInline();
  }

  function apply(settings) {
    const active = settings.enabled && !S.isExcluded(host, settings.excluded);
    if (active) start();
    else stop();
  }

  S.getSettings()
    .then((settings) => {
      prePaint.remove(); // before apply(): the already-dark check must not see it
      apply(settings);
    })
    .catch(() => prePaint.remove());

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && (changes.enabled || changes.excluded)) S.getSettings().then(apply);
  });
})();
