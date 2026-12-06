/* Twilight — video detection in the page (all frames) + download pill (top frame).
 * Finds videos without playing them: <video>/<source>, og:video / twitter meta,
 * JSON-LD VideoObject, links to video files. Network detection lives in src/video/bg.js. */
(function () {
  "use strict";
  if (window.__twilightVideo) return;
  window.__twilightVideo = true;

  const VIDEO_URL = /\.(mp4|m4v|webm|mov|mkv|ogv|m3u8)(\?|#|$)/i;
  const TOP = window === window.top;
  const sent = new Set();

  /* ---------- DOM scan ---------- */

  function abs(u) {
    try {
      return new URL(u, location.href).href;
    } catch (e) {
      return null;
    }
  }

  function fromJsonLd(node, out) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach((n) => fromJsonLd(n, out));
    for (const k of ["contentUrl", "embedUrl"]) {
      if (typeof node[k] === "string" && VIDEO_URL.test(node[k])) out.push(node[k]);
    }
    Object.values(node).forEach((v) => typeof v === "object" && fromJsonLd(v, out));
  }

  function scan() {
    const urls = [];
    document.querySelectorAll("video, video source, audio[src$='.m3u8']").forEach((el) => {
      for (const u of [el.currentSrc, el.src, el.getAttribute && el.getAttribute("src")]) if (u) urls.push(u);
    });
    document
      .querySelectorAll(
        'meta[property="og:video"], meta[property="og:video:url"], meta[property="og:video:secure_url"], meta[name="twitter:player:stream"], meta[itemprop="contentUrl"]'
      )
      .forEach((m) => m.content && urls.push(m.content));
    document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
      try {
        fromJsonLd(JSON.parse(s.textContent), urls);
      } catch (e) {}
    });
    let links = 0;
    for (const a of document.querySelectorAll("a[href]")) {
      if (VIDEO_URL.test(a.getAttribute("href") || "")) {
        urls.push(a.href);
        if (++links > 40) break;
      }
    }

    const fresh = [];
    for (const u of urls) {
      const a = abs(u);
      if (!a || /^(blob|data|mediastream):/i.test(a) || sent.has(a)) continue;
      if (!VIDEO_URL.test(a) && !document.querySelector(`video[src="${CSS.escape(u)}"], source[src="${CSS.escape(u)}"]`)) continue;
      sent.add(a);
      fresh.push(a);
    }
    if (fresh.length || (TOP && !scan.titleSent)) {
      scan.titleSent = true;
      chrome.runtime.sendMessage({ type: "tv-dom", urls: fresh, title: document.title }).catch(() => {});
    }
  }

  let scanTimer = 0;
  const scheduleScan = () => {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, 700);
  };

  function boot() {
    scan();
    new MutationObserver(scheduleScan).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src"],
    });
    document.addEventListener("loadedmetadata", scheduleScan, true);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();

  /* ---------- Target mode (every frame) ---------- */

  let target = null;

  function startTarget() {
    stopTarget();
    const box = document.createElement("div");
    box.setAttribute("data-twilight-video", "");
    box.style.cssText =
      "all:initial;position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #D97757;border-radius:10px;" +
      "background:rgba(217,119,87,.12);box-shadow:0 0 0 4000px rgba(25,25,25,.35);transition:all .12s ease;display:none";
    document.documentElement.appendChild(box);
    let current = null;

    const findVideo = (x, y) => document.elementsFromPoint(x, y).find((el) => el.localName === "video");
    const onMove = (e) => {
      current = findVideo(e.clientX, e.clientY) || null;
      if (!current) return (box.style.display = "none");
      const r = current.getBoundingClientRect();
      Object.assign(box.style, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    };
    const onClick = (e) => {
      const v = findVideo(e.clientX, e.clientY);
      if (!v) return;
      e.preventDefault();
      e.stopPropagation();
      const src = v.currentSrc || v.src || "";
      const url = src && !/^(blob|mediastream):/i.test(src) ? abs(src) : null;
      chrome.runtime.sendMessage({ type: "tv-target-pick", url }).catch(() => {});
      stopTarget();
    };
    const onKey = (e) => e.key === "Escape" && stopTarget();
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKey, true);
    document.documentElement.style.setProperty("cursor", "crosshair", "important");
    target = () => {
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKey, true);
      document.documentElement.style.removeProperty("cursor");
      box.remove();
    };
  }

  function stopTarget() {
    if (target) target();
    target = null;
  }

  /* ---------- Pill (top frame only) ---------- */

  let pill = null;
  let items = [];
  let dismissed = false;
  let open = false;
  let greeted = false;

  const fmtSize = (b) => (b > 1e9 ? (b / 1e9).toFixed(1) + " Go" : b > 1e6 ? Math.round(b / 1e6) + " Mo" : b ? Math.round(b / 1e3) + " ko" : "");
  const fmtDur = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");

  function label(it) {
    if (it.drm) return "Protégée (DRM)";
    const parts = [];
    if (it.kind === "hls") {
      const best = it.variants && it.variants[0];
      parts.push(best && best.height ? `${best.height}p` : "Flux HLS");
      if (it.duration) parts.push(fmtDur(it.duration));
    } else {
      parts.push((it.mime.split("/")[1] || "mp4").toUpperCase().replace("QUICKTIME", "MOV"));
      if (it.size) parts.push(fmtSize(it.size));
    }
    return parts.join(" · ");
  }

  function makePill() {
    const host = document.createElement("div");
    host.setAttribute("data-twilight-video", "");
    host.style.cssText = "all:initial;position:fixed;right:18px;bottom:18px;z-index:2147483645";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        *{box-sizing:border-box;font-family:system-ui,"Segoe UI",sans-serif}
        .wrap{display:flex;flex-direction:column;align-items:flex-end;gap:8px}
        .fab{display:flex;align-items:center;gap:8px;height:42px;padding:0 14px 0 11px;background:#1F1F1F;color:#EFEFEF;
             border:1px solid #303030;border-radius:99px;box-shadow:0 10px 30px rgba(0,0,0,.45);cursor:pointer;font-size:13px;
             animation:in .45s cubic-bezier(.34,1.56,.64,1);transition:border-color .2s,transform .2s}
        .fab:hover{border-color:#D97757;transform:translateY(-2px)}
        .fab svg{width:18px;height:18px;fill:none;stroke:#EFEFEF;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
        .badge{min-width:20px;height:20px;padding:0 6px;border-radius:99px;background:#D97757;color:#191919;font-size:11px;font-weight:700;
               display:grid;place-items:center}
        .txt{max-width:0;overflow:hidden;white-space:nowrap;transition:max-width .4s ease}
        .greet .txt{max-width:140px}
        .panel{width:300px;max-height:340px;overflow:auto;background:#191919;color:#EFEFEF;border:1px solid #303030;border-radius:14px;
               box-shadow:0 16px 40px rgba(0,0,0,.55);padding:8px;animation:in .3s cubic-bezier(.2,.8,.2,1)}
        .head{display:flex;align-items:center;justify-content:space-between;padding:4px 6px 8px;color:#7D7D7D;font-size:11px;
              text-transform:uppercase;letter-spacing:.6px}
        .acts{display:flex;gap:6px}
        .mini{background:#1F1F1F;border:1px solid #303030;color:#EFEFEF;border-radius:8px;padding:3px 8px;font-size:11px;cursor:pointer;text-transform:none;letter-spacing:0}
        .mini:hover{border-color:#3A3A3A;background:#252525}
        .item{display:flex;align-items:center;gap:10px;padding:8px;border:1px solid #303030;background:#1F1F1F;border-radius:10px;margin-top:6px;position:relative;overflow:hidden}
        .item.focus{border-color:#D97757}
        .meta{flex:1;min-width:0;display:flex;flex-direction:column}
        .name{font-size:12.5px;font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .sub{font-size:11px;color:#7D7D7D;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .sub.err{color:#D97757}
        select{background:#191919;color:#EFEFEF;border:1px solid #303030;border-radius:6px;font-size:11px;padding:2px 4px;color-scheme:dark}
        .dl{width:32px;height:32px;flex:none;display:grid;place-items:center;border-radius:9px;border:0;background:#D97757;cursor:pointer;transition:transform .2s}
        .dl:hover{transform:scale(1.07)}
        .dl:disabled{background:#303030;cursor:default;transform:none}
        .dl svg{width:16px;height:16px;fill:none;stroke:#191919;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
        .dl:disabled svg{stroke:#7D7D7D}
        .bar{position:absolute;left:0;bottom:0;height:2px;background:#D97757;transition:width .3s}
        @keyframes in{from{opacity:0;transform:translateY(10px) scale(.96)}}
      </style>
      <div class="wrap"></div>`;
    document.documentElement.appendChild(host);
    return { host, root, wrap: root.querySelector(".wrap") };
  }

  const ICON_FILM = '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m10 9.5 4.5 2.5-4.5 2.5z"/></svg>';
  const ICON_DL = '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></svg>';
  const ICON_OK = '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

  function render() {
    if (!TOP) return;
    if (dismissed || !items.length) {
      if (pill) pill.host.remove();
      pill = null;
      return;
    }
    if (!pill) pill = makePill();
    const { wrap } = pill;
    wrap.textContent = "";

    if (open) {
      const panel = document.createElement("div");
      panel.className = "panel";
      const head = document.createElement("div");
      head.className = "head";
      head.innerHTML = `<span>Vidéos détectées</span><span class="acts"><button class="mini" data-a="target">Cibler</button><button class="mini" data-a="hide">Masquer</button></span>`;
      panel.append(head);
      for (const it of items) {
        const row = document.createElement("div");
        row.className = "item" + (it.focus ? " focus" : "");
        const meta = document.createElement("div");
        meta.className = "meta";
        const name = document.createElement("span");
        name.className = "name";
        name.textContent = it.title || document.title || "Vidéo";
        const sub = document.createElement("span");
        sub.className = "sub" + (it.status === "error" || it.drm ? " err" : "");
        sub.textContent =
          it.status === "downloading" ? `Téléchargement… ${Math.round(it.progress * 100)} %`
          : it.status === "done" ? "Téléchargée"
          : it.status === "error" ? it.error || "Erreur"
          : label(it);
        meta.append(name, sub);

        let select = null;
        if (it.kind === "hls" && it.variants && it.variants.length > 1 && it.status !== "downloading") {
          select = document.createElement("select");
          it.variants.forEach((v, i) => {
            const o = document.createElement("option");
            o.value = i;
            o.textContent = v.height ? `${v.height}p` : `${Math.round(v.bandwidth / 1000)} kb/s`;
            select.append(o);
          });
          meta.append(select);
        }

        const btn = document.createElement("button");
        btn.className = "dl";
        btn.title = "Télécharger en MP4";
        btn.innerHTML = it.status === "done" ? ICON_OK : ICON_DL;
        btn.disabled = it.status === "downloading" || !!it.drm;
        btn.addEventListener("click", () =>
          chrome.runtime.sendMessage({ type: "tv-download", id: it.id, variant: select ? +select.value : 0 })
        );
        row.append(meta, btn);
        if (it.status === "downloading") {
          const bar = document.createElement("div");
          bar.className = "bar";
          bar.style.width = `${Math.round(it.progress * 100)}%`;
          row.append(bar);
        }
        panel.append(row);
      }
      panel.addEventListener("click", (e) => {
        const a = e.target.closest && e.target.closest("[data-a]");
        if (!a) return;
        if (a.dataset.a === "hide") {
          dismissed = true;
          render();
        } else {
          open = false;
          render();
          chrome.runtime.sendMessage({ type: "tv-target" });
        }
      });
      wrap.append(panel);
    }

    const fab = document.createElement("button");
    fab.className = "fab" + (!greeted ? " greet" : "");
    fab.title = "Twilight : vidéos détectées";
    fab.innerHTML = `${ICON_FILM}<span class="txt">Vidéo détectée</span><span class="badge">${items.length}</span>`;
    fab.addEventListener("click", () => {
      open = !open;
      greeted = true;
      render();
    });
    wrap.append(fab);
    if (!greeted) {
      setTimeout(() => {
        greeted = true;
        const f = pill && pill.root.querySelector(".fab");
        if (f) f.classList.remove("greet");
      }, 3500);
    }
  }

  /* ---------- Messages ---------- */

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === "tv-update" && TOP) {
      items = msg.items || [];
      if (!msg.alert && !open) {
        if (pill) pill.host.remove();
        pill = null;
        return;
      }
      render();
    } else if (msg.type === "tv-open" && TOP) {
      open = true;
      dismissed = false;
      render();
    } else if (msg.type === "tv-target-start") {
      startTarget();
    } else if (msg.type === "tv-target-end") {
      stopTarget();
    }
  });
})();
