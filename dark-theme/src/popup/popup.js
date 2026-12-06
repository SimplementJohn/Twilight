/* Twilight — popup. */
(async function () {
  "use strict";
  const S = globalThis.TwilightSettings;
  const $ = (id) => document.getElementById(id);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const host = tab ? S.normalizeHost(tab.url || "") : null;

  function render(settings) {
    $("global").checked = settings.enabled;
    document.body.classList.toggle("off", !settings.enabled);

    const site = $("site");
    if (host) {
      $("host").textContent = host;
      const match = S.matchExcluded(host, settings.excluded);
      site.checked = !match;
      site.disabled = false;
      $("note").textContent = match && match !== host ? `Désactivé via ${match}` : "";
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

  try {
    const cmd = (await chrome.commands.getAll()).find((c) => c.name === "toggle-site");
    const footer = document.querySelector(".footer");
    footer.textContent = cmd && cmd.shortcut ? `${cmd.shortcut} bascule le site courant` : "Aucun raccourci défini";
  } catch (e) {}

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync") S.getSettings().then(render);
  });

  render(await S.getSettings());
})();
