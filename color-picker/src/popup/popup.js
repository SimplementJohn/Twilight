/* Twilight Picker — popup. */
(async function () {
  "use strict";
  const T = globalThis.TPCommon;
  const $ = (id) => document.getElementById(id);

  $("tab").addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ type: "tp-pick-tab" });
    window.close();
  });

  $("screen").addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ type: "tp-pick-screen" });
    window.close();
  });

  $("shortcuts").addEventListener("click", () => {
    if (T.isFirefox) {
      $("ff-hint").hidden = false;
      return;
    }
    chrome.tabs.create({ url: T.isEdge ? "edge://extensions/shortcuts" : "chrome://extensions/shortcuts" });
  });

  try {
    for (const c of await chrome.commands.getAll()) {
      const el = c.name === "pick-tab" ? $("k-tab") : c.name === "pick-screen" ? $("k-screen") : null;
      if (el) el.textContent = c.shortcut || "aucun raccourci";
    }
  } catch (e) {}

  async function copied(hex) {
    await T.copy(hex);
    $("copied").hidden = false;
    $("big").style.background = hex;
    $("hex").textContent = hex;
  }

  const history = await T.getHistory();
  T.renderSwatches($("swatches"), history, copied);
  $("empty").hidden = history.length > 0;
})();
