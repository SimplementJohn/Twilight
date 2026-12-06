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

  /* ---------- Color picker ---------- */

  for (const id of ["pick-tab", "pick-screen"]) {
    const tile = $(id);
    tile.addEventListener("pointermove", (e) => {
      const r = tile.getBoundingClientRect();
      tile.style.setProperty("--mx", `${e.clientX - r.left}px`);
      tile.style.setProperty("--my", `${e.clientY - r.top}px`);
    });
    tile.addEventListener("click", async () => {
      await chrome.runtime.sendMessage({ type: id === "pick-tab" ? "tp-pick-tab" : "tp-pick-screen" });
      window.close();
    });
  }

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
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

    const last = history[0];
    $("last").hidden = !last;
    if (last) {
      $("last-swatch").style.background = last;
      $("last-hex").textContent = last;
      $("last-rgb").textContent = hexToRgb(last);
    }
  }

  $("last-swatch").addEventListener("click", () => copyHex($("last-hex").textContent));
  $("last-copy").addEventListener("click", () => copyHex($("last-hex").textContent));
  $("clear").addEventListener("click", () => chrome.storage.local.set({ history: [] }));

  /* ---------- Shortcuts ---------- */

  try {
    for (const c of await chrome.commands.getAll()) {
      const key = c.shortcut || "";
      if (c.name === "pick-tab") $("k-tab").textContent = key;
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
  renderDark(await S.getSettings());
  await renderHistory();
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("loading")));
})();
