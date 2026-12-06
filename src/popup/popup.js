/* Twilight — popup: three tabs (dark theme, videos, picker), fixed height, no scrolling. */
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
  function toast(text, color) {
    $("toast-text").textContent = text;
    $("toast-dot").style.background = color || "var(--accent)";
    $("toast").classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("toast").classList.remove("show"), 1600);
  }

  /* ---------- Tabs ---------- */

  const TABS = ["dark", "videos", "picker"];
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

  for (const t of TABS) $(`tab-${t}`).addEventListener("click", () => showTab(t));
  document.querySelector(".tabs").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const i = (TABS.indexOf(current) + (e.key === "ArrowRight" ? 1 : 2)) % 3;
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
    for (const f of ["excluded", "report"]) setFold(f, f === id && open);
    return open;
  }

  /* ---------- Dark theme ---------- */

  let lastCount = null;

  function renderDark(settings) {
    $("global").checked = settings.enabled;
    document.body.classList.toggle("dark-on", settings.enabled);
    $("status-text").textContent = settings.enabled ? "Actif" : "En pause";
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
        setTimeout(() => S.removeExcluded(entry), 200);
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
    img.hidden = !url;
    globe.toggleAttribute("hidden", !!url);
    if (url) {
      img.src = url;
      img.onerror = () => {
        img.hidden = true;
        globe.removeAttribute("hidden");
      };
      siteGlow(url);
    }
  }

  /**
   * Soft glow behind the site row in the favicon's main color (like the accent glow of the
   * theme card). The icon is fetched (host permission: no canvas tainting) and averaged over
   * its saturated pixels; grey / white / black icons give no glow.
   */
  async function siteGlow(url) {
    try {
      const blob = await (await fetch(url)).blob();
      const bmp = await createImageBitmap(blob, { resizeWidth: 24, resizeHeight: 24, resizeQuality: "medium" });
      const canvas = new OffscreenCanvas(24, 24);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0, 24, 24);
      const px = ctx.getImageData(0, 0, 24, 24).data;
      let r = 0, g = 0, b = 0, w = 0;
      for (let i = 0; i < px.length; i += 4) {
        const a = px[i + 3] / 255;
        if (a < 0.5) continue;
        const R = px[i], G = px[i + 1], B = px[i + 2];
        const max = Math.max(R, G, B), min = Math.min(R, G, B);
        const sat = max ? (max - min) / max : 0;
        if (sat < 0.25 || max < 50) continue; // greys, white, black
        const weight = sat * sat * a;
        r += R * weight;
        g += G * weight;
        b += B * weight;
        w += weight;
      }
      if (w < 2) return; // not enough color: keep the neutral row
      const c = [r / w, g / w, b / w].map(Math.round).join(", ");
      const row = $("site-row");
      row.style.setProperty("--site-rgb", c);
      row.classList.add("glow");
    } catch (e) {
      /* no icon or unreadable: no glow */
    }
  }

  $("global").addEventListener("change", (e) => S.setEnabled(e.target.checked));
  $("site").addEventListener("change", (e) => S.setSiteActive(host, e.target.checked));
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
    await T.pushHistory(hex);
    await copyHex(hex);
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
      b.addEventListener("click", () => copyHex(hex, b));
      box.append(b);
    });
    $("history-empty").hidden = history.length > 0;
    $("clear").hidden = history.length === 0;
    first = false;
  }
  let first = true;

  $("clear").addEventListener("click", () => chrome.storage.local.set({ history: [] }));

  /* ---------- Shortcuts ---------- */

  try {
    for (const c of await chrome.commands.getAll()) {
      const key = c.shortcut || "";
      if (c.name === "pick-screen") $("k-screen").textContent = key;
      if (c.name === "toggle-site") $("k-dark").textContent = key ? `${key} · thème sur ce site` : "";
    }
  } catch (e) {}

  $("shortcuts").addEventListener("click", () => {
    if (T.isFirefox) {
      $("ff-hint").hidden = false;
      return;
    }
    chrome.tabs.create({ url: T.isEdge ? "edge://extensions/shortcuts" : "chrome://extensions/shortcuts" });
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync") S.getSettings().then(renderDark);
    if (area === "local" && changes.history) renderHistory();
  });

  if (current === "videos") tabHooks.videos(); // hook registered after the first showTab
  setFavicon();
  loadVideos();
  renderDark(await S.getSettings());
  await renderHistory();
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("loading")));
})();
