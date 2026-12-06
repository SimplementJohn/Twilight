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
  const siteFix = globalThis.TwilightSites ? globalThis.TwilightSites.forHost(host) : null;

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
    if (siteFix && siteFix.css) parts.push(`/* Twilight site fix: ${host} */\n${siteFix.css}`);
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
      // A real dark theme has a dark background AND light text; a dark html background
      // behind light content cards (or a loading splash) must not switch Twilight off.
      const text = C.parseColor(getComputedStyle(document.body || document.documentElement).color);
      result = C.luminance(c) < 0.15 && !!text && C.luminance(text) > 0.35;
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

  /* ---------- Diagnostics (for "Signaler ce site" reports) ---------- */

  function contrast(a, b) {
    const la = C.luminance(a), lb = C.luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  function selectorOf(el) {
    const parts = [];
    for (let n = el, depth = 0; n && n.nodeType === 1 && depth < 4; n = n.parentElement, depth++) {
      let p = n.localName;
      if (n.id) {
        parts.unshift(`${p}#${n.id}`);
        break;
      }
      const cls = typeof n.className === "string" ? n.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
      if (cls.length) p += "." + cls.join(".");
      parts.unshift(p);
    }
    return parts.join(" > ");
  }

  function effectiveBg(el) {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const c = C.parseColor(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0.5) return c;
    }
    return C.parseColor(getComputedStyle(document.documentElement).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
  }

  const hexOf = (c) => (c ? "#" + [c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase() : "");

  function diagnose() {
    const report = {
      url: location.href,
      title: document.title,
      themeRunning: running,
      detectedAsAlreadyDark: nativeDark,
      siteFix: !!siteFix,
      viewport: `${innerWidth}x${innerHeight}`,
      sheets: { total: 0, readable: 0, crossOrigin: 0, fetched: 0, fetchFailed: 0 },
      overrideCssBytes: lastCss.length,
      lightAreas: [],
      lowContrastText: [],
      darkIcons: [],
    };
    for (const sheet of document.styleSheets) {
      if (isOwn(sheet)) continue;
      report.sheets.total++;
      try {
        sheet.cssRules;
        report.sheets.readable++;
      } catch (e) {
        report.sheets.crossOrigin++;
      }
    }
    for (const v of remoteCss.values()) {
      if (v && typeof v === "object") report.sheets.fetched++;
      else if (v === "") report.sheets.fetchFailed++;
    }
    if (!document.body) return report;

    const els = document.body.querySelectorAll("*");
    const limit = Math.min(els.length, 5000);
    for (let i = 0; i < limit; i++) {
      const el = els[i];
      if (el.closest("[data-twilight],[data-twilight-video]")) continue;
      const r = el.getBoundingClientRect();
      if (r.width * r.height < 16 || r.bottom < 0 || r.top > innerHeight * 2) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || +cs.opacity === 0) continue;

      const bg = C.parseColor(cs.backgroundColor);
      if (bg && bg.a > 0.8 && C.luminance(bg) > 0.45 && r.width * r.height > 2500 && report.lightAreas.length < 25) {
        report.lightAreas.push({ selector: selectorOf(el), background: hexOf(bg), size: `${Math.round(r.width)}x${Math.round(r.height)}` });
      }

      const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
      if (ownText && report.lowContrastText.length < 30) {
        const fg = C.parseColor(cs.color);
        const under = effectiveBg(el);
        if (fg && fg.a > 0.5) {
          const ratio = contrast(fg, under);
          if (ratio < 3) {
            report.lowContrastText.push({
              selector: selectorOf(el),
              text: el.textContent.trim().replace(/\s+/g, " ").slice(0, 50),
              color: hexOf(fg),
              background: hexOf(under),
              ratio: +ratio.toFixed(2),
            });
          }
        }
      }

      if ((el.localName === "svg" || el.localName === "path" || el.localName === "use") && report.darkIcons.length < 20) {
        const fill = C.parseColor(cs.fill);
        const under = effectiveBg(el);
        if (fill && fill.a > 0.5 && cs.fill !== "none" && contrast(fill, under) < 2) {
          report.darkIcons.push({ selector: selectorOf(el), fill: hexOf(fill), background: hexOf(under) });
        }
      }
    }
    return report;
  }

  if (window === window.top) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || msg.type !== "twilight-diagnose") return false;
      try {
        sendResponse(diagnose());
      } catch (e) {
        sendResponse({ error: String(e) });
      }
      return false;
    });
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
    const active = settings.enabled && !S.isExcluded(host, settings.excluded) && !(siteFix && siteFix.off);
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
