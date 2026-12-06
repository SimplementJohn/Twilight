/* Twilight Picker — screen window: system EyeDropper over the whole desktop. */
(async function () {
  "use strict";
  const T = globalThis.TPCommon;
  const $ = (id) => document.getElementById(id);

  async function show(hex) {
    const ok = await T.copy(hex);
    $("result").hidden = false;
    $("big").style.background = hex;
    $("hex").textContent = hex;
    $("status").textContent = ok ? "Copié dans le presse-papier" : "Copie impossible";
  }

  async function refresh() {
    T.renderSwatches($("swatches"), await T.getHistory(), show);
  }

  if (!("EyeDropper" in window)) {
    $("pick").disabled = true;
    $("unsupported").hidden = false;
  }

  $("pick").addEventListener("click", async () => {
    try {
      const { sRGBHex } = await new EyeDropper().open();
      const hex = sRGBHex.toUpperCase();
      await T.pushHistory(hex);
      await show(hex);
    } catch (e) {
      /* cancelled */
    }
  });

  chrome.storage.onChanged.addListener((c, area) => area === "local" && c.history && refresh());
  refresh();
})();
