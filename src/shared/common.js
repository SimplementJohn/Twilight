/* Twilight — color picker helpers for the popup (clipboard, history). */
(function (g) {
  "use strict";

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (err) {}
      ta.remove();
      return ok;
    }
  }

  async function getHistory() {
    const { history = [] } = await chrome.storage.local.get("history");
    return history;
  }

  async function pushHistory(hex) {
    const history = await getHistory();
    await chrome.storage.local.set({ history: [hex, ...history.filter((h) => h !== hex)].slice(0, 16), last: hex });
  }

  function renderSwatches(container, history, onPick) {
    container.textContent = "";
    for (const hex of history) {
      const b = document.createElement("button");
      b.className = "swatch";
      b.style.background = hex;
      b.title = `${hex} — cliquer pour copier`;
      b.addEventListener("click", () => onPick(hex));
      container.append(b);
    }
  }

  const isFirefox = typeof navigator !== "undefined" && /firefox/i.test(navigator.userAgent);
  const isEdge = typeof navigator !== "undefined" && /Edg\//.test(navigator.userAgent);

  g.TPCommon = { copy, getHistory, pushHistory, renderSwatches, isFirefox, isEdge };
})(globalThis);
