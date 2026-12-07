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
  // Site settings follow the tab: an iframe uses its top page's host (excluding example.com
  // also leaves its embeds alone). Chrome: ancestorOrigins; Firefox: same-origin top only.
  function topHostname() {
    if (window === window.top) return location.hostname;
    try {
      const ao = location.ancestorOrigins;
      if (ao && ao.length) return new URL(ao[ao.length - 1]).hostname;
    } catch (e) {}
    try {
      return window.top.location.hostname;
    } catch (e) {
      return location.hostname;
    }
  }
  const host = S.cleanHost(topHostname());
  const frameHost = S.cleanHost(location.hostname);
  const siteFix = globalThis.TwilightSites ? globalThis.TwilightSites.forHost(frameHost) : null; // CSS fixes target the frame's own site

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

  /* ---------- Shadow DOM ----------
   * Web components keep their CSS inside their shadow root, out of reach of the document
   * sheet. Each known root gets its own rewritten <style data-twilight="shadow">, and is
   * observed like the document. Closed roots are reached through the content-script API. */
  const shadows = new Map(); // ShadowRoot -> { style, css, sheets[] }
  const domApi = typeof chrome !== "undefined" && chrome.dom && chrome.dom.openOrClosedShadowRoot;
  function shadowOf(el) {
    if (el.shadowRoot) return el.shadowRoot;
    if (!el.localName.includes("-")) return null; // closed roots: custom elements only (cheap)
    try {
      if (domApi) return chrome.dom.openOrClosedShadowRoot(el) || null;
      if ("openOrClosedShadowRoot" in el) return el.openOrClosedShadowRoot || null; // Firefox
    } catch (e) {}
    return null;
  }
  /** Finds shadow roots under root (an element, document or shadow root), nested ones included. */
  function findShadows(root) {
    const found = [];
    const seen = new Set();
    // Known roots are walked too: a component inside them may have attached its own root since.
    const walk = (r) => {
      const all = r.querySelectorAll("*");
      for (let i = 0; i < all.length; i++) {
        const sr = shadowOf(all[i]);
        if (!sr || seen.has(sr)) continue;
        seen.add(sr);
        if (!shadows.has(sr)) found.push(sr);
        walk(sr);
      }
    };
    if (root.nodeType === 1) {
      const sr = shadowOf(root);
      if (sr && !seen.has(sr)) {
        seen.add(sr);
        if (!shadows.has(sr)) found.push(sr);
        walk(sr);
      }
    }
    walk(root);
    for (const sr of found) addShadow(sr);
    return found.length;
  }
  function addShadow(sr) {
    if (shadows.has(sr)) return;
    const style = makeStyle("", "shadow");
    shadows.set(sr, { style, css: "", sheets: [] });
    if (observer) {
      observer.observe(sr, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["style", "bgcolor", "fill", "stroke", "color"],
      });
    }
    R.processInlineTree(sr);
    sheetsDirty = true;
    followUp();
  }
  /* Components often render and adopt their sheets a moment after attaching the root, which
   * no mutation reports: look again shortly instead of waiting for the 2 s safety net. */
  let followTimers = [];
  function followUp() {
    if (followTimers.length) return;
    followTimers = [60, 500].map((ms, i, all) =>
      setTimeout(() => {
        if (i === all.length - 1) followTimers = [];
        if (!running) return;
        findShadows(document);
        rebuildShadows();
      }, ms)
    );
  }
  function rebuildShadows() {
    for (const [sr, s] of shadows) {
      if (!sr.host || !sr.host.isConnected) {
        s.style.remove();
        shadows.delete(sr);
        continue;
      }
      const sheets = [...sr.styleSheets];
      if (sr.adoptedStyleSheets) sheets.push(...sr.adoptedStyleSheets);
      const parts = [];
      for (const sheet of sheets) {
        if (sheet.disabled || isOwn(sheet)) continue;
        const css = sheetCss(sheet);
        if (css) parts.push(css);
      }
      const css = parts.join("\n");
      if (css !== s.css) {
        s.css = css;
        s.style.textContent = css;
      }
      if (css && sr.lastElementChild !== s.style) sr.appendChild(s.style);
      else if (!css && s.style.isConnected) s.style.remove();
      syncAdopted(sr, s, css);
    }
  }
  function dropShadows() {
    const roots = [...shadows.keys()];
    for (const [sr, s] of shadows) {
      s.style.remove();
      s.style.textContent = "";
      unadopt(sr, s);
    }
    shadows.clear();
    return roots;
  }

  function makeStyle(css, kind) {
    const el = document.createElement("style");
    el.setAttribute("data-twilight", kind);
    el.textContent = css;
    return el;
  }

  /* ---------- Stylesheets ---------- */

  const ownSheets = new WeakSet(); // our constructed sheets (no ownerNode)
  function isOwn(sheet) {
    if (ownSheets.has(sheet)) return true;
    const n = sheet.ownerNode;
    return n && n.nodeType === 1 && n.hasAttribute("data-twilight");
  }

  /* adoptedStyleSheets come after every <style>/<link> of their root in the cascade, so an
   * override <style> loses against them. When a root adopts sheets, our CSS is also adopted,
   * last. holder keeps our sheet per root. */
  function syncAdopted(root, holder, css) {
    let list;
    try {
      list = root.adoptedStyleSheets;
    } catch (e) {
      return;
    }
    if (!list) return;
    const pageHas = list.some((s) => !ownSheets.has(s));
    if (!pageHas || !css) {
      if (holder.adopted && list.includes(holder.adopted)) root.adoptedStyleSheets = list.filter((s) => s !== holder.adopted);
      return;
    }
    try {
      if (!holder.adopted) {
        holder.adopted = new CSSStyleSheet();
        ownSheets.add(holder.adopted);
      }
      if (holder.adoptedCss !== css) {
        holder.adopted.replaceSync(css);
        holder.adoptedCss = css;
      }
      if (list[list.length - 1] !== holder.adopted) root.adoptedStyleSheets = [...list.filter((s) => s !== holder.adopted), holder.adopted];
    } catch (e) {
      /* Firefox Xray / foreign-document sheet: the <style> override stays */
    }
  }
  function unadopt(root, holder) {
    try {
      if (holder.adopted && root.adoptedStyleSheets.includes(holder.adopted)) root.adoptedStyleSheets = root.adoptedStyleSheets.filter((s) => s !== holder.adopted);
    } catch (e) {}
    holder.adoptedCss = null;
  }
  const docAdopt = {};

  function fetchRemote(url, depth = 0) {
    if (remoteCss.has(url) || depth > 2) return;
    if (!chrome.runtime || !chrome.runtime.id) return; // orphaned after an extension reload
    remoteCss.set(url, null);
    chrome.runtime
      .sendMessage({ type: "twilight-fetch-css", url })
      .then((res) => {
        if (!res) {
          // No answer: the background is restarting (or was just reloaded). Retry a few times.
          retryRemote(url, depth);
          return;
        }
        if (!res.ok) {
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
        remoteVersion++;
        imports.forEach((u) => fetchRemote(u, depth + 1));
        // Only readable sheets that @import this URL cached "" for it.
        if (importedUrls.has(url)) sheetCache = new WeakMap();
        markSheetsDirty();
      })
      .catch(() => retryRemote(url, depth));
  }

  const remoteTries = new Map();
  function retryRemote(url, depth) {
    const n = (remoteTries.get(url) || 0) + 1;
    remoteTries.set(url, n);
    if (n > 3) {
      remoteCss.set(url, "");
      return;
    }
    setTimeout(() => {
      remoteCss.delete(url);
      fetchRemote(url, depth);
    }, 800 * n);
  }

  let remoteVersion = 0; // bumped when a remote sheet arrives
  const importedUrls = new Set(); // @import targets found inside readable sheets
  function onImport(url) {
    importedUrls.add(url);
    fetchRemote(url);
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
    const css = R.wrapMedia(R.processRules(rules, onImport), sheet.media && sheet.media.mediaText);
    sheetCache.set(sheet, { n: rules.length, css });
    sheetsChanged = true;
    return css;
  }

  let sheetsChanged = false; // set by sheetCss on a cache miss
  let lastSheets = [];
  let lastRemoteCount = -1;

  function rebuildSheets(secondPass = false) {
    if (!running) return;
    const varsBefore = R.varsVersion;
    sheetsChanged = secondPass;
    const parts = [];
    const sheets = [...document.styleSheets];
    if (document.adoptedStyleSheets) sheets.push(...document.adoptedStyleSheets);
    const active = sheets.filter((sh) => !sh.disabled && !isOwn(sh));
    for (const sheet of active) {
      const css = sheetCss(sheet);
      if (css) parts.push(css);
    }
    // New custom properties were found: sheets processed before them could not resolve
    // their var() chains, so redo the whole pass once with the complete registry.
    if (!secondPass && R.varsVersion !== varsBefore) {
      sheetCache = new WeakMap();
      return rebuildSheets(true);
    }
    // Nothing new (same sheets, all cached, no remote CSS arrived): skip the big join/compare.
    const remoteCount = remoteVersion;
    const sameList = active.length === lastSheets.length && active.every((sh, i) => sh === lastSheets[i]);
    if (!sheetsChanged && sameList && remoteCount === lastRemoteCount && lastCss) {
      keepLast();
      syncAdopted(document, docAdopt, lastCss);
      rebuildShadows();
      return;
    }
    lastSheets = active;
    lastRemoteCount = remoteCount;
    if (siteFix && siteFix.css) parts.push(`/* Twilight site fix: ${frameHost} */\n${siteFix.css}`);
    const css = parts.join("\n");
    if (css !== lastCss) {
      lastCss = css;
      mainStyle.textContent = css;
    }
    keepLast();
    syncAdopted(document, docAdopt, lastCss);
    rebuildShadows();
  }

  /** Our override sheet must stay the last element of <html> to win on source order. */
  function keepLast() {
    const root = document.documentElement;
    if (root && root.lastElementChild !== mainStyle) root.appendChild(mainStyle);
  }

  /* ---------- Scheduling ---------- */

  // Three kinds of work, done only when needed: stylesheet rebuild (style/link added or
  // changed), inline rewrite of one element (style attribute changed), subtree scan (nodes added).
  let sheetsDirty = true;
  const attrEls = new Set();

  function schedule() {
    if (timer || !running) return;
    timer = setTimeout(flush, 30);
  }

  function markSheetsDirty() {
    sheetsDirty = true;
    schedule();
  }

  function flush() {
    timer = null;
    if (!running) return;
    if (sheetsDirty) {
      sheetsDirty = false;
      rebuildSheets(); // first: fills the custom property registry used by inline styles
    }
    for (const el of attrEls) {
      if (el.isConnected) R.processInline(el);
    }
    attrEls.clear();
    let newShadows = 0;
    for (const el of pendingEls) {
      if (!el.isConnected) continue;
      R.processInlineTree(el);
      newShadows += findShadows(el);
    }
    pendingEls.clear();
    if (newShadows) rebuildShadows();
  }

  const isStyleNode = (n) => n.localName === "style" || (n.localName === "link" && /stylesheet/i.test(n.rel || ""));

  function onMutations(list) {
    for (const m of list) {
      const t = m.target;
      if (m.type === "attributes") {
        // Our own overlays (video pill, target box) are not recolored.
        if (t.closest && t.closest("[data-twilight-video]")) continue;
        attrEls.add(t);
        continue;
      }
      if (t.nodeType === 1 && t.hasAttribute && t.hasAttribute("data-twilight")) continue; // our nodes
      if (t.nodeType === 11 && !m.addedNodes.length && !m.removedNodes.length) continue;
      if (t.localName === "style") {
        sheetsDirty = true; // CSS-in-JS rewrote a <style>
        continue;
      }
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1 || n.hasAttribute("data-twilight") || n.hasAttribute("data-twilight-video")) continue;
        if (isStyleNode(n) || (n.firstElementChild && n.getElementsByTagName("style").length)) sheetsDirty = true;
        pendingEls.add(n);
      }
      for (const n of m.removedNodes) {
        if (n.nodeType === 1 && !n.hasAttribute("data-twilight") && isStyleNode(n)) sheetsDirty = true;
      }
    }
    schedule();
  }

  function onLoadCapture(e) {
    const t = e.target;
    if (t && (t.localName === "link" || t.localName === "style")) markSheetsDirty();
  }

  /* ---------- Already-dark detection ---------- */

  function siteIsDark() {
    // Read the page's own colors: switch off our sheets and undo our inline rewrites on <html>/<body>.
    const own = [prePaint, baseStyle, mainStyle, ...[...shadows.values()].map((s) => s.style)].filter(Boolean);
    own.forEach((s) => s.sheet && (s.sheet.disabled = true));
    const adopted = [docAdopt, ...shadows.values()].map((h) => h.adopted).filter(Boolean);
    adopted.forEach((s) => (s.disabled = true));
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
      result = (C.luminance(c) < 0.15 && !!text && C.luminance(text) > 0.35) || samplesDark(pick);
    } finally {
      own.forEach((s) => s.sheet && (s.sheet.disabled = false));
      adopted.forEach((s) => (s.disabled = false));
      if (!result) roots.forEach((el) => R.processInline(el));
    }
    return result;
  }

  /** App shells (YouTube: transparent body, colors on <ytd-app>): sample what is on screen. */
  function samplesDark(pick) {
    const w = innerWidth, h = innerHeight;
    if (!w || !h || !document.elementFromPoint) return false;
    const fallback = pick(document.body) || pick(document.documentElement) || { r: 255, g: 255, b: 255, a: 1 };
    let dark = 0, total = 0;
    for (const [x, y] of [[0.5, 0.5], [0.25, 0.3], [0.75, 0.7], [0.5, 0.12], [0.15, 0.8]]) {
      let el = document.elementFromPoint(w * x, h * y);
      if (!el || el.closest("[data-twilight-video]")) continue;
      total++;
      let bg = null;
      // Skip inline colors we rewrote ourselves: they would make a light site look dark.
      for (let n = el; n && !bg; n = n.parentElement) bg = R.wroteInline(n, "background-color") ? null : pick(n);
      bg = bg || fallback;
      if (C.luminance(bg) >= 0.15) continue;
      // Text color only means something on an element that holds text.
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!hasText) {
        dark++;
        continue;
      }
      const text = R.wroteInline(el, "color") ? null : C.parseColor(getComputedStyle(el).color);
      if (text && C.luminance(text) > 0.35) dark++;
    }
    return total >= 3 && dark >= total - 1;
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

  /** Original site rule that sets prop on el (readable sheets only), for the report. */
  function sourceRule(el, props) {
    let found = null;
    const visit = (rules) => {
      for (let i = rules.length - 1; i >= 0 && !found; i--) {
        const r = rules[i];
        try {
          if (r.cssRules && r.cssRules.length && !r.style) visit(r.cssRules);
          else if (r.style && r.selectorText && el.matches(r.selectorText)) {
            for (const p of props) {
              const v = r.style.getPropertyValue(p);
              if (v) {
                found = `${r.selectorText.slice(0, 90)} { ${p}: ${v.slice(0, 80)} }`;
                break;
              }
            }
          }
        } catch (e) {}
      }
    };
    const sheets = [...document.styleSheets].filter((sh) => !isOwn(sh)).reverse();
    for (const sh of sheets) {
      if (found) break;
      try {
        visit(sh.cssRules);
      } catch (e) {}
    }
    if (!found && el.getAttribute("style")) found = `style="${el.getAttribute("style").slice(0, 100)}"`;
    return found || "(introuvable : feuille cross-origin ou style calculé)";
  }

  function diagnose() {
    const report = {
      url: location.href,
      title: document.title,
      themeRunning: running,
      detectedAsAlreadyDark: nativeDark,
      siteFix: !!siteFix,
      viewport: `${innerWidth}x${innerHeight}`,
      sheets: { total: 0, readable: 0, crossOrigin: 0, fetched: 0, fetchFailed: 0, failedUrls: [] },
      overrideCssBytes: lastCss.length,
      lightAreas: [],
      lowContrastText: [],
      formFields: [],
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
    for (const [url, v] of remoteCss) {
      if (v && typeof v === "object") report.sheets.fetched++;
      else if (v === "") {
        report.sheets.fetchFailed++;
        if (report.sheets.failedUrls.length < 5) report.sheets.failedUrls.push(url.slice(0, 120));
      }
    }
    if (!document.body) return report;

    const lightEls = [];
    const textGroups = new Map(); // "color|bg" -> group
    const els = document.body.querySelectorAll("*");
    const limit = Math.min(els.length, 6000);
    for (let i = 0; i < limit; i++) {
      const el = els[i];
      if (el.closest("[data-twilight],[data-twilight-video]")) continue;
      const r = el.getBoundingClientRect();
      if (r.width * r.height < 16 || r.bottom < 0 || r.top > innerHeight * 2) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || +cs.opacity === 0) continue;

      const bg = C.parseColor(cs.backgroundColor);
      if (bg && bg.a > 0.8 && C.luminance(bg) > 0.45 && r.width * r.height > 2500 && lightEls.length < 15) {
        // Nested light boxes are the same problem: keep the outermost one.
        if (!lightEls.some((o) => o.contains(el))) {
          lightEls.push(el);
          report.lightAreas.push({ selector: selectorOf(el), background: hexOf(bg), size: `${Math.round(r.width)}x${Math.round(r.height)}`, el });
        }
      }

      const field = el.localName === "input" || el.localName === "textarea" || el.localName === "select";
      if (field && report.formFields.length < 12 && !/^(hidden|checkbox|radio|range|color|file|image|submit|button|reset)$/i.test(el.type || "")) {
        const fg = C.parseColor(cs.color);
        const under = effectiveBg(el);
        if (fg) {
          const ratio = contrast(fg, under);
          report.formFields.push({ selector: selectorOf(el), type: el.type || el.localName, color: hexOf(fg), background: hexOf(under), ratio: +ratio.toFixed(2), ok: ratio >= 4.5 ? "oui" : "NON", el });
        }
      }

      const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
      if (ownText) {
        const fg = C.parseColor(cs.color);
        const under = effectiveBg(el);
        if (fg && fg.a > 0.5) {
          const ratio = contrast(fg, under);
          if (ratio < 3) {
            const key = hexOf(fg) + "|" + hexOf(under);
            let g = textGroups.get(key);
            if (!g) {
              if (textGroups.size >= 12) continue;
              textGroups.set(key, (g = { color: hexOf(fg), background: hexOf(under), ratio: +ratio.toFixed(2), count: 0, examples: [], el }));
            }
            g.count++;
            if (g.examples.length < 3) g.examples.push(el.textContent.trim().replace(/\s+/g, " ").slice(0, 30));
            if (!g.selector) g.selector = selectorOf(el);
          }
        }
      }

      if ((el.localName === "svg" || el.localName === "path" || el.localName === "use") && report.darkIcons.length < 12) {
        const fill = C.parseColor(cs.fill);
        const under = effectiveBg(el);
        if (fill && fill.a > 0.5 && cs.fill !== "none" && contrast(fill, under) < 2) {
          report.darkIcons.push({ selector: selectorOf(el), fill: hexOf(fill), background: hexOf(under) });
        }
      }
    }
    report.lowContrastText = [...textGroups.values()].sort((a, b) => b.count - a.count);
    report.lowContrastText.forEach((g) => (g.examples = g.examples.map((e) => `« ${e} »`).join(", ")));

    // Where each problem comes from: the site rule behind it (a handful of lookups only).
    for (const row of report.lightAreas.slice(0, 8)) row.source = sourceRule(row.el, ["background-color", "background"]);
    for (const row of report.lowContrastText.slice(0, 8)) row.source = sourceRule(row.el, ["color"]);
    for (const row of report.formFields.filter((f) => f.ok === "NON").slice(0, 6)) row.source = sourceRule(row.el, ["color", "-webkit-text-fill-color"]);
    for (const list of [report.lightAreas, report.lowContrastText, report.formFields]) list.forEach((row) => delete row.el);
    return report;
  }

  if (window === window.top) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (msg && msg.type === "twilight-status") {
        sendResponse({ running, nativeDark });
        return false;
      }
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
    // Safety net for changes no mutation reports (insertRule, adoptedStyleSheets): cheap when nothing changed.
    interval = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (findShadows(document)) sheetsDirty = true;
      rebuildSheets();
    }, 2000);

    pendingEls.add(root);
    schedule();

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", checkNativeDark, { once: true });
    } else {
      checkNativeDark();
    }
    window.addEventListener("load", () => {
      checkNativeDark();
      setTimeout(checkNativeDark, 1500); // SPAs render (and pick their theme) after load
    }, { once: true });
  }

  function stop() {
    if (!running) return;
    running = false;
    clearTimeout(timer);
    timer = null;
    clearInterval(interval);
    followTimers.forEach(clearTimeout);
    followTimers = [];
    if (observer) observer.disconnect();
    observer = null;
    document.removeEventListener("load", onLoadCapture, true);
    pendingEls.clear();
    attrEls.clear();
    lastSheets = [];
    sheetsDirty = true;
    baseStyle && baseStyle.remove();
    mainStyle && mainStyle.remove();
    if (mainStyle) mainStyle.textContent = "";
    lastCss = "";
    sheetCache = new WeakMap();
    unadopt(document, docAdopt);
    R.restoreAllInline(dropShadows());
  }

  function apply(settings) {
    const active = settings.enabled && !S.isExcluded(host, settings.excluded) && !S.isPaused(host) &&
      !(siteFix && siteFix.off);
    if (active) start();
    else stop();
  }

  Promise.all([S.getSettings(), S.pausedReady])
    .then(([settings]) => {
      prePaint.remove(); // before apply(): the already-dark check must not see it
      apply(settings);
    })
    .catch(() => prePaint.remove());

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" || !(changes.enabled || changes.excluded || changes.paused)) return;
    // Turned back on by the user: judge "already dark" again (the page may have changed theme since).
    if (!running) nativeDark = false;
    S.getSettings().then(apply).catch(() => {});
  });
})();
