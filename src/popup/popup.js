/* Twilight — popup: dark theme section + color picker section. */
(async function () {
  "use strict";
  const S = globalThis.TwilightSettings;
  const T = globalThis.TPCommon;
  const $ = (id) => document.getElementById(id);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const host = tab ? S.normalizeHost(tab.url || "") : null;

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
      btn.innerHTML = X_ICON;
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
    }
  }

  $("global").addEventListener("change", (e) => S.setEnabled(e.target.checked));
  $("site").addEventListener("change", (e) => S.setSiteActive(host, e.target.checked));
  $("excluded-toggle").addEventListener("click", () => {
    const open = $("excluded").classList.toggle("open");
    $("excluded-toggle").setAttribute("aria-expanded", open);
  });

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
    const open = $("report").classList.toggle("open");
    if (open) setTimeout(() => $("r-note").focus(), 200);
  });
  $("r-folder").addEventListener("click", () => chrome.downloads.showDefaultFolder());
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
      $("r-status").textContent = "Le service de l'extension n'a pas répondu : rechargez Twilight (page Extensions, bouton ↻).";
      return;
    }
    if (res.ok) {
      $("r-note").value = "";
      $("r-status").textContent = `Enregistré dans Téléchargements/${res.folder}`;
      toast("Rapport enregistré");
      renderReportCount();
    } else {
      $("r-status").textContent = "Échec : " + ((res && res.error) || "inconnu");
    }
  });

  renderReportCount();

  /* ---------- Videos ---------- */

  const ICON_DL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></svg>';
  const ICON_OK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  const fmtSize = (b) => (b > 1e9 ? (b / 1e9).toFixed(1) + " Go" : b > 1e6 ? Math.round(b / 1e6) + " Mo" : b ? Math.round(b / 1e3) + " ko" : "");
  const fmtDur = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");
  const chosen = new Map(); // item id -> selected variant index

  function renderVideos(items) {
    const list = $("v-list");
    list.textContent = "";
    $("v-count").textContent = items.length;
    $("v-empty").hidden = items.length > 0;
    for (const it of items) {
      const li = document.createElement("li");
      li.className = "vitem" + (it.focus ? " focus" : "");
      const meta = document.createElement("div");
      meta.className = "vmeta";
      const name = document.createElement("span");
      name.className = "vname";
      name.textContent = it.title || host || "Vidéo";
      const sub = document.createElement("span");
      sub.className = "vsub" + (it.status === "error" || it.drm ? " err" : "");
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = it.kind === "hls" ? "HLS" : (it.mime.split("/")[1] || "MP4").toUpperCase().replace("QUICKTIME", "MOV");
      sub.append(tag);
      const info = document.createElement("span");
      if (it.drm) info.textContent = "Protégée (DRM)";
      else if (it.status === "downloading") info.textContent = `Téléchargement… ${Math.round(it.progress * 100)} %`;
      else if (it.status === "done") info.textContent = "Téléchargée";
      else if (it.status === "error") info.textContent = it.error || "Erreur";
      else info.textContent = [it.size && fmtSize(it.size), it.duration && fmtDur(it.duration)].filter(Boolean).join(" · ");
      sub.append(info);

      if (it.kind === "hls" && it.variants && it.variants.length > 1 && it.status !== "downloading") {
        const sel = document.createElement("select");
        it.variants.forEach((v, i) => {
          const o = document.createElement("option");
          o.value = i;
          o.textContent = v.height ? `${v.height}p` : `${Math.round(v.bandwidth / 1000)} kb/s`;
          sel.append(o);
        });
        sel.value = chosen.get(it.id) || 0;
        sel.addEventListener("change", () => chosen.set(it.id, +sel.value));
        sub.append(sel);
      }
      meta.append(name, sub);

      const btn = document.createElement("button");
      btn.className = "vdl";
      btn.title = "Télécharger en MP4";
      btn.innerHTML = it.status === "done" ? ICON_OK : ICON_DL;
      btn.disabled = it.status === "downloading" || !!it.drm;
      btn.addEventListener("click", () =>
        chrome.runtime.sendMessage({ type: "tv-download", tabId: tab.id, id: it.id, variant: chosen.get(it.id) || 0 })
      );
      li.append(meta, btn);
      if (it.status === "downloading") {
        const bar = document.createElement("div");
        bar.className = "vbar";
        bar.style.width = `${Math.round(it.progress * 100)}%`;
        li.append(bar);
      }
      list.append(li);
    }
    if (host && /(^|\.)youtube\.com$/.test(host) && !items.length) {
      $("v-empty").textContent = "YouTube n'est pas pris en charge (flux signés et fragmentés).";
    }
  }

  async function loadVideos() {
    if (!tab) return renderVideos([]);
    try {
      const res = await chrome.runtime.sendMessage({ type: "tv-list", tabId: tab.id });
      renderVideos((res && res.items) || []);
    } catch (e) {
      renderVideos([]);
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "tv-popup-update" && tab && msg.tabId === tab.id) renderVideos(msg.items || []);
  });

  $("v-target").addEventListener("click", async () => {
    if (!tab) return;
    await chrome.runtime.sendMessage({ type: "tv-target", tabId: tab.id });
    window.close();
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

  // Opened by the keyboard shortcut: focus the button, Enter launches the eyedropper.
  try {
    const { pickShortcut } = await chrome.storage.session.get("pickShortcut");
    if (pickShortcut && Date.now() - pickShortcut < 5000 && !pickBtn.disabled) {
      chrome.storage.session.remove("pickShortcut");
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

  async function renderHistory() {
    const history = await T.getHistory();
    const box = $("swatches");
    box.textContent = "";
    history.forEach((hex, n) => {
      const b = document.createElement("button");
      b.className = "swatch";
      b.style.background = hex;
      b.style.setProperty("--n", n);
      b.dataset.hex = hex;
      b.title = "";
      b.addEventListener("click", () => copyHex(hex, b));
      box.append(b);
    });
    $("history-empty").hidden = history.length > 0;
    $("clear").hidden = history.length === 0;
  }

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

  setFavicon();
  loadVideos();
  renderDark(await S.getSettings());
  await renderHistory();
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("loading")));
})();
