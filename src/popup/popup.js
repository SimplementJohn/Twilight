/* Twilight — popup: seven tabs (theme, ads, trackers, cookies, links, videos, picker), fixed height, no scrolling. */
(async function () {
  "use strict";
  const S = globalThis.TwilightSettings;
  const T = globalThis.TPCommon;
  const $ = (id) => document.getElementById(id);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const host = tab ? S.normalizeHost(tab.url || "") : null;

  const parser = new DOMParser();
  const svg = (str) => parser.parseFromString(str, "text/html").body.firstChild;

  const X_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

  /* ---------- Toast ---------- */

  let toastTimer = 0;
  /** action: optional { label, fn } shown as a link in the toast (kept on screen longer). */
  function toast(text, color, action) {
    $("toast-text").textContent = text;
    $("toast-dot").style.background = color || "var(--accent)";
    const act = $("toast-act");
    act.hidden = !action;
    act.textContent = action ? action.label : "";
    act.onclick = action ? action.fn : null;
    $("toast").classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("toast").classList.remove("show"), action ? 4500 : 1600);
  }

  /* ---------- Tabs ---------- */

  const TABS = ["dark", "ads", "trackers", "cookies", "links", "videos", "picker"];
  let current = null;
  const tabHooks = {};

  function showTab(name, remember = true) {
    if (!TABS.includes(name) || name === current) return;
    const from = TABS.indexOf(current);
    const to = TABS.indexOf(name);
    current = name;
    document.querySelector(".tabs").style.setProperty("--tab", to);
    for (const t of TABS) {
      const on = t === name;
      $(`tab-${t}`).classList.toggle("active", on);
      $(`tab-${t}`).setAttribute("aria-selected", on);
      $(`tab-${t}`).tabIndex = on ? 0 : -1;
      const panel = $(`panel-${t}`);
      // Slide in from the side of the previous tab.
      panel.style.setProperty("--dir", TABS.indexOf(t) < (on ? from : to) ? -1 : 1);
      panel.classList.toggle("active", on);
    }
    if (remember) chrome.storage.local.set({ popupTab: name });
    if (tabHooks[name]) tabHooks[name]();
  }

  const TOOL_ICONS = {
    ads: globalThis.TwilightAdblockIcons && TwilightAdblockIcons.tab,
    trackers: globalThis.TwilightTrackerIcons && TwilightTrackerIcons.tab,
    cookies: globalThis.TwilightCookieIcons && TwilightCookieIcons.on,
    links: globalThis.TwilightLinkIcons && TwilightLinkIcons.tab,
  };
  for (const el of document.querySelectorAll("[data-icon]")) {
    const str = TOOL_ICONS[el.dataset.icon];
    if (str) el.append(svg(str));
  }

  for (const t of TABS) $(`tab-${t}`).addEventListener("click", () => showTab(t));
  document.querySelector(".tabs").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const i = (TABS.indexOf(current) + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length;
    showTab(TABS[i]);
    $(`tab-${TABS[i]}`).focus();
  });

  // First tab right away: the rest of the setup awaits storage and the background.
  {
    const { popupTab = "dark" } = await chrome.storage.local.get("popupTab");
    showTab(popupTab, false);
  }

  /* ---------- Folds: one open at a time keeps the panel within its height ---------- */

  function setFold(id, open) {
    const el = $(id);
    el.classList.toggle("open", open);
    el.querySelector(".fold-head").setAttribute("aria-expanded", open);
  }
  function toggleFold(id) {
    const open = !$(id).classList.contains("open");
    for (const f of document.querySelectorAll(".fold")) setFold(f.id, f.id === id && open);
    return open;
  }

  /* ---------- Dark theme ---------- */

  let lastCount = null;

  function renderDark(settings) {
    $("global").checked = settings.enabled;
    document.body.classList.toggle("dark-on", settings.enabled);
    $("dark-sub").textContent = settings.enabled ? "Actif sur tous les sites" : "En pause partout";

    const site = $("site");
    const note = $("note");
    if (host) {
      $("host").textContent = host;
      const match = S.matchExcluded(host, settings.excluded);
      site.checked = !match;
      site.disabled = false;
      note.classList.toggle("off", !!match);
      note.textContent = match && match !== host ? `Désactivé via ${match}` : match ? "Désactivé sur ce site" : "Actif sur ce site";
      $("site-row").classList.remove("unsupported");
      if (S.isPaused(host)) {
        site.disabled = true;
        note.classList.add("off");
        note.textContent = PAUSED_NOTE;
      } else if (!match && settings.enabled && tab) {
        // The page may have its own dark theme: the engine then stays off, say so.
        const check = () =>
          chrome.tabs.sendMessage(tab.id, { type: "twilight-status" }, { frameId: 0 }).then((r) => {
            if (r && r.nativeDark && $("note").textContent === "Actif sur ce site") $("note").textContent = "Site déjà sombre : thème non appliqué";
          }, () => {});
        setTimeout(check, 300); // after a toggle, let the page re-check first
      }
    } else {
      $("host").textContent = "Page non supportée";
      site.checked = false;
      site.disabled = true;
      note.classList.remove("off");
      note.textContent = "Pages internes du navigateur";
      $("site-row").classList.add("unsupported");
    }

    const list = $("list");
    list.textContent = "";
    for (const entry of settings.excluded) {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = entry;
      const btn = document.createElement("button");
      btn.className = "remove";
      btn.title = `Réactiver sur ${entry}`;
      btn.append(svg(X_ICON));
      btn.addEventListener("click", () => {
        li.classList.add("leaving");
        setTimeout(() => S.removeExcluded(entry).catch(syncFail), 200);
      });
      li.append(name, btn);
      list.append(li);
    }
    const n = settings.excluded.length;
    $("count").textContent = n;
    if (lastCount !== null && n !== lastCount) {
      $("count").classList.add("bump");
      setTimeout(() => $("count").classList.remove("bump"), 300);
    }
    lastCount = n;
    $("empty").hidden = n > 0;
  }

  function setFavicon() {
    const img = $("favicon");
    const globe = $("globe");
    const url = host && tab.favIconUrl && /^(https?:|data:)/.test(tab.favIconUrl) ? tab.favIconUrl : null;
    // SVG elements have no .hidden property: use the attribute.
    for (const row of document.querySelectorAll(".site-row")) {
      const im = row.querySelector(".favicon img");
      const gl = row.querySelector(".favicon svg");
      im.hidden = !url;
      gl.toggleAttribute("hidden", !!url);
      if (!url) continue;
      im.src = url;
      im.onerror = () => {
        im.hidden = true;
        gl.removeAttribute("hidden");
      };
    }
    if (url) siteGlow(url);
  }

  /**
   * Soft fade behind the site row in the favicon's colours (like the orange glow of the theme
   * card). The icon is fetched (host permission: no canvas tainting) and its opaque pixels are
   * sorted into hue buckets: the heaviest bucket gives the main colour, a clearly different
   * second bucket (if any) a fainter tint on the right. Colours are normalised so they glow on
   * #1F1F1F without turning muddy or neon; a grey / black / white icon gives a neutral glow.
   * Result cached per host in storage.session so the fade is there as soon as the popup opens.
   */
  const GLOW_VER = 2;

  function applyGlow(g) {
    for (const row of document.querySelectorAll(".site-row")) {
      row.style.setProperty("--site-rgb", g.a);
      if (g.b) row.style.setProperty("--site-rgb-2", g.b);
      row.classList.toggle("glow-2", !!g.b);
      row.classList.toggle("glow-grey", !!g.grey);
      row.classList.add("glow");
    }
  }

  const ICON_S = 32;

  function drawPixels(src) {
    const canvas = new OffscreenCanvas(ICON_S, ICON_S);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, ICON_S, ICON_S);
    return ctx.getImageData(0, 0, ICON_S, ICON_S).data; // throws if the canvas is tainted
  }

  // Firefox cannot draw an SVG without intrinsic size (viewBox only): give the root one.
  async function sizedSvg(blob) {
    const text = await blob.text();
    const fixed = text.replace(/<svg\b([^>]*?)(\/?)>/i, (m, attrs, close) => {
      const clean = attrs.replace(/\s(?:width|height)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
      return `<svg${clean} width="${ICON_S}" height="${ICON_S}"${close}>`;
    });
    return new Blob([fixed], { type: "image/svg+xml" });
  }

  async function iconPixels(url) {
    let blob = await (await fetch(url)).blob();
    let src;
    try {
      src = await createImageBitmap(blob);
    } catch (e) {
      // SVG favicons: createImageBitmap refuses them, an <img> on a blob: URL does not
      // (same origin, so the canvas stays readable).
      if (/svg/i.test(blob.type) || /^\s*(<\?xml|<svg)/i.test(await blob.slice(0, 256).text())) {
        blob = await sizedSvg(blob);
      }
      const objUrl = URL.createObjectURL(blob);
      try {
        src = new Image(ICON_S, ICON_S);
        src.src = objUrl;
        await src.decode();
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    }
    return drawPixels(src);
  }

  // Fetch refused (Firefox without host permission, CORS...): try the <img> already shown.
  // A cross-origin icon taints the canvas and getImageData throws: neutral row then.
  async function shownIconPixels() {
    const img = $("favicon");
    if (img.hidden || !img.src) throw new Error("no icon");
    await img.decode();
    return drawPixels(img);
  }

  // Short cache check (a data: favicon would otherwise be stored whole in storage.session).
  function urlTag(url) {
    let h = 0x811c9dc5;
    for (let i = 0; i < url.length; i++) h = Math.imul(h ^ url.charCodeAt(i), 0x01000193);
    return url.length.toString(36) + "." + (h >>> 0).toString(36);
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }

  function hslToRgb(h, s, l) {
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return [f(0), f(8), f(4)].map((v) => Math.round(v * 255)).join(", ");
  }

  function iconColors(px) {
    const N = 18; // 20° hue buckets
    const buckets = Array.from({ length: N }, () => ({ w: 0, x: 0, y: 0, s: 0, l: 0 }));
    let opaque = 0, colored = 0;
    for (let i = 0; i < px.length; i += 4) {
      const a = px[i + 3] / 255;
      if (a < 0.5) continue;
      opaque++;
      const [h, s, l] = rgbToHsl(px[i], px[i + 1], px[i + 2]);
      if (s < 0.22 || l < 0.12 || l > 0.92) continue; // greys, near black / white
      colored++;
      const w = a * s * (1 - Math.abs(l - 0.55));
      const bk = buckets[Math.floor(h / (360 / N)) % N];
      const rad = (h * Math.PI) / 180;
      bk.w += w;
      bk.x += Math.cos(rad) * w; // circular mean of the hue inside the bucket
      bk.y += Math.sin(rad) * w;
      bk.s += s * w;
      bk.l += l * w;
    }
    if (!opaque) return null;
    // Mostly grey icon (GitHub, Wikipedia, X...): neutral fade instead of nothing.
    if (colored / opaque < 0.08) return { a: "200, 200, 200", grey: true };
    // Merge each bucket with its neighbours so a hue split across two buckets still wins.
    const score = buckets.map((_, i) => buckets[i].w + 0.5 * (buckets[(i + 1) % N].w + buckets[(i + N - 1) % N].w));
    const order = score.map((v, i) => i).sort((p, q) => score[q] - score[p]);
    const tone = (i) => {
      const b = buckets[i];
      if (!b.w) return null;
      const h = ((Math.atan2(b.y, b.x) * 180) / Math.PI + 360) % 360;
      const s = Math.min(0.85, Math.max(0.5, b.s / b.w));
      const l = Math.min(0.66, Math.max(0.52, b.l / b.w));
      return hslToRgb(h, s, l);
    };
    const first = order[0];
    const out = { a: tone(first) };
    // Second colour: at least 60° away and a real share of the icon.
    const second = order.find((i) => {
      const d = Math.min(Math.abs(i - first), N - Math.abs(i - first));
      return d >= 3 && buckets[i].w >= buckets[first].w * 0.25;
    });
    if (second !== undefined) out.b = tone(second);
    return out;
  }

  async function siteGlow(url) {
    const key = "glow:" + host;
    const tag = urlTag(url);
    try {
      const cached = (await chrome.storage.session.get(key))[key];
      if (cached && cached.v === GLOW_VER && cached.tag === tag) return applyGlow(cached);
    } catch (e) { /* no storage.session: compute every time */ }
    try {
      let px;
      try {
        px = await iconPixels(url);
      } catch (e) {
        px = await shownIconPixels();
      }
      const g = iconColors(px);
      if (!g) return;
      applyGlow(g);
      chrome.storage.session.set({ [key]: { ...g, v: GLOW_VER, tag } }).catch(() => {});
    } catch (e) {
      /* no icon or unreadable: keep the neutral row */
    }
  }

  /* ---------- Pause sur ce site (every tool, shared sync list `paused`) ---------- */

  const PAUSED_NOTE = "Twilight en pause sur ce site";
  let pausedHere = false;

  function renderPause() {
    pausedHere = !!host && S.isPaused(host);
    document.body.classList.toggle("paused", pausedHere);
    const b = $("pause");
    b.disabled = !host;
    b.classList.toggle("paused", pausedHere);
    b.setAttribute("aria-pressed", pausedHere);
    $("status-text").textContent = pausedHere ? "En pause" : "Actif";
    b.title = !host
      ? "Page non supportée"
      : pausedHere
      ? `Reprendre tous les outils sur ${host}`
      : `Mettre tous les outils en pause sur ${host}`;
  }

  $("pause").addEventListener("click", async () => {
    if (!host) return;
    const next = !pausedHere;
    try {
      await S.setPaused(host, next);
    } catch (e) {
      return syncFail();
    }
    renderPause();
    S.getSettings().then(renderDark).catch(() => {});
    loadTools();
    renderPlay();
    toast(next ? `Pause sur ${host}` : `Twilight repris sur ${host}`, next ? "#7D7D7D" : undefined, {
      label: "Recharger",
      fn: () => {
        chrome.tabs.reload(tab.id).catch(() => {});
        window.close();
      },
    });
  });

  $("global").addEventListener("change", (e) => S.setEnabled(e.target.checked).catch(syncFail));
  // A failed sync write (quota) must not leave the switch lying: say so and re-render the stored state.
  const syncFail = () => {
    toast("Enregistrement impossible (quota de synchronisation)", "#e5484d");
    S.getSettings().then(renderDark).catch(() => {});
  };
  $("site").addEventListener("change", (e) => S.setSiteActive(host, e.target.checked).catch(syncFail));
  $("excluded-toggle").addEventListener("click", () => toggleFold("excluded"));

  // Firefox MV3: host permissions may need an explicit grant.
  const ALL = { origins: ["<all_urls>"] };
  try {
    if (!(await chrome.permissions.contains(ALL))) {
      $("perm-card").hidden = false;
      $("grant").addEventListener("click", async () => {
        if (await chrome.permissions.request(ALL)) $("perm-card").hidden = true;
      });
    }
  } catch (e) {}

  /* ---------- Site report ---------- */

  async function renderReportCount() {
    const { reports = [] } = await chrome.storage.local.get("reports");
    const mine = host ? reports.filter((r) => r.host === host).length : 0;
    $("r-count").hidden = mine === 0;
    $("r-count").textContent = mine;
    $("r-count").title = `${mine} rapport(s) pour ce site`;
  }

  $("report-toggle").addEventListener("click", () => {
    if (toggleFold("report")) setTimeout(() => $("r-note").focus(), 200);
  });
  $("r-folder").addEventListener("click", () => chrome.runtime.sendMessage({ type: "twilight-open-reports" }).catch(() => chrome.downloads.showDefaultFolder()));
  if (!host) $("report").hidden = true;

  $("r-save").addEventListener("click", async () => {
    const btn = $("r-save");
    btn.disabled = true;
    $("r-status").textContent = "Capture et diagnostic…";
    let res;
    try {
      res = await chrome.runtime.sendMessage({ type: "twilight-report", tabId: tab.id, note: $("r-note").value.trim() });
    } catch (e) {
      res = { ok: false, error: String(e.message || e) };
    }
    btn.disabled = false;
    if (!res) {
      // Unpacked extensions serve popup files fresh but keep the old background until reloaded.
      $("r-status").textContent = "Pas de réponse : rechargez Twilight (Extensions, ↻).";
      return;
    }
    if (res.ok) {
      $("r-note").value = "";
      $("r-status").textContent = `Enregistré : ${res.folder.replace(/\/[^/]+$/, "")}`;
      $("r-status").title = res.path || res.folder;
      toast("Rapport enregistré");
      renderReportCount();
    } else {
      $("r-status").textContent = "Échec : " + ((res && res.error) || "inconnu");
    }
  });

  renderReportCount();

  /* ---------- Videos ---------- */

  const ICON = {
    dl: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></svg>',
    ok: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>',
    folder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></svg>',
    film: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m10 9.5 4.5 2.5-4.5 2.5z"/></svg>',
    wait: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18" cy="12" r="1"/></svg>',
  };
  const fmtSize = (b) => (b > 1e9 ? (b / 1e9).toFixed(1) + " Go" : b > 1e6 ? Math.round(b / 1e6) + " Mo" : b ? Math.round(b / 1e3) + " ko" : "");
  const fmtDur = (s) => {
    if (!s) return "";
    s = Math.round(s);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  };
  const fmtSpeed = (b) => (b ? fmtSize(b) + "/s" : "");
  const chosen = new Map(); // item id -> selected variant index
  const seen = new Set(); // ids already rendered (only new rows animate)
  let companion = null; // last ping result
  let lastItems = [];

  function kindTag(it) {
    if (it.kind === "ytdlp") return (it.extractor || "yt-dlp").replace(/:.*/, "").slice(0, 12);
    if (it.kind === "hls") return "HLS";
    return ((it.mime || "").split("/")[1] || "MP4").toUpperCase().replace("QUICKTIME", "MOV").slice(0, 6);
  }

  function infoText(it) {
    if (it.drm) return "Protégée (DRM)";
    if (it.needsCompanion) return "Compagnon requis";
    if (it.probing) return "Analyse…";
    if (it.probeError && it.status !== "downloading") return it.probeError;
    if (it.status === "downloading") {
      const pct = `${Math.round((it.progress || 0) * 100)} %`;
      return [pct, fmtSpeed(it.speed), it.eta ? `${fmtDur(it.eta)} restant` : ""].filter(Boolean).join(" · ");
    }
    if (it.status === "done") return it.file ? "Téléchargée · afficher" : "Téléchargée";
    if (it.status === "error") return it.error || "Erreur";
    // Duration and "live" are shown on the thumbnail.
    return it.size ? fmtSize(it.size) : "";
  }

  function action(it) {
    if (it.drm) return { icon: ICON.dl, disabled: true, title: "Protégée par DRM" };
    if (it.needsCompanion) return { icon: ICON.dl, ghost: true, title: "Installer le compagnon", run: () => ($("companion-banner").hidden = false) };
    if (it.status === "downloading") {
      return it.kind === "ytdlp"
        ? { icon: ICON.stop, ghost: true, title: "Annuler", run: () => send("tv-cancel", it) }
        : { icon: ICON.wait, disabled: true, title: "Téléchargement…" };
    }
    if (it.status === "done" && it.file) return { icon: ICON.folder, ghost: true, title: "Afficher le fichier", run: () => send("tv-reveal", it) };
    if (it.probing) return { icon: ICON.wait, disabled: true, title: "Analyse…" };
    return {
      icon: it.status === "done" ? ICON.ok : ICON.dl,
      title: it.status === "done" ? "Télécharger à nouveau" : "Télécharger en MP4",
      run: () => send("tv-download", it, { variant: chosen.get(it.id) || 0 }),
    };
  }

  function send(type, it, extra) {
    return chrome.runtime.sendMessage({ type, tabId: tab.id, id: it.id, ...extra }).catch(() => {});
  }

  function variantLabel(v) {
    return v.height ? `${v.height}p` : v.bandwidth ? `${Math.round(v.bandwidth / 1000)} kb/s` : "Auto";
  }

  // Rows are kept by item id and patched in place: progress ticks must not reset an open
  // quality <select> or replay the entry animation.
  const rows = new Map(); // id -> { li, parts, sig }

  function buildRow(it) {
    const li = document.createElement("li");
    li.className = "vitem new";
    const th = document.createElement("span");
    th.className = "vthumb";
    th.append(svg(ICON.film));
    const dur = document.createElement("span");
    dur.className = "vdur";
    th.append(dur);
    const meta = document.createElement("div");
    meta.className = "vmeta";
    const name = document.createElement("span");
    name.className = "vname";
    const sub = document.createElement("span");
    sub.className = "vsub";
    const tag = document.createElement("span");
    tag.className = "tag";
    const info = document.createElement("span");
    info.className = "info";
    const selBox = document.createElement("span");
    selBox.className = "vsel";
    sub.append(tag, selBox, info);
    meta.append(name, sub);
    const btn = document.createElement("button");
    btn.className = "vdl";
    btn.addEventListener("click", () => {
      const a = btn._action;
      if (a && a.run) a.run();
    });
    const bar = document.createElement("div");
    bar.className = "vbar";
    li.append(th, meta, btn, bar);
    return { li, parts: { th, dur, name, sub, tag, info, selBox, btn, bar }, thumb: null, variants: "" };
  }

  function updateRow(row, it) {
    const p = row.parts;
    row.li.classList.toggle("focus", !!it.focus);
    const thumb = it.thumb && /^https:/.test(it.thumb) ? it.thumb : "";
    if (thumb !== row.thumb) {
      row.thumb = thumb;
      p.th.style.backgroundImage = thumb ? `url("${thumb.replace(/["\\\n]/g, "")}")` : "";
      p.th.classList.toggle("has-img", !!thumb);
    }
    p.dur.textContent = it.live ? "DIRECT" : fmtDur(it.duration);
    p.dur.hidden = !it.live && !it.duration;
    const title = it.title || host || "Vidéo";
    if (p.name.textContent !== title) {
      p.name.textContent = title;
      p.name.title = title;
    }
    p.sub.classList.toggle("err", it.status === "error" || !!it.drm || !!it.probeError);
    p.tag.textContent = kindTag(it);
    const text = infoText(it);
    if (p.info.textContent !== text) {
      p.info.textContent = text;
      p.info.title = text;
    }

    // Quality select: rebuilt only when the variant list changes.
    const showSel = it.variants && it.variants.length > 1 && it.status !== "downloading" && !it.drm;
    const vsig = showSel ? it.variants.map(variantLabel).join(",") : "";
    if (vsig !== row.variants) {
      row.variants = vsig;
      p.selBox.textContent = "";
      if (showSel) {
        const sel = document.createElement("select");
        sel.title = "Qualité";
        it.variants.forEach((v, i) => {
          const o = document.createElement("option");
          o.value = i;
          o.textContent = variantLabel(v);
          sel.append(o);
        });
        sel.value = chosen.get(it.id) || 0;
        sel.addEventListener("change", () => chosen.set(it.id, +sel.value));
        p.selBox.append(sel);
      }
    }

    const a = action(it);
    const asig = a.icon + "|" + !!a.ghost + "|" + !!a.disabled;
    p.btn._action = a;
    p.btn.title = a.title;
    if (asig !== row.asig) {
      row.asig = asig;
      p.btn.className = "vdl" + (a.ghost ? " ghost" : "");
      p.btn.disabled = !!a.disabled;
      p.btn.replaceChildren(svg(a.icon));
    }
    p.bar.hidden = it.status !== "downloading";
    if (it.status === "downloading") p.bar.style.transform = `scaleX(${Math.max(0.02, it.progress || 0)})`;
  }

  function renderVideos(items) {
    lastItems = items;
    const list = $("v-list");
    const keep = new Set();
    let prev = null;
    for (const it of items) {
      keep.add(it.id);
      let row = rows.get(it.id);
      if (!row) {
        row = buildRow(it);
        rows.set(it.id, row);
        if (seen.has(it.id)) row.li.classList.remove("new");
        seen.add(it.id);
      }
      updateRow(row, it);
      // Keep DOM order equal to the item order without touching rows already in place.
      const want = prev ? prev.nextSibling : list.firstChild;
      if (want !== row.li) list.insertBefore(row.li, want);
      prev = row.li;
    }
    for (const [id, row] of rows) {
      if (!keep.has(id)) {
        row.li.remove();
        rows.delete(id);
      }
    }

    const n = items.length;
    $("v-count").hidden = n === 0;
    $("v-count").textContent = n;
    $("v-empty").hidden = n > 0;
    $("v-empty-text").textContent = tab && host
      ? "Aucune vidéo détectée. Lancez la vidéo, ou « Analyser la page » pour YouTube, Vimeo, X…"
      : "Aucune vidéo sur cette page.";
    updateBanner();
  }

  function updateBanner() {
    const missing = companion && companion.state === "missing";
    const needed = lastItems.some((i) => i.needsCompanion || i.kind === "ytdlp");
    if (missing && needed) $("companion-banner").hidden = false;
  }

  function renderCompanion(st) {
    companion = st || { state: "unknown" };
    const box = $("companion-state");
    box.textContent = "";
    if (companion.state === "ok") {
      box.append(`Compagnon prêt · yt-dlp ${companion.ytdlp || "?"}${companion.ffmpeg ? "" : " · ffmpeg absent"}`);
      const up = document.createElement("button");
      up.className = "link";
      up.textContent = "Mettre à jour";
      up.addEventListener("click", () => {
        chrome.runtime.sendMessage({ type: "tv-companion-update" }).catch(() => {});
        up.replaceWith(" · mise à jour lancée");
      });
      box.append(up);
    } else if (companion.state === "missing") {
      box.append("Compagnon yt-dlp non installé (YouTube, Vimeo, X…)");
    } else if (companion.state === "error") {
      box.append("Compagnon en erreur : " + String(companion.error || "").slice(0, 60));
    }
    updateBanner();
  }

  let companionAsked = false;
  // The ping starts the companion process: only when the Videos tab is shown.
  tabHooks.videos = () => {
    if (companionAsked) return;
    companionAsked = true;
    chrome.runtime.sendMessage({ type: "tv-companion" }).then(renderCompanion, () => renderCompanion(null));
  };

  async function loadVideos() {
    if (!tab) return renderVideos([]);
    try {
      const res = await chrome.runtime.sendMessage({ type: "tv-list", tabId: tab.id });
      renderVideos((res && res.items) || []);
    } catch (e) {
      renderVideos([]);
    }
  }

  // Coalesce progress bursts into one render per frame.
  let pendingItems = null;
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== "tv-popup-update" || !tab || msg.tabId !== tab.id) return;
    if (!pendingItems) requestAnimationFrame(() => {
      renderVideos(pendingItems);
      pendingItems = null;
    });
    pendingItems = msg.items || [];
  });

  if (!host) {
    $("v-analyze").disabled = true;
    $("v-target").disabled = true;
  }

  $("v-analyze").addEventListener("click", () => {
    if (!tab || !host) return;
    chrome.runtime.sendMessage({ type: "tv-analyze", tabId: tab.id }).catch(() => {});
    toast("Analyse avec yt-dlp…");
  });

  $("v-target").addEventListener("click", async () => {
    if (!tab || !host) return;
    await chrome.runtime.sendMessage({ type: "tv-target", tabId: tab.id }).catch(() => {});
    window.close();
  });

  /* One-click companion installer: a .cmd that embeds install.ps1 and the Python host. */
  const isWindows = /Win/i.test(navigator.platform || navigator.userAgent);

  async function buildInstaller() {
    const [ps1, py] = await Promise.all(
      ["companion/install.ps1", "companion/twilight_companion.py"].map((f) => fetch(chrome.runtime.getURL(f)).then((r) => r.text()))
    );
    const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(py)));
    const head = [
      "@echo off",
      "title Twilight - installation du compagnon yt-dlp",
      'set "TWILIGHT_SETUP=%~f0"',
      "powershell -NoProfile -ExecutionPolicy Bypass -Command \"$t=[IO.File]::ReadAllText($env:TWILIGHT_SETUP); $i=$t.IndexOf(':PS' + 'START'); try { iex $t.Substring($i + 9) } catch { Write-Host $_ -ForegroundColor Red }\"",
      "echo.",
      "pause",
      "exit /b",
      ":PSSTART",
      `$EmbeddedPy = '${b64}'`,
    ].join("\r\n");
    return head + "\r\n" + ps1.replace(/\r?\n/g, "\r\n");
  }

  if (!isWindows) {
    $("cb-text").textContent = "YouTube, Vimeo, X… passent par yt-dlp. Installeur automatique disponible sous Windows ; ailleurs : companion/install.ps1 (pwsh).";
    $("cb-install").hidden = true;
  }

  $("cb-install").addEventListener("click", async () => {
    const btn = $("cb-install");
    btn.disabled = true;
    try {
      const text = await buildInstaller();
      const url = URL.createObjectURL(new Blob([text], { type: "application/octet-stream" }));
      const id = await chrome.downloads.download({ url, filename: "Twilight-compagnon.cmd", saveAs: false, conflictAction: "overwrite" });
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      $("cb-text").textContent = "Téléchargé : ouvrez Twilight-compagnon.cmd (si le navigateur le signale, choisissez « Conserver »). Il installe Python, yt-dlp et ffmpeg si besoin.";
      try {
        chrome.downloads.show(id);
      } catch (e) {}
    } catch (e) {
      $("cb-text").textContent = "Échec : " + (e.message || e);
    }
    btn.disabled = false;
  });

  $("cb-check").addEventListener("click", async () => {
    const st = await chrome.runtime.sendMessage({ type: "tv-companion" }).catch(() => null);
    renderCompanion(st);
    if (st && st.state === "ok") {
      $("companion-banner").hidden = true;
      toast("Compagnon détecté");
    } else toast("Compagnon pas encore détecté");
  });

  const { videoAlert = true } = await chrome.storage.sync.get("videoAlert");
  $("v-alert").checked = videoAlert;
  $("v-alert").addEventListener("change", (e) => chrome.storage.sync.set({ videoAlert: e.target.checked }));

  /* ----- Playback: speed per site (local videoRates), PiP, autoplay / sponsors (sync videoPlay) ----- */

  let pipKey = "";

  async function renderPlay() {
    const { videoRates = {} } = await chrome.storage.local.get("videoRates");
    const { videoPlay = {} } = await chrome.storage.sync.get("videoPlay");
    const r = host ? +videoRates[host] || 1 : 1;
    const off = !host || pausedHere;
    for (const b of $("v-rate").children) {
      b.classList.toggle("on", +b.dataset.rate === r);
      b.disabled = off;
    }
    $("v-pip").disabled = off;
    $("v-pip").hidden = !!T.isFirefox; // no PiP API: Firefox has its own PiP toggle on videos
    $("v-autoplay").checked = !!videoPlay.blockAutoplay;
    $("v-sponsor").checked = !!videoPlay.sponsor;
  }

  $("v-rate").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-rate]");
    if (!b || !host) return;
    const { videoRates = {} } = await chrome.storage.local.get("videoRates");
    const r = +b.dataset.rate;
    delete videoRates[host]; // re-added last: the oldest sites go first past 200
    if (r !== 1) videoRates[host] = r;
    const keys = Object.keys(videoRates);
    for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete videoRates[k];
    await chrome.storage.local.set({ videoRates });
    renderPlay();
  });

  $("v-pip").addEventListener("click", async () => {
    let out = [];
    try {
      // Injected from the popup click itself: the request keeps the user's gesture.
      const res = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["src/video/pip.js"] });
      out = res.map((x) => x && x.result);
    } catch (e) {
      return toast("Impossible sur cette page", "#7D7D7D");
    }
    if (out.includes("ok")) window.close();
    else if (out.includes("exit")) toast("Image dans l'image fermée");
    else if (out.includes("denied")) toast(`Refusé ici : essayez ${pipKey || "le raccourci clavier"}`, "#7D7D7D");
    else toast("Aucune vidéo sur cette page", "#7D7D7D");
  });

  async function setPlay(patch) {
    const { videoPlay = {} } = await chrome.storage.sync.get("videoPlay");
    await chrome.storage.sync.set({ videoPlay: { ...videoPlay, ...patch } }).catch(() => toast("Enregistrement impossible", "#e5484d"));
    renderPlay();
  }
  $("v-autoplay").addEventListener("change", (e) => setPlay({ blockAutoplay: e.target.checked }));
  $("v-sponsor").addEventListener("change", (e) => setPlay({ sponsor: e.target.checked }));

  /* ---------- Color picker ---------- */

  // System eyedropper, opened straight from the popup: the click (or Enter) on the
  // button is the user activation the API requires, so there is no extra step.
  const pickBtn = $("pick-screen");
  pickBtn.addEventListener("pointermove", (e) => {
    const r = pickBtn.getBoundingClientRect();
    pickBtn.style.setProperty("--mx", `${e.clientX - r.left}px`);
    pickBtn.style.setProperty("--my", `${e.clientY - r.top}px`);
  });

  if (!("EyeDropper" in window)) {
    pickBtn.disabled = true;
    $("pick-sub").textContent = "Non disponible dans ce navigateur (Chrome / Edge)";
  }

  pickBtn.addEventListener("click", async () => {
    let hex;
    try {
      hex = (await new EyeDropper().open()).sRGBHex;
    } catch (e) {
      return; // cancelled with Esc
    }
    if (!/^#[0-9a-f]{6}$/i.test(hex)) {
      const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(hex || "");
      if (!m) return;
      hex = "#" + [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, "0")).join("");
    }
    hex = hex.toUpperCase();
    if (selHex !== hex) refHex = selHex;
    selHex = hex;
    await T.pushHistory(hex);
    await copyHex(hex);
  });

  /* Dominant colours of the visible tab (as displayed, Twilight theme included) -> history. */
  const pageBtn = $("pick-page");
  pageBtn.disabled = !host;
  pageBtn.addEventListener("click", async () => {
    pageBtn.disabled = true;
    pageBtn.classList.add("busy");
    try {
      const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
      const bmp = await createImageBitmap(await (await fetch(shot)).blob());
      const w = Math.min(240, bmp.width);
      const h = Math.max(1, Math.round((bmp.height * w) / bmp.width));
      const ctx = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0, w, h);
      const colors = F.palette(ctx.getImageData(0, 0, w, h).data, 6);
      if (!colors.length) throw new Error("no colour");
      const history = await T.getHistory();
      selHex = colors[0];
      refHex = colors[1] || null;
      await chrome.storage.local.set({ history: [...colors, ...history.filter((x) => !colors.includes(x))].slice(0, 16), last: colors[0] });
      toast(`${colors.length} couleurs de la page ajoutées`, colors[0]);
    } catch (e) {
      toast("Capture impossible sur cette page", "#7D7D7D");
    }
    pageBtn.classList.remove("busy");
    pageBtn.disabled = !host;
  });

  let openedByShortcut = false;
  // Opened by the keyboard shortcut: focus the button, Enter launches the eyedropper.
  try {
    const { pickShortcut } = await chrome.storage.session.get("pickShortcut");
    if (pickShortcut && Date.now() - pickShortcut < 5000 && !pickBtn.disabled) {
      chrome.storage.session.remove("pickShortcut");
      openedByShortcut = true;
      showTab("picker", false);
      pickBtn.focus();
      $("pick-sub").textContent = "Appuyez sur Entrée pour lancer la pipette";
      $("pick-sub").classList.add("hint");
    }
  } catch (e) {}

  async function copyText(text, color) {
    const ok = await T.copy(text);
    toast(ok ? `${text} copié` : "Copie impossible", color);
  }

  async function copyHex(hex, el) {
    const ok = await T.copy(hex);
    toast(ok ? `${hex} copié` : "Copie impossible", hex);
    if (el) {
      el.classList.remove("copied");
      void el.offsetWidth;
      el.classList.add("copied");
      setTimeout(() => el.classList.remove("copied"), 1100);
    }
  }

  let shownHistory = null;
  async function renderHistory() {
    const history = await T.getHistory();
    const before = new Set(shownHistory || history);
    shownHistory = history;
    const box = $("swatches");
    box.textContent = "";
    history.forEach((hex, n) => {
      const b = document.createElement("button");
      b.className = "swatch" + (before.has(hex) && !first ? "" : " new");
      b.style.background = hex;
      b.style.setProperty("--n", n);
      b.dataset.hex = hex;
      b.title = "";
      b.addEventListener("click", () => {
        if (selHex !== hex) refHex = selHex;
        selHex = hex;
        renderDetail(shownHistory);
        copyHex(hex, b);
      });
      box.append(b);
    });
    $("history-empty").hidden = history.length > 0;
    $("clear").hidden = history.length === 0;
    first = false;
    renderDetail(history);
  }

  /* Selected colour (last clicked / picked) in every format + WCAG contrast with the previous one. */
  const F = globalThis.TwilightColorFmt;
  let selHex = null;
  let refHex = null;

  function renderDetail(history) {
    history = history || [];
    if (selHex && !history.includes(selHex)) selHex = null;
    if (!selHex) selHex = history[0] || null;
    if (refHex && (!history.includes(refHex) || refHex === selHex)) refHex = null;
    if (!refHex) refHex = history.find((h) => h !== selHex) || null;
    for (const s of $("swatches").children) {
      s.classList.toggle("sel", s.dataset.hex === selHex);
      s.classList.toggle("ref", s.dataset.hex === refHex);
    }
    $("c-detail").hidden = !selHex || !F;
    if (!selHex || !F) return;
    const f = F.formats(selHex);
    const box = $("c-formats");
    box.textContent = "";
    for (const [k, label] of [["hex", "HEX"], ["rgb", "RGB"], ["hsl", "HSL"], ["oklch", "OKLCH"]]) {
      const b = document.createElement("button");
      b.className = "fmt";
      b.title = `Copier ${f[k]}`;
      const l = document.createElement("b");
      l.textContent = label;
      const v = document.createElement("span");
      v.textContent = f[k];
      b.append(l, v);
      b.addEventListener("click", () => copyText(f[k], selHex));
      box.append(b);
    }
    $("c-a").style.background = selHex;
    $("c-b").hidden = !refHex;
    $("c-b").style.background = refHex || "";
    const r = refHex ? F.contrast(selHex, refHex) : null;
    $("c-ratio").textContent = r ? `${r.toFixed(2).replace(".", ",")}:1` : "Contraste : 2 couleurs requises";
    const badges = $("c-badges");
    badges.textContent = "";
    if (r) {
      const lv = F.levels(r);
      for (const [txt, ok, tip] of [
        ["AA", lv.aa, "Texte normal : 4,5:1 minimum"],
        ["AAA", lv.aaa, "Texte normal : 7:1 minimum"],
        ["Grand", lv.large, "Grand texte (AA) : 3:1 minimum"],
      ]) {
        const s = document.createElement("span");
        s.className = "wb" + (ok ? " ok" : "");
        s.textContent = txt;
        s.title = `${tip} : ${ok ? "réussi" : "échoué"}`;
        badges.append(s);
      }
    }
  }
  let first = true;

  $("clear").addEventListener("click", () => chrome.storage.local.set({ history: [] }));

  /* ---------- Tools: ads, trackers, cookies, links (state from each module's bg.js) ---------- */

  const tabId = tab ? tab.id : null;

  async function ask(msg) {
    try {
      return await chrome.runtime.sendMessage({ tabId, ...msg });
    } catch (e) {
      return undefined;
    }
  }

  // Old service worker (extension updated on disk, not reloaded): messages resolve undefined.
  function stale(name, on) {
    const panel = $(`panel-${name}`);
    panel.classList.toggle("stale", on);
    if (!on) panel.querySelector(".stale-msg")?.remove();
    if (on && !panel.querySelector(".stale-msg")) {
      const p = document.createElement("div");
      p.className = "stale-msg";
      p.textContent = "Rechargez l'extension (↻ dans la page des extensions).";
      panel.append(p);
    }
    return on;
  }
  const bad = (st) => !st || typeof st !== "object" || !("enabled" in st);
  // Several loads of the same panel can overlap (tab switch + toggle): keep only the newest answer.
  const seqs = {};
  async function askLatest(name, msg) {
    const n = (seqs[name] = (seqs[name] || 0) + 1);
    const st = await ask(msg);
    return n === seqs[name] ? { st } : null;
  }

  function setOn(name, p, on) {
    $(`${p}-global`).checked = on;
    $(`${p}-hero`).classList.toggle("on", on);
    $(`panel-${name}`).classList.toggle("off", !on);
  }

  function siteRow(p, h, siteOn, excludedBy, paused) {
    const sw = $(`${p}-site`);
    const note = $(`${p}-note`);
    const row = $(`${p}-site-row`);
    if (h) {
      $(`${p}-host`).textContent = h;
      sw.checked = !!siteOn;
      sw.disabled = !!paused;
      note.classList.toggle("off", !siteOn || !!paused);
      note.textContent = paused
        ? PAUSED_NOTE
        : siteOn
        ? "Actif sur ce site"
        : excludedBy && excludedBy !== h
        ? `Désactivé via ${excludedBy}`
        : "Désactivé sur ce site";
      row.classList.remove("unsupported");
    } else {
      $(`${p}-host`).textContent = "Page non supportée";
      sw.checked = false;
      sw.disabled = true;
      note.classList.remove("off");
      note.textContent = "Pages internes du navigateur";
      row.classList.add("unsupported");
    }
  }

  function exList(p, entries, onRemove) {
    const ul = $(`${p}-ul`);
    ul.textContent = "";
    for (const entry of entries) {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = entry;
      const btn = document.createElement("button");
      btn.className = "remove";
      btn.title = `Réactiver sur ${entry}`;
      btn.append(svg(X_ICON));
      btn.addEventListener("click", () => {
        li.classList.add("leaving");
        setTimeout(() => onRemove(entry), 200);
      });
      li.append(name, btn);
      ul.append(li);
    }
    $(`${p}-count`).textContent = entries.length;
    $(`${p}-empty`).hidden = entries.length > 0;
  }

  // Generic fold heads (the theme panel wires its own).
  for (const f of document.querySelectorAll(".panel.tool .fold")) {
    f.querySelector(".fold-head").addEventListener("click", () => toggleFold(f.id));
  }

  /* ----- Pubs ----- */

  let abHost = null;
  async function loadAds() {
    const r = await askLatest("ads", { type: "ab-state" });
    if (!r) return;
    const st = r.st;
    if (stale("ads", bad(st))) return;
    abHost = st.host;
    setOn("ads", "ab", st.enabled);
    $("ab-count").textContent = st.blocked || 0;
    $("ab-tcount").textContent = st.blocked > 99 ? "99+" : st.blocked;
    $("ab-tcount").hidden = !(st.enabled && st.blocked > 0);
    siteRow("ab", st.host, st.siteEnabled, null, st.paused);
    $("ab-pick").disabled = !st.host || !st.siteEnabled || !!st.paused;
    $("ab-unpick").hidden = !st.customCount;
    $("ab-custom").textContent = st.customCount || 0;

    const ul = $("ab-recent");
    ul.textContent = "";
    for (const r of (st.recent || []).slice(0, 50)) { // all kept by the worker (MAX_RECENT); the list scrolls
      const li = document.createElement("li");
      const h = document.createElement("span");
      h.textContent = r.host;
      const c = document.createElement("b");
      c.textContent = r.count;
      li.append(h, c);
      ul.append(li);
    }
    $("ab-recent-empty").hidden = ul.children.length > 0;

    const lists = $("ab-lists-ul");
    lists.textContent = "";
    for (const l of st.lists || []) {
      const li = document.createElement("li");
      const lab = document.createElement("label");
      lab.className = "opt";
      lab.title = `${l.desc || ""}${l.rules ? ` · ${l.rules.toLocaleString("fr-FR")} règles` : ""}`;
      const name = document.createElement("span");
      name.textContent = l.name;
      const sw = document.createElement("span");
      sw.className = "switch small";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = !!l.enabled;
      input.addEventListener("change", () => ask({ type: "ab-set", list: l.id, value: input.checked }).then(loadAds));
      const track = document.createElement("span");
      track.className = "track";
      const knob = document.createElement("span");
      knob.className = "knob";
      track.append(knob);
      sw.append(input, track);
      lab.append(name, sw);
      li.append(lab);
      lists.append(li);
    }
    const n = (st.lists || []).filter((l) => l.enabled).length;
    $("ab-lists-count").textContent = `${n}/${(st.lists || []).length}`;
    $("ab-cosmetic").checked = !!st.cosmetic;
  }

  $("ab-global").addEventListener("change", (e) => ask({ type: "ab-set", enabled: e.target.checked }).then(loadAds));
  $("ab-site").addEventListener("change", (e) => ask({ type: "ab-site", host: abHost, enabled: e.target.checked }).then(loadAds));
  $("ab-cosmetic").addEventListener("change", (e) => ask({ type: "ab-set", cosmetic: e.target.checked }).then(loadAds));
  $("ab-pick").addEventListener("click", async () => {
    const r = await ask({ type: "ab-pick" });
    if (r && r.ok) window.close();
    else toast("Impossible sur cette page", "#7D7D7D");
  });
  $("ab-unpick").addEventListener("click", () => ask({ type: "ab-unpick", host: abHost }).then(loadAds));

  /* ----- Traceurs ----- */

  const TI = globalThis.TwilightTrackerIcons || {};
  const REASONS = { cookie: "cookie", beacon: "balise", pixel: "pixel" };
  const STATES = [
    ["block", "Bloquer"],
    ["cookieblock", "Bloquer les cookies"],
    ["allow", "Autoriser"],
  ];

  async function loadTrackers() {
    const r = await askLatest("trackers", { type: "tr-state" });
    if (!r) return;
    const st = r.st;
    if (stale("trackers", bad(st))) return;
    setOn("trackers", "tr", st.enabled);
    const c = st.counts || {};
    $("tr-c-block").textContent = c.blocked || 0;
    $("tr-c-cookie").textContent = c.cookieblocked || 0;
    $("tr-c-allow").textContent = c.allowed || 0;
    siteRow("tr", st.host, st.siteEnabled, null, st.paused);
    $("tr-learned").textContent = `Appris : ${st.learned || 0}`;
    $("tr-referrer").checked = st.referrer !== false;
    const ws = st.webrtcStatus || "unsupported";
    $("tr-webrtc-row").hidden = ws === "unsupported";
    $("tr-webrtc").checked = ws === "on";
    $("tr-webrtc").disabled = ws === "other";
    $("tr-webrtc-label").textContent = ws === "other"
      ? "WebRTC géré par une autre extension"
      : "Masquer l'IP locale (WebRTC)";

    const ul = $("tr-list");
    ul.textContent = "";
    for (const d of st.domains || []) {
      const li = document.createElement("li");
      li.className = `tr-row s-${d.state}`;
      const name = document.createElement("div");
      name.className = "tr-name";
      const dn = document.createElement("span");
      dn.className = "tr-domain";
      dn.textContent = d.domain;
      dn.title = `${d.domain} · ${d.count || 0} requête(s)${d.sites ? ` · pisteur vu sur ${d.sites} site(s)` : ""}`;
      name.append(dn);
      for (const r of d.reasons || []) {
        const b = document.createElement("span");
        b.className = "rbadge";
        b.textContent = REASONS[r] || r;
        name.append(b);
      }
      if (d.user) {
        const b = document.createElement("span");
        b.className = "rbadge user";
        b.textContent = "manuel";
        b.title = "Choix manuel : recliquez l'état actif pour revenir au réglage appris";
        name.append(b);
      }
      const seg = document.createElement("div");
      seg.className = "seg";
      for (const [action, label] of STATES) {
        const btn = document.createElement("button");
        btn.className = `seg-${action}` + (d.state === action ? " on" : "");
        btn.title = label;
        if (TI[action]) btn.append(svg(TI[action]));
        btn.addEventListener("click", () => {
          const a = d.state === action && d.user ? "reset" : action;
          ask({ type: "tr-domain", domain: d.domain, action: a }).then(loadTrackers);
        });
        seg.append(btn);
      }
      li.append(name, seg);
      ul.append(li);
    }
    $("tr-empty").hidden = ul.children.length > 0;
    ul.hidden = ul.children.length === 0;
  }

  $("tr-global").addEventListener("change", (e) => ask({ type: "tr-set", enabled: e.target.checked }).then(loadTrackers));
  $("tr-referrer").addEventListener("change", (e) => ask({ type: "tr-set", referrer: e.target.checked }).then(loadTrackers));
  $("tr-webrtc").addEventListener("change", (e) => ask({ type: "tr-set", webrtc: e.target.checked }).then(loadTrackers));
  $("tr-site").addEventListener("change", (e) =>
    ask({ type: "tr-site", host: $("tr-host").textContent, enabled: e.target.checked }).then(loadTrackers)
  );
  let resetArmed = 0;
  $("tr-reset").addEventListener("click", async () => {
    const btn = $("tr-reset");
    if (!resetArmed) {
      btn.textContent = "Confirmer la réinitialisation ?";
      btn.classList.add("armed");
      resetArmed = setTimeout(() => {
        resetArmed = 0;
        btn.textContent = "Réinitialiser";
        btn.classList.remove("armed");
      }, 3000);
      return;
    }
    clearTimeout(resetArmed);
    resetArmed = 0;
    btn.textContent = "Réinitialiser";
    btn.classList.remove("armed");
    await ask({ type: "tr-reset" });
    toast("Apprentissage réinitialisé");
    loadTrackers();
  });

  /* ----- Cookies ----- */

  const CI = globalThis.TwilightCookieIcons || {};
  const CK_METHOD = {
    click: "refusé",
    settings: "refusé via les paramètres",
    hidden: "masqué (aucun bouton de refus)",
  };
  let ckHost = null;

  async function loadCookies() {
    const r = await askLatest("cookies", { type: "ck-state" });
    if (!r) return;
    const st = r.st;
    if (stale("cookies", bad(st))) return;
    ckHost = st.host;
    setOn("cookies", "ck", st.enabled);
    const icon = $("ck-icon");
    icon.textContent = "";
    const ic = st.enabled && st.siteEnabled ? CI.on : CI.off;
    if (ic) icon.append(svg(ic));
    $("ck-sub").textContent =
      `${st.total || 0} bandeau${st.total > 1 ? "x" : ""} refusé${st.total > 1 ? "s" : ""}` +
      (st.hostCount > 0 ? ` · dont ${st.hostCount} sur ce site` : "");
    siteRow("ck", st.host, st.siteEnabled, st.excludedBy, st.paused);
    const h = st.handledOnTab;
    $("ck-handled").textContent = h
      ? `Bandeau ${h.cmp ? h.cmp + " " : ""}${CK_METHOD[h.method] || "refusé"}`
      : "Aucun bandeau détecté sur cette page";
    $("ck-retry").disabled = !st.supported || !st.enabled || !st.siteEnabled || !!st.paused;
    exList("ck-ex", st.excluded || [], (entry) => ask({ type: "ck-remove", entry }).then(loadCookies));
  }

  $("ck-global").addEventListener("change", (e) => ask({ type: "ck-set", enabled: e.target.checked }).then(loadCookies));
  $("ck-site").addEventListener("change", (e) => ask({ type: "ck-site", host: ckHost, enabled: e.target.checked }).then(loadCookies));
  $("ck-retry").addEventListener("click", async () => {
    const r = await ask({ type: "ck-retry" });
    toast(r && r.ok ? "Nouvelle tentative…" : "Rechargez la page", r && r.ok ? undefined : "#7D7D7D");
    setTimeout(loadCookies, 1500);
  });

  /* ----- Liens ----- */

  let lcHost = null;
  async function loadLinks() {
    const r = await askLatest("links", { type: "lc-state" });
    if (!r) return;
    const st = r.st;
    if (stale("links", bad(st))) return;
    lcHost = st.host;
    setOn("links", "lc", st.enabled);
    $("lc-total").textContent = st.total || 0;
    siteRow("lc", st.host, st.siteEnabled, st.excludedBy, st.paused);
    $("lc-copy").checked = !!st.copy;
    $("lc-unshorten").checked = st.unshorten !== false;
    $("lc-amp").checked = st.amp !== false;
    const box = $("lc-params");
    box.textContent = "";
    const last = st.lastCleaned;
    if (last && last.removed && last.removed.length) {
      for (const p of last.removed) {
        const c = document.createElement("span");
        c.className = "pchip";
        c.textContent = p;
        box.append(c);
      }
      $("lc-last").textContent = last.url || "";
      $("lc-last").title = last.orig ? `Avant : ${last.orig}` : "";
    } else {
      $("lc-last").textContent = "Aucun lien nettoyé sur cet onglet.";
      $("lc-last").title = "";
    }
    $("lc-once").hidden = !(last && last.current && last.orig);
    exList("lc-ex", st.excluded || [], (entry) => ask({ type: "lc-unexclude", entry }).then(loadLinks));
  }

  $("lc-global").addEventListener("change", (e) => ask({ type: "lc-set", enabled: e.target.checked }).then(loadLinks));
  $("lc-copy").addEventListener("change", (e) => ask({ type: "lc-set", copy: e.target.checked }).then(loadLinks));
  $("lc-unshorten").addEventListener("change", (e) => ask({ type: "lc-set", unshorten: e.target.checked }).then(loadLinks));
  $("lc-amp").addEventListener("change", (e) => ask({ type: "lc-set", amp: e.target.checked }).then(loadLinks));
  $("lc-site").addEventListener("change", (e) => ask({ type: "lc-site", host: lcHost, enabled: e.target.checked }).then(loadLinks));
  $("lc-once").addEventListener("click", async () => {
    const r = await ask({ type: "lc-once" });
    if (r && r.ok) window.close();
    else toast("Impossible sur cette page", "#7D7D7D");
  });

  tabHooks.ads = loadAds;
  tabHooks.trackers = loadTrackers;
  tabHooks.cookies = loadCookies;
  tabHooks.links = loadLinks;
  function loadTools() {
    loadAds();
    loadTrackers();
    loadCookies();
    loadLinks();
  }

  /* ---------- Shortcuts ---------- */

  try {
    for (const c of await chrome.commands.getAll()) {
      const key = c.shortcut || "";
      if (c.name === "pick-screen") $("k-screen").textContent = key;
      if (c.name === "pip" && key) {
        pipKey = key;
        $("v-pip").title = `Image dans l'image (${key})`;
      }
      if (c.name === "toggle-site" && key) $("site").closest("label").title = `Actif sur ce site (${key})`;
    }
  } catch (e) {}

  $("shortcuts").addEventListener("click", () => {
    if (T.isFirefox) {
      $("shortcuts-label").textContent = "about:addons → ⚙ → Gérer les raccourcis";
      $("shortcuts").hidden = true;
      return;
    }
    chrome.tabs.create({ url: T.isEdge ? "edge://extensions/shortcuts" : "chrome://extensions/shortcuts" });
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync") {
      if (changes.paused) renderPause();
      S.getSettings().then(renderDark);
    }
    if (area === "local" && changes.history) renderHistory();
  });

  if (current === "videos") tabHooks.videos(); // hook registered after the first showTab
  loadTools();
  setFavicon();
  loadVideos();
  await S.pausedReady;
  renderPause();
  renderPlay();
  renderDark(await S.getSettings());
  await renderHistory();
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("loading")));
})();
