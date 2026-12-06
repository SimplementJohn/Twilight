/* Twilight Picker — in-page picker, injected on demand.
 * mode "tab":    screenshot of the visible tab + zoomed loupe + live info bar, click copies the hex.
 * mode "screen": one click launches the system EyeDropper (whole screen, Chrome/Edge). */
(function () {
  "use strict";
  if (window.__twilightPicker) return;
  window.__twilightPicker = true;

  const Z = 2147483647;
  const LOUPE = 168; // css px, keep in sync with .loupe size in the CSS below
  const HISTORY_MAX = 16;

  let session = null;

  const hex2 = (v) => v.toString(16).padStart(2, "0").toUpperCase();
  const toHex = (r, g, b) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

  /* ---------- Clipboard / history / toast ---------- */

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      document.documentElement.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (err) {}
      ta.remove();
      return ok;
    }
  }

  async function saveHistory(hex) {
    try {
      const { history = [] } = await chrome.storage.local.get("history");
      const next = [hex, ...history.filter((h) => h !== hex)].slice(0, HISTORY_MAX);
      await chrome.storage.local.set({ history: next, last: hex });
    } catch (e) {}
  }

  async function finish(hex) {
    const ok = await copy(hex);
    saveHistory(hex);
    toast(hex, ok ? "copié dans le presse-papier" : "copie impossible, sélectionnez-le");
  }

  function toast(hex, msg) {
    const host = document.createElement("div");
    host.style.cssText = `all:initial;position:fixed;z-index:${Z};left:50%;bottom:24px;transform:translateX(-50%)`;
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        .t{display:flex;align-items:center;gap:10px;padding:9px 14px;background:#1F1F1F;color:#EFEFEF;
           border:1px solid #303030;border-radius:10px;font:13px system-ui,"Segoe UI",sans-serif;
           box-shadow:0 8px 24px rgba(0,0,0,.45);animation:in .15s ease-out}
        .s{width:18px;height:18px;border-radius:5px;border:1px solid #303030}
        b{font-family:ui-monospace,Consolas,monospace;font-weight:600;user-select:all}
        span{color:#7D7D7D}
        @keyframes in{from{opacity:0;transform:translateY(6px)}}
      </style>
      <div class="t"><div class="s"></div><b></b><span></span></div>`;
    root.querySelector(".s").style.background = hex;
    root.querySelector("b").textContent = hex;
    root.querySelector("span").textContent = msg;
    document.documentElement.appendChild(host);
    setTimeout(() => host.remove(), 2200);
  }

  /* ---------- Shared overlay ---------- */

  function makeHost() {
    const host = document.createElement("div");
    host.setAttribute("data-twilight-picker", "");
    host.style.cssText = `all:initial;position:fixed;inset:0;z-index:${Z};`;
    const root = host.attachShadow({ mode: "closed" });
    document.documentElement.appendChild(host);
    return { host, root };
  }

  function end() {
    if (!session) return;
    session.cleanup();
    session = null;
  }

  /* ---------- Screen mode (system EyeDropper) ---------- */

  function startScreen() {
    end();
    const { host, root } = makeHost();
    const supported = "EyeDropper" in window;
    root.innerHTML = `
      <style>
        .o{position:fixed;inset:0;cursor:crosshair;background:rgba(25,25,25,.25)}
        .p{position:fixed;left:50%;top:24px;transform:translateX(-50%);padding:10px 16px;background:#1F1F1F;
           color:#EFEFEF;border:1px solid #303030;border-radius:10px;font:13px system-ui,"Segoe UI",sans-serif;
           box-shadow:0 8px 24px rgba(0,0,0,.45);white-space:nowrap}
        span{color:#7D7D7D}
      </style>
      <div class="o"><div class="p"></div></div>`;
    const pill = root.querySelector(".p");
    const sub = document.createElement("span");
    pill.textContent = supported ? "Cliquez pour lancer la pipette écran " : "Pipette écran non supportée par ce navigateur ";
    sub.textContent = supported
      ? "· tout l'écran, hors navigateur compris · Échap pour annuler"
      : "· clic : pipette de l'onglet · Échap pour annuler";
    pill.append(sub);

    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        end();
      }
    };
    const onClick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      end();
      if (!supported) {
        chrome.runtime.sendMessage({ type: "tp-pick-tab" });
        return;
      }
      try {
        const { sRGBHex } = await new EyeDropper().open();
        await finish(normalize(sRGBHex));
      } catch (err) {
        /* cancelled with Esc */
      }
    };
    root.querySelector(".o").addEventListener("click", onClick);
    window.addEventListener("keydown", onKey, true);
    session = {
      cleanup() {
        window.removeEventListener("keydown", onKey, true);
        host.remove();
      },
    };
  }

  function normalize(value) {
    if (/^#[0-9a-f]{6}$/i.test(value)) return value.toUpperCase();
    const m = /rgba?\((\d+)\D+(\d+)\D+(\d+)/i.exec(value || "");
    return m ? toHex(+m[1], +m[2], +m[3]) : String(value).toUpperCase();
  }

  /* ---------- Tab mode (screenshot + loupe) ---------- */

  async function startTab(dataUrl) {
    end();
    const img = new Image();
    img.src = dataUrl;
    try {
      await img.decode();
    } catch (e) {
      return;
    }

    const src = document.createElement("canvas");
    src.width = img.naturalWidth;
    src.height = img.naturalHeight;
    const sctx = src.getContext("2d", { willReadFrequently: true });
    sctx.drawImage(img, 0, 0);
    const scale = img.naturalWidth / window.innerWidth;

    const { host, root } = makeHost();
    root.innerHTML = `
      <style>
        :host{all:initial}
        .o{position:fixed;inset:0;cursor:none}
        .bar{position:fixed;top:12px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:10px;
             padding:7px 10px;background:#191919;color:#EFEFEF;border:1px solid #303030;border-radius:10px;
             font:13px system-ui,"Segoe UI",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.5);cursor:default;
             white-space:nowrap;user-select:none}
        select{background:#1F1F1F;color:#EFEFEF;border:1px solid #303030;border-radius:6px;padding:4px 6px;
               font:inherit;cursor:pointer;color-scheme:dark}
        .sw{width:26px;height:26px;border:1px solid #7D7D7D;border-radius:3px}
        .v{font-family:ui-monospace,Consolas,monospace}
        .hex{font-weight:700}
        .sep{width:1px;height:16px;background:#303030}
        .m{color:#7D7D7D}
        .loupe{position:fixed;width:168px;height:168px;border-radius:50%;overflow:hidden;
               border:2px solid #303030;box-shadow:0 0 0 1px rgba(0,0,0,.6),0 10px 30px rgba(0,0,0,.55);
               pointer-events:none;background:#191919;transform:translate(-50%,-50%)}
        .loupe canvas{width:100%;height:100%;display:block}
        .hint{position:fixed;bottom:12px;left:50%;transform:translateX(-50%);padding:5px 10px;background:#191919;
              color:#7D7D7D;border:1px solid #303030;border-radius:8px;font:12px system-ui,"Segoe UI",sans-serif;
              pointer-events:none}
        .hidden{display:none}
      </style>
      <div class="o">
        <div class="bar">
          <select class="mode">
            <option value="1">Échantillon de point</option>
            <option value="3">Moyenne 3 × 3</option>
            <option value="5">Moyenne 5 × 5</option>
          </select>
          <div class="sw"></div>
          <span class="v rgb">rgb(0, 0, 0)</span>
          <span class="sep"></span>
          <span class="v hex">#000000</span>
          <span class="sep"></span>
          <span class="v m pos">0×0</span>
          <span class="sep"></span>
          <span class="m tag">—</span>
        </div>
        <div class="loupe hidden"><canvas></canvas></div>
        <div class="hint">Clic : copier le hexa · ←↑→↓ : ajuster · Molette : zoom · Échap : quitter</div>
      </div>`;

    const $ = (s) => root.querySelector(s);
    const overlay = $(".o"), bar = $(".bar"), loupe = $(".loupe"), lc = $(".loupe canvas");
    const dpr = window.devicePixelRatio || 1;
    lc.width = lc.height = Math.round(LOUPE * dpr);
    const lctx = lc.getContext("2d");

    const state = { x: innerWidth / 2, y: innerHeight / 2, cells: 15, sample: 1, over: false };

    // Freeze scrolling: samples come from the capture, the page must stay where it was captured.
    // (overflow:hidden would drop the scrollbar and shift the layout, so pin the position instead.)
    const lockX = scrollX, lockY = scrollY;
    const onScroll = () => {
      if (scrollX !== lockX || scrollY !== lockY) scrollTo(lockX, lockY);
    };

    function readColor(px, py) {
      const n = state.sample, h = (n - 1) / 2;
      const x0 = Math.max(0, px - h), y0 = Math.max(0, py - h);
      const w = Math.min(src.width - x0, n), hh = Math.min(src.height - y0, n);
      if (w <= 0 || hh <= 0) return [0, 0, 0];
      const d = sctx.getImageData(x0, y0, w, hh).data;
      let r = 0, g = 0, b = 0, c = 0;
      for (let i = 0; i < d.length; i += 4) {
        r += d[i]; g += d[i + 1]; b += d[i + 2]; c++;
      }
      return [Math.round(r / c), Math.round(g / c), Math.round(b / c)];
    }

    function drawLoupe(px, py) {
      const size = lc.width, n = state.cells, cell = size / n, half = (n - 1) / 2;
      lctx.imageSmoothingEnabled = false;
      lctx.fillStyle = "#191919";
      lctx.fillRect(0, 0, size, size);
      lctx.drawImage(src, px - half, py - half, n, n, 0, 0, size, size);
      if (cell >= 6) {
        lctx.strokeStyle = "rgba(0,0,0,.18)";
        lctx.lineWidth = 1;
        lctx.beginPath();
        for (let i = 1; i < n; i++) {
          const p = Math.round(i * cell) + 0.5;
          lctx.moveTo(p, 0); lctx.lineTo(p, size);
          lctx.moveTo(0, p); lctx.lineTo(size, p);
        }
        lctx.stroke();
      }
      const c0 = Math.round(half * cell);
      const cs = Math.round(cell * state.sample);
      const off = Math.round(((state.sample - 1) / 2) * cell);
      lctx.lineWidth = Math.max(2, dpr * 1.5);
      lctx.strokeStyle = "#000";
      lctx.strokeRect(c0 - off, c0 - off, cs, cs);
      lctx.lineWidth = Math.max(1, dpr * 0.75);
      lctx.strokeStyle = "#fff";
      lctx.strokeRect(c0 - off - lctx.lineWidth * 1.5, c0 - off - lctx.lineWidth * 1.5,
        cs + lctx.lineWidth * 3, cs + lctx.lineWidth * 3);
    }

    function pixel() {
      return [
        Math.min(src.width - 1, Math.max(0, Math.floor(state.x * scale))),
        Math.min(src.height - 1, Math.max(0, Math.floor(state.y * scale))),
      ];
    }

    let raf = 0;
    function render() {
      raf = 0;
      const [px, py] = pixel();
      const [r, g, b] = readColor(px, py);
      const hex = toHex(r, g, b);
      $(".sw").style.background = hex;
      $(".rgb").textContent = `rgb(${r}, ${g}, ${b})`;
      $(".hex").textContent = hex;
      $(".pos").textContent = `${Math.round(state.x + scrollX)}×${Math.round(state.y + scrollY)}`;
      const el = document.elementsFromPoint(state.x, state.y).find((e) => e !== host);
      $(".tag").textContent = el ? el.localName : "—";
      loupe.classList.toggle("hidden", state.over);
      loupe.style.left = state.x + "px";
      loupe.style.top = state.y + "px";
      if (!state.over) drawLoupe(px, py);
    }
    const request = () => raf || (raf = requestAnimationFrame(render));

    const onMove = (e) => {
      state.over = bar.contains(e.composedPath()[0]) || e.composedPath().includes(bar);
      overlay.style.cursor = state.over ? "default" : "none";
      state.x = e.clientX;
      state.y = e.clientY;
      request();
    };
    const onClick = (e) => {
      if (e.composedPath().includes(bar)) return;
      e.preventDefault();
      e.stopPropagation();
      const hex = toHex(...readColor(...pixel())); // fresh sample, not the last rendered frame
      end();
      finish(hex);
    };
    const onWheel = (e) => {
      e.preventDefault();
      if (state.over) return;
      state.cells = Math.min(41, Math.max(7, state.cells + (e.deltaY > 0 ? 2 : -2)));
      request();
    };
    const onKey = (e) => {
      const step = (e.shiftKey ? 10 : 1) / scale;
      switch (e.key) {
        case "Escape": end(); break;
        case "Enter": onClick(e); break;
        case "ArrowLeft": state.x -= step; break;
        case "ArrowRight": state.x += step; break;
        case "ArrowUp": state.y -= step; break;
        case "ArrowDown": state.y += step; break;
        case " ":
        case "PageUp":
        case "PageDown":
        case "Home":
        case "End":
          break; // the page must not scroll under the frozen capture
        default: return;
      }
      e.preventDefault();
      e.stopPropagation();
      state.x = Math.min(innerWidth - 1, Math.max(0, state.x));
      state.y = Math.min(innerHeight - 1, Math.max(0, state.y));
      if (session) request();
    };
    const onResize = () => end();

    $(".mode").addEventListener("change", (e) => {
      state.sample = +e.target.value;
      request();
    });
    overlay.addEventListener("mousemove", onMove);
    overlay.addEventListener("click", onClick);
    overlay.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);

    session = {
      cleanup() {
        cancelAnimationFrame(raf);
        window.removeEventListener("keydown", onKey, true);
        window.removeEventListener("resize", onResize);
        window.removeEventListener("scroll", onScroll, true);
        host.remove();
      },
    };
    request();
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== "tp-start") return false;
    if (msg.mode === "tab") startTab(msg.dataUrl);
    else startScreen();
    sendResponse({ ok: true });
    return false;
  });
})();
