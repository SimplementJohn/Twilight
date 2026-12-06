/* Twilight — popup: dark theme section + color picker section. */
(async function () {
  "use strict";
  const S = globalThis.TwilightSettings;
  const T = globalThis.TPCommon;
  const $ = (id) => document.getElementById(id);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const host = tab ? S.normalizeHost(tab.url || "") : null;

  /* ---------- Dark theme ---------- */

  function renderDark(settings) {
    $("global").checked = settings.enabled;
    document.body.classList.toggle("dark-off", !settings.enabled);

    const site = $("site");
    if (host) {
      $("host").textContent = host;
      const match = S.matchExcluded(host, settings.excluded);
      site.checked = !match;
      site.disabled = false;
      $("note").textContent = match && match !== host ? `Désactivé via ${match}` : match ? "Désactivé sur ce site" : "Actif sur ce site";
    } else {
      $("host").textContent = "Page non supportée";
      site.checked = false;
      site.disabled = true;
      $("note").textContent = "Pages internes du navigateur";
    }

    const list = $("list");
    list.textContent = "";
    for (const entry of settings.excluded) {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = entry;
      const btn = document.createElement("button");
      btn.className = "remove";
      btn.textContent = "✕";
      btn.title = `Réactiver sur ${entry}`;
      btn.addEventListener("click", () => S.removeExcluded(entry));
      li.append(name, btn);
      list.append(li);
    }
    $("count").textContent = settings.excluded.length;
    $("empty").hidden = settings.excluded.length > 0;
  }

  $("global").addEventListener("change", (e) => S.setEnabled(e.target.checked));
  $("site").addEventListener("change", (e) => S.setSiteActive(host, e.target.checked));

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

  $("pick-tab").addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ type: "tp-pick-tab" });
    window.close();
  });
  $("pick-screen").addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ type: "tp-pick-screen" });
    window.close();
  });

  async function copyFromHistory(hex) {
    const ok = await T.copy(hex);
    $("copied").textContent = ok ? `${hex} copié` : "Copie impossible";
  }

  async function renderHistory() {
    const history = await T.getHistory();
    T.renderSwatches($("swatches"), history, copyFromHistory);
    $("history-empty").hidden = history.length > 0;
  }

  /* ---------- Shortcuts ---------- */

  try {
    for (const c of await chrome.commands.getAll()) {
      const key = c.shortcut || "";
      if (c.name === "pick-tab") $("k-tab").textContent = key;
      if (c.name === "pick-screen") $("k-screen").textContent = key;
      if (c.name === "toggle-site") $("k-dark").textContent = key ? `${key} : thème sur ce site` : "";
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

  renderDark(await S.getSettings());
  renderHistory();
})();
