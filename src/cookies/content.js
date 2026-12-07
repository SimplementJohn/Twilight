/* Twilight — cookie banners: content script (document_start, all frames).
 * Finds consent banners (known CMPs first, then a generic text-based fallback) and refuses
 * them: refusal button, or settings panel -> uncheck optional toggles -> save. Never clicks
 * an accept button. Does nothing at all while disabled or excluded for the tab's site. */
(function () {
  "use strict";
  if (window.__twilightCookies) return;
  window.__twilightCookies = true;

  const type = document.contentType || "text/html";
  if (!/^(text\/html|application\/xhtml\+xml)$/.test(type)) return;

  const S = globalThis.TwilightSettings;
  const RULES = globalThis.TwilightCookieRules || [];
  if (!S || !chrome.storage) return;

  const isTop = window === window.top;
  // Settings follow the tab: an iframe (e.g. the Sourcepoint dialog) uses its top page's host.
  function topHostname() {
    if (isTop) return location.hostname;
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
  const frameHost = S.cleanHost(location.hostname) || "";
  if (!host) return;
  // Generic detection inside iframes only for frames that look like a consent dialog.
  const CMP_FRAME = /consent|privacy|cmp|cookie|gdpr|trustarc|sourcepoint|didomi|onetrust|usercentrics|quantcast|sp-prod/i;
  const genericHere = isTop || CMP_FRAME.test(frameHost);
  const rules = RULES.filter((r) => (r.hosts ? r.hosts.test(frameHost) : isTop || !r.frame));

  /* ---------- Vocabulary (normalized: lowercase, no accents, no punctuation) ---------- */

  const REFUSE = [
    /^(tout|tous|toutes) (refuser|rejeter)\b/,
    /^(refuser|rejeter)( et fermer)?$/,
    /^(refuser|rejeter) (tout|tous|toutes)\b/,
    /^(refuser|rejeter) (les |tous les )?(cookies|traceurs)\b/,
    /^je refuse\b/,
    /^non,? merci\b/,
    /continuer sans (accepter|consentir|approuver)/,
    /^(je )?(n'accepte|ne veux) pas\b/,
    /ne pas (autoriser|accepter|consentir)/,
    /(cookies? |traceurs )?(strictement )?(necessaires?|essentiels?) uniquement/,
    /(uniquement|seulement) (les )?(cookies |traceurs )?(strictement )?(necessaires|essentiels|obligatoires)/,
    /^accepter (uniquement|seulement) (les )?(cookies )?(essentiels|necessaires|obligatoires)/,
    /refuser les cookies (optionnels|non essentiels|facultatifs)/,
    /^reject\b/,
    /^(decline|deny|refuse|disagree)\b/,
    /^i (decline|refuse|disagree|do not agree)\b/,
    /^do not (accept|consent|agree)\b/,
    /^no,? thanks\b/,
    /continue without (accepting|agreeing|consent)/,
    /\bonly (strictly )?(necessary|essential|required)\b/,
    /\b(necessary|essential|required) (cookies )?only\b/,
    /^use (only )?(necessary|essential) cookies/,
    /^(accept|allow) (only )?(strictly )?(necessary|essential|required)( cookies)?( only)?$/,
    /decline optional cookies/,
    /ablehnen/,
    /^nur (notwendige|essenzielle|erforderliche)/,
    /^rechazar/,
    /^solo (las )?(cookies )?(necesarias|esenciales)/,
    /^rifiut/,
    /^(alles )?weigeren/,
    /^(recusar|rejeitar)/,
  ];
  const ACCEPT = /\b(accept\w*|j'accepte|autoris\w*|allow|agree|ok|okay|d'accord|compris|got it|consent|consentir|je consens|akzeptieren|zustimmen|einverstanden|aceptar|accett\w*|continuer|continue|valider tout|tout valider)\b/;
  const SETTINGS = [
    /^(parametrer|personnaliser|parametres|preferences|options|configurer|reglages|je choisis|choisir)\b/,
    /^gerer\b/,
    /\bgerer (les |mes )?(options|preferences|cookies|choix|parametres)/,
    /plus d'options/,
    /parametres (des )?cookies/,
    /^(manage|customi[sz]e|settings|preferences|options|more options|configure|set preferences)\b/,
    /(cookie|cookies|privacy) (settings|preferences)/,
    /^(einstellungen|anpassen|configurar|personalizar|gestisci|personalizza|impostazioni)/,
  ];
  const SAVE = [
    /^(enregistrer|sauvegarder|valider|confirmer)\b/,
    /confirmer (mes|les) choix/,
    /^(save|confirm|submit)\b/,
    /^(accepter|autoriser|allow|accept) (la |ma |my )?(selection|choix)/,
    /^(speichern|auswahl (bestatigen|speichern)|guardar|salva|conferma)/,
  ];
  const ESSENTIAL = /necessaire|essentiel|obligatoire|strictement|indispensable|required|necessary|essential|strictly|notwendig/;
  const COOKIE_TEXT = /cookie|traceur|consentement|consent|donnees personnelles|vie privee|confidentialite|privacy|personal data|rgpd|gdpr|datenschutz/;
  // Generic (no site rule) detection needs a cookie/consent word: "privacy" alone also covers
  // checkout bars, chat widgets and terms-of-service dialogs.
  const COOKIE_STRONG = /cookie|traceur|tracker|consentement|consent|rgpd|gdpr|datenschutz/;
  // Accept words strong enough to hide a generic block ("ok", "continue" are everywhere).
  const ACCEPT_STRONG = /\b(accept\w*|j'accepte|autoris\w*|allow( all)?|agree|consent|consentir|je consens|akzeptieren|zustimmen|aceptar|accett\w*|tout accepter)\b/;

  const norm = (s) =>
    (s || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[’`]/g, "'")
      .replace(/[^a-z0-9' ]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  function label(el) {
    let t = el.tagName === "INPUT" ? el.value : el.innerText || el.textContent;
    t = norm(t);
    if (!t) t = norm(el.getAttribute("aria-label") || el.getAttribute("title"));
    return t.length > 80 ? "" : t;
  }
  const any = (list, t) => list.some((re) => re.test(t));
  const isRefuse = (t) => !!t && any(REFUSE, t);
  const isAccept = (t) => !!t && ACCEPT.test(t) && !isRefuse(t);
  const isSettings = (t) => !!t && any(SETTINGS, t) && !ACCEPT.test(t);
  const isSave = (t) => !!t && any(SAVE, t) && !(ACCEPT.test(t) && /\b(tout|tous|all|alle|todo|tutto)\b/.test(t));

  /* ---------- DOM helpers ---------- */

  const BTN = "button, a, [role=button], input[type=button], input[type=submit], [onclick]";

  function visible(el) {
    if (!el || !el.isConnected) return false;
    if (el.checkVisibility) {
      const o = { checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true };
      if (!el.checkVisibility(o)) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  }

  // A CMP box counts as shown if it is visible itself or holds a visible button
  // (wrappers with display:contents or zero size).
  function shown(el) {
    if (visible(el)) return true;
    for (const b of el.querySelectorAll(BTN)) if (visible(b)) return true;
    return false;
  }

  function qsa(root, sel) {
    if (!sel || !root) return [];
    try {
      return [...root.querySelectorAll(sel)];
    } catch (e) {
      return []; // :has() & co. on an old engine
    }
  }

  // Shadow rules search inside their host (its open shadow root, else its light DOM), never
  // the whole document: their box selectors are too loose for that.
  function rootOf(rule) {
    if (!rule.shadow) return document;
    const hosts = qsa(document, rule.shadow);
    for (const h of hosts) if (h.shadowRoot) return h.shadowRoot;
    return hosts[0] || null;
  }

  const cookieText = (el) => COOKIE_TEXT.test(norm((el.textContent || "").slice(0, 3000)));

  function firstShown(root, sel) {
    return qsa(root, sel).find(shown) || null;
  }

  // A button from a rule's selector: visible, and never something that reads as "accept".
  function pickBtn(root, sel, extra) {
    for (const b of qsa(root, sel)) {
      if (!visible(b)) continue;
      const t = label(b);
      if (isAccept(t) && !(extra && extra(t))) continue;
      return b;
    }
    return null;
  }

  function findText(scope, test) {
    if (!scope) return null;
    const list = qsa(scope, BTN);
    // Buttons living in open shadow roots of the scope's direct children (web-component banners).
    for (const el of scope.children || []) if (el.shadowRoot) list.push(...qsa(el.shadowRoot, BTN));
    for (const b of list) {
      if (!visible(b)) continue;
      if (test(label(b))) return b;
    }
    return null;
  }

  // A link that would leave the page (settings pages, privacy policy) is not a dialog button.
  function navigates(el) {
    if (el.tagName !== "A") return false;
    const h = el.getAttribute("href");
    if (!h || h === "#" || h.startsWith("#") || /^javascript:/i.test(h)) return false;
    try {
      const u = new URL(h, location.href);
      return u.pathname !== location.pathname || u.host !== location.host;
    } catch (e) {
      return false;
    }
  }

  function click(el) {
    try {
      el.click();
    } catch (e) {}
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------- Generic banner detection ---------- */

  const CANDIDATES =
    "[id*=cookie i],[class*=cookie i],[id*=consent i],[class*=consent i],[id*=gdpr i],[class*=gdpr i]," +
    "[id*=rgpd i],[class*=rgpd i],[id*=cmp i],[class*=cmp i],[aria-label*=cookie i],[aria-label*=consent i]," +
    "[id*=privacy i],[class*=privacy i],[role=dialog],[role=alertdialog],dialog[open]";

  function positioned(el) {
    for (let i = 0; el && el !== document.body && i < 5; i++, el = el.parentElement) {
      const p = getComputedStyle(el).position;
      if (p === "fixed" || p === "sticky") return true;
      if (el.getAttribute("role") === "dialog" || el.getAttribute("role") === "alertdialog" || el.tagName === "DIALOG") return true;
    }
    return false;
  }

  function genericBanners() {
    const body = document.body;
    if (!body) return [];
    const set = new Set(qsa(body, CANDIDATES));
    // Fixed/sticky top-level blocks without telling names.
    for (const a of body.children) {
      for (const el of [a, ...a.children]) {
        if (set.has(el) || el.tagName === "SCRIPT" || el.tagName === "STYLE") continue;
        const p = getComputedStyle(el).position;
        if (p === "fixed" || p === "sticky") set.add(el);
      }
    }
    const out = [];
    for (const el of set) {
      if (el === body || el === document.documentElement) continue;
      const txt = el.textContent || "";
      if (txt.length < 20 || txt.length > 8000) continue;
      if (!COOKIE_STRONG.test(norm(txt.slice(0, 3000)))) continue;
      // No "cmp": every Adobe AEM component is "cmp-*".
      const named = /cookie|consent|gdpr|rgpd/i.test((el.id || "") + " " + (el.className && el.className.baseVal === undefined ? el.className : ""));
      if (!named && !positioned(el)) continue;
      if (!visible(el) && !shown(el)) continue;
      out.push(el);
    }
    // Innermost first: the smallest block that still holds the buttons.
    return out.sort((a, b) => (a.textContent || "").length - (b.textContent || "").length);
  }

  /* ---------- State ---------- */

  const MAX_ATTEMPTS = 3;
  const WATCH_MS = 10000;
  let active = false;
  let attempts = 0;
  let busy = false;
  let done = false; // banner refused (or hidden) on this page
  let reported = false;
  let deadline = 0;
  let observer = null;
  let scanTimer = null;
  let lastScan = 0;
  let timers = [];
  let hideStyle = null;
  const hideSel = new Set();
  let handledRule = null;

  function report(cmp, method) {
    if (reported) return;
    reported = true;
    try {
      if (chrome.runtime && chrome.runtime.id) chrome.runtime.sendMessage({ type: "ck-handled", cmp, method, host }).catch(() => {});
    } catch (e) {}
  }

  function addHide(sel) {
    if (!sel || hideSel.has(sel)) return;
    hideSel.add(sel);
    if (!hideStyle) {
      hideStyle = document.createElement("style");
      hideStyle.setAttribute("data-twilight", "cookies");
    }
    hideStyle.textContent = [...hideSel].map((s) => s + "{display:none !important}").join("\n");
    if (!hideStyle.isConnected) (document.head || document.documentElement).appendChild(hideStyle);
  }

  function hideEl(el) {
    el.setAttribute("data-twilight-ck-hide", "");
    addHide("[data-twilight-ck-hide]");
  }

  // CMPs block scrolling while open; only undone once we handled a banner, and only if the
  // page is actually longer than the window.
  function unlockScroll(rule) {
    const els = [document.documentElement, document.body].filter(Boolean);
    for (const el of els) {
      for (const c of (rule && rule.unlock ? rule.unlock.split(/\s+/) : [])) el.classList.remove(c);
    }
    const doc = document.scrollingElement || document.documentElement;
    if (doc.scrollHeight <= innerHeight + 40) return;
    for (const el of els) {
      const cs = getComputedStyle(el);
      if (cs.overflowY === "hidden" || cs.overflow === "hidden") el.style.setProperty("overflow", "auto", "important");
      if (el === document.body && cs.position === "fixed" && el.style.position === "fixed") el.style.removeProperty("position");
    }
  }

  function afterHandled(rule, method, box) {
    done = true;
    handledRule = rule;
    report(rule.name, method);
    // Check a little later: the CMP normally closes itself; otherwise retry, then hide.
    later(1500, () => {
      const still = box && box.isConnected && shown(box);
      if (still && attempts < MAX_ATTEMPTS && method !== "hidden") {
        done = false;
        scan(true);
        return;
      }
      if (still) hideBanner(rule, box);
      unlockScroll(rule);
    });
    later(4000, () => unlockScroll(rule));
  }

  function hideBanner(rule, box) {
    if (rule.hide) addHide(rule.hide);
    else if (box) hideEl(box);
  }

  function later(ms, fn) {
    timers.push(setTimeout(fn, ms));
  }

  /* ---------- Handling ---------- */

  // Refuse inside one banner. Returns true when something was clicked.
  function handle(rule, root, box) {
    if (attempts >= MAX_ATTEMPTS) return false;
    // Text fallback only inside something that talks about cookies / consent.
    const talks = cookieText(box);
    const refuse = (rule.reject && pickBtn(root, rule.reject)) || (talks && findText(box, isRefuse));
    if (refuse) {
      attempts++;
      click(refuse);
      afterHandled(rule, "click", box);
      return true;
    }
    let open = rule.open && pickBtn(root, rule.open);
    if (open && isAccept(label(open))) open = null;
    if (!open && talks) {
      open = findText(box, isSettings);
      if (open && navigates(open)) open = null;
    }
    if (open) {
      attempts++;
      settingsFlow(rule, root, box, open);
      return true;
    }
    return false;
  }

  function panelFor(rule, root, box) {
    const p = rule.panel && firstShown(root, rule.panel);
    if (p) return p;
    if (box && box.isConnected && shown(box) && box.querySelector("input[type=checkbox], [role=switch]")) return box;
    const toggles = "input[type=checkbox], [role=switch], [role=checkbox]";
    for (const el of genericBanners()) if (el.querySelector(toggles)) return el;
    return box && box.isConnected && shown(box) ? box : null;
  }

  function rowText(el) {
    let t = "";
    if (el.labels && el.labels[0]) t = el.labels[0].textContent;
    t += " " + (el.getAttribute("aria-label") || "");
    let p = el.parentElement;
    for (let i = 0; p && i < 4 && norm(t).length < 4; i++, p = p.parentElement) t += " " + (p.textContent || "").slice(0, 200);
    return norm(t);
  }

  function uncheck(scope) {
    let n = 0;
    const sel = "input[type=checkbox]:checked:not(:disabled), [role=switch][aria-checked=true], [role=checkbox][aria-checked=true]";
    for (const el of qsa(scope, sel)) {
      if (el.getAttribute("aria-disabled") === "true" || el.closest("[aria-disabled=true], fieldset:disabled")) continue;
      if (ESSENTIAL.test(rowText(el))) continue;
      click(el);
      const still = el.tagName === "INPUT" ? el.checked : el.getAttribute("aria-checked") === "true";
      if (still && el.labels && el.labels[0]) click(el.labels[0]);
      n++;
    }
    return n;
  }

  async function settingsFlow(rule, root, box, open) {
    busy = true;
    try {
      click(open);
      await sleep(800);
      root = (rule.shadow && rootOf(rule)) || root;
      const panel = panelFor(rule, root, box);
      // Many panels have their own "refuse all".
      const refuse = (rule.reject && pickBtn(root, rule.reject)) || (panel && findText(panel, isRefuse));
      if (refuse) {
        click(refuse);
        afterHandled(rule, "settings", panel || box);
        return;
      }
      if (!panel || panel === document.body) return;
      uncheck(panel);
      await sleep(250);
      const save = (rule.save && pickBtn(root, rule.save, (t) => /selection|choix/.test(t))) || findText(panel, isSave);
      if (save) {
        click(save);
        afterHandled(rule, "settings", panel);
      }
    } finally {
      busy = false;
    }
  }

  const GENERIC = { name: "Bandeau générique" };

  function scan(force) {
    if (!active || busy) return;
    const now = Date.now();
    if (now > deadline) return finish();
    if (done) return;
    if (!force && now - lastScan < 300) {
      if (!scanTimer) scanTimer = setTimeout(() => ((scanTimer = null), scan()), 300);
      return;
    }
    lastScan = now;

    for (const rule of rules) {
      const root = rootOf(rule);
      const box = root && firstShown(root, rule.box);
      if (!box) continue;
      if (rule.frame && !rule.reject && !rule.open && qsa(box, rule.frame).length) continue; // dialog lives in its iframe
      if (handle(rule, root, box)) return;
      if (rule.frame) continue;
    }
    if (!genericHere) return;
    for (const el of genericBanners()) {
      if (handle({ ...GENERIC }, document, el)) return;
    }
  }

  // End of the watch window: a banner still shown and never handled is hidden.
  function finish() {
    stopWatching();
    if (done || !active) return;
    for (const rule of rules) {
      const root = rootOf(rule);
      const box = root && firstShown(root, rule.box);
      if (!box || (rule.hosts && rule.box === "body")) continue;
      hideBanner(rule, box);
      done = true;
      report(rule.name, "hidden");
      unlockScroll(rule);
      return;
    }
    if (!genericHere) return;
    for (const el of genericBanners()) {
      // Only something that looks like a real consent banner: overlay + an accept button.
      if (!positioned(el) || !findText(el, (t) => isAccept(t) && ACCEPT_STRONG.test(t))) continue;
      hideEl(el);
      done = true;
      report(GENERIC.name, "hidden");
      unlockScroll(null);
      return;
    }
  }

  function stopWatching() {
    if (observer) observer.disconnect();
    observer = null;
    clearTimeout(scanTimer);
    scanTimer = null;
  }

  function start() {
    stopWatching();
    for (const t of timers) clearTimeout(t);
    timers = [];
    attempts = 0;
    done = false;
    busy = false;
    deadline = Date.now() + WATCH_MS;
    const go = () => {
      if (!active) return;
      deadline = Date.now() + WATCH_MS;
      observer = new MutationObserver(() => scan());
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "open", "hidden"] });
      scan(true);
      for (const ms of [500, 1500, 3000, 6000]) later(ms, () => scan(true));
      later(WATCH_MS + 50, () => scan(true));
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go, { once: true });
    else go();
  }

  function stop() {
    active = false;
    stopWatching();
    for (const t of timers) clearTimeout(t);
    timers = [];
  }

  /* ---------- Settings ---------- */

  let cfgNow = null;
  function apply(cfg) {
    cfgNow = cfg;
    const c = cfg && typeof cfg === "object" ? cfg : {};
    const on = c.enabled !== false && !S.matchExcluded(host, Array.isArray(c.excluded) ? c.excluded : []) &&
      !S.isPaused(host);
    if (on && !active) {
      active = true;
      start();
    } else if (!on && active) {
      stop();
    }
  }

  Promise.all([chrome.storage.sync.get("cookies"), S.pausedReady])
    .then(([s]) => apply(s.cookies))
    .catch(() => {});

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    if (changes.cookies) apply(changes.cookies.newValue);
    else if (changes.paused) apply(cfgNow);
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== "ck-retry" || !active) return false;
    reported = false;
    if (hideStyle) hideStyle.remove();
    hideStyle = null;
    hideSel.clear();
    start();
    return false;
  });
})();
