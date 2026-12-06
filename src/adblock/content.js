/* Twilight — ad blocker, content script (document_start, all frames, isolated world).
 *
 * 1. Asks the background for this frame's cosmetic CSS ("ab-cosmetic"): site-specific
 *    selectors and the user's own hidden elements are injected by the background with
 *    chrome.scripting.insertCSS (origin USER); a <style> is the fallback.
 * 2. Generic hiding ("##.ad"): sends the class names and ids present in the page
 *    ("ab-generic"); the background only injects selectors keyed on them. Selectors without
 *    a class/id key are tested here with querySelector, in batches. Re-checks follow DOM
 *    changes, at most once every 2 s, and stop after 30 s without anything new.
 * 3. Hosts the element picker ("ab-pick-start" from the background, top frame only).
 * Does nothing when the ad blocker is off or disabled on the site. */
(function () {
  "use strict";
  if (globalThis.__twilightAdblock) return;
  globalThis.__twilightAdblock = true;

  const THROTTLE = 2000;
  const IDLE_STOP = 30000;
  const BATCH = 60;

  let active = false;
  let genericOn = false;
  let gen = 0; // bumps on refresh: stale async work is ignored
  let styleEl = null;
  let observer = null;
  let lastScan = 0;
  let lastNew = 0;
  let timer = 0;
  let others = []; // unkeyed generic selectors not matched yet
  const seenClasses = new Set();
  const seenIds = new Set();

  function send(msg) {
    try {
      return chrome.runtime.sendMessage(msg).catch(() => null);
    } catch (e) {
      return Promise.resolve(null); // extension reloaded: this script is orphaned
    }
  }

  function addCss(css) {
    if (!css) return;
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.setAttribute("data-twilight", "adblock");
    }
    styleEl.textContent += css + "\n";
    const root = document.head || document.documentElement;
    if (root && styleEl.parentNode !== root) root.appendChild(styleEl);
  }

  /* ---------- Generic hiding ---------- */

  function collectTokens() {
    const classes = [];
    const ids = [];
    const els = document.querySelectorAll("[class],[id]");
    for (const el of els) {
      const id = el.id;
      if (id && !seenIds.has(id)) {
        seenIds.add(id);
        ids.push(id);
      }
      const cl = el.classList;
      if (!cl) continue;
      for (let i = 0; i < cl.length; i++) {
        const c = cl[i];
        if (!seenClasses.has(c)) {
          seenClasses.add(c);
          classes.push(c);
        }
      }
    }
    return { classes, ids };
  }

  function matchesAny(sels) {
    try {
      return !!document.querySelector(sels.join(","));
    } catch (e) {
      // One invalid selector spoils the batch: test them one by one.
      return sels.some((s) => {
        try {
          return !!document.querySelector(s);
        } catch (err) {
          return false;
        }
      });
    }
  }

  function testOthers() {
    if (!others.length) return [];
    const hit = [];
    const keep = [];
    for (let i = 0; i < others.length; i += BATCH) {
      const batch = others.slice(i, i + BATCH);
      if (!matchesAny(batch)) {
        keep.push(...batch);
        continue;
      }
      for (const s of batch) {
        let ok = false;
        try {
          ok = !!document.querySelector(s);
        } catch (e) {
          continue; // invalid in this browser: drop it
        }
        (ok ? hit : keep).push(s);
      }
    }
    others = keep;
    return hit;
  }

  async function scan(first) {
    const my = gen;
    lastScan = Date.now();
    const { classes, ids } = collectTokens();
    if (classes.length || ids.length || first) {
      lastNew = Date.now();
      const r = await send({ type: "ab-generic", classes, ids, first: !!first });
      if (my !== gen) return;
      if (!r || r.off) {
        stopObserver();
        return;
      }
      if (r.css) addCss(r.css);
      if (Array.isArray(r.other)) others = r.other;
    }
    const hit = testOthers();
    if (hit.length) {
      lastNew = Date.now();
      const r = await send({ type: "ab-css", selectors: hit });
      if (my === gen && r && r.css) addCss(r.css);
    }
    if (Date.now() - lastNew > IDLE_STOP) stopObserver();
  }

  function schedule() {
    if (timer || !genericOn) return;
    const wait = Math.max(0, THROTTLE - (Date.now() - lastScan));
    timer = setTimeout(() => {
      timer = 0;
      scan(false);
    }, wait);
  }

  function startObserver() {
    if (observer || !document.documentElement) return;
    observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "id"] });
    // Stop watching after IDLE_STOP without new tokens even if the page keeps mutating.
    const idle = () => {
      if (!observer) return;
      if (Date.now() - lastNew > IDLE_STOP) stopObserver();
      else setTimeout(idle, 5000);
    };
    setTimeout(idle, 5000);
  }

  function stopObserver() {
    if (observer) observer.disconnect();
    observer = null;
    clearTimeout(timer);
    timer = 0;
  }

  function whenReady(fn) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn, { once: true });
    else fn();
  }

  async function start() {
    const my = gen;
    const r = await send({ type: "ab-cosmetic" });
    if (my !== gen || !r || r.off) return;
    active = true;
    if (r.css) addCss(r.css);
    genericOn = !!r.generic;
    if (genericOn) {
      whenReady(() => {
        if (my !== gen) return;
        lastNew = Date.now();
        scan(true).then(startObserver);
      });
    }
  }

  function reset() {
    gen++;
    active = false;
    genericOn = false;
    stopObserver();
    seenClasses.clear();
    seenIds.clear();
    others = [];
    if (styleEl) styleEl.remove();
    styleEl = null;
  }

  /* ======================================================================
   * Element picker (top frame)
   * ==================================================================== */

  let picker = null;

  // Generated names (CSS modules, styled-components, hashes) change between builds.
  const RANDOM = /\d{3,}|(?=[a-f]*\d)[a-f0-9]{6,}|^[a-z]{1,2}-?(?=[A-Za-z]*\d)[A-Za-z0-9]{5,}$|__|--[a-z0-9]{5,}|^css-|^sc-|^jsx-|^_/;
  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, "\\$&"));

  function stableClasses(el) {
    return [...(el.classList || [])].filter((c) => !RANDOM.test(c) && c.length < 40).slice(0, 3);
  }

  function unique(sel, el) {
    try {
      const all = document.querySelectorAll(sel);
      return all.length === 1 && all[0] === el;
    } catch (e) {
      return false;
    }
  }

  /** A selector that survives reloads: stable id, else tag + stable classes, climbing to an anchor. */
  function robustSelector(el) {
    if (el.id && !RANDOM.test(el.id) && unique("#" + esc(el.id), el)) return "#" + esc(el.id);
    const parts = [];
    let node = el;
    let strong = false; // the path holds an id, a class or an attribute, not only tag positions
    for (let depth = 0; node && node.nodeType === 1 && node !== document.documentElement && depth < 8; depth++) {
      if (node === document.body) {
        parts.unshift("body");
        break;
      }
      if (node.id && !RANDOM.test(node.id)) {
        parts.unshift("#" + esc(node.id));
        strong = true;
        break;
      }
      let part = node.localName;
      const cls = stableClasses(node);
      if (cls.length) {
        part += cls.map((c) => "." + esc(c)).join("");
        strong = true;
      } else if (["iframe", "img", "a"].includes(node.localName)) {
        const attr = node.localName === "a" ? "href" : "src";
        const v = node.getAttribute(attr) || "";
        const m = /^(?:https?:)?\/\/([^/?#"]+)/.exec(v);
        if (m) {
          part += `[${attr}*="${m[1]}"]`;
          strong = true;
        }
      }
      const parent = node.parentElement;
      if (parent && !cls.length) {
        const same = [...parent.children].filter((c) => c.localName === node.localName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      if (strong && unique(parts.join(" > "), el)) return parts.join(" > ");
      node = parent;
    }
    return parts.join(" > ");
  }

  function startPicker() {
    if (picker || window.top !== window) return !!picker;
    const host = document.createElement("twilight-picker");
    host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        :host { all: initial; }
        .box { position: fixed; pointer-events: none; border: 2px solid #D97757; background: rgba(217,119,87,.16);
          border-radius: 4px; box-shadow: 0 0 0 1px rgba(25,25,25,.6), 0 0 0 9999px rgba(25,25,25,.28);
          transition: all .08s ease-out; display: none; }
        .bar { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); pointer-events: auto;
          display: flex; align-items: center; gap: 12px; max-width: min(720px, calc(100vw - 32px));
          padding: 10px 12px 10px 14px; background: #1F1F1F; color: #EFEFEF; border: 1px solid #303030;
          border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,.45);
          font: 13px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif; }
        .dot { width: 8px; height: 8px; border-radius: 50%; background: #D97757; flex: none;
          box-shadow: 0 0 0 4px rgba(217,119,87,.2); }
        .txt { display: flex; flex-direction: column; min-width: 0; }
        .sel { color: #7D7D7D; font: 11px/1.3 ui-monospace, Consolas, monospace; white-space: nowrap;
          overflow: hidden; text-overflow: ellipsis; max-width: 460px; }
        .keys { color: #7D7D7D; font-size: 11px; white-space: nowrap; }
        kbd { font: 10px ui-monospace, Consolas, monospace; padding: 1px 5px; border: 1px solid #303030;
          border-radius: 4px; background: #191919; color: #EFEFEF; }
        button { all: unset; cursor: pointer; padding: 6px 10px; border-radius: 8px; background: #191919;
          border: 1px solid #303030; color: #EFEFEF; font-size: 12px; }
        button:hover { border-color: #D97757; }
      </style>
      <div class="box"></div>
      <div class="bar">
        <span class="dot"></span>
        <span class="txt"><span>Cliquez sur l'élément à masquer</span><span class="sel">&nbsp;</span></span>
        <span class="keys"><kbd>↑</kbd> parent · <kbd>Échap</kbd></span>
        <button type="button">Annuler</button>
      </div>`;
    const box = root.querySelector(".box");
    const selText = root.querySelector(".sel");
    const bar = root.querySelector(".bar");
    root.querySelector("button").addEventListener("click", stopPicker);
    (document.body || document.documentElement).appendChild(host);

    let target = null;
    let trail = [];
    const show = (el) => {
      target = el;
      if (!el) {
        box.style.display = "none";
        return;
      }
      const r = el.getBoundingClientRect();
      Object.assign(box.style, { display: "block", left: r.left - 2 + "px", top: r.top - 2 + "px", width: r.width + "px", height: r.height + "px" });
      selText.textContent = robustSelector(el);
    };
    const pickable = (el) => el && el !== host && el !== document.documentElement && el !== document.body;
    const onMove = (e) => {
      if (e.composedPath().includes(bar)) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (pickable(el) && el !== target) {
        trail = [];
        show(el);
      }
    };
    const block = (e) => {
      if (e.composedPath().includes(bar)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    const onClick = (e) => {
      if (e.composedPath().includes(bar)) return;
      block(e);
      if (!target) return;
      const el = target;
      const selector = robustSelector(el);
      el.style.setProperty("display", "none", "important");
      stopPicker();
      send({ type: "ab-custom-add", selector }).then((r) => r && r.css && addCss(r.css));
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        block(e);
        stopPicker();
      } else if (e.key === "ArrowUp" && target && pickable(target.parentElement)) {
        block(e);
        trail.push(target);
        show(target.parentElement);
      } else if (e.key === "ArrowDown" && trail.length) {
        block(e);
        show(trail.pop());
      } else if (e.key === "Enter" && target) {
        onClick(e);
      }
    };
    const onScroll = () => target && show(target);
    const opts = { capture: true, passive: false };
    window.addEventListener("mousemove", onMove, true);
    for (const t of ["mousedown", "mouseup", "pointerdown", "pointerup", "auxclick", "dblclick", "contextmenu"]) window.addEventListener(t, block, opts);
    window.addEventListener("click", onClick, opts);
    window.addEventListener("keydown", onKey, opts);
    window.addEventListener("scroll", onScroll, true);
    picker = {
      destroy() {
        window.removeEventListener("mousemove", onMove, true);
        for (const t of ["mousedown", "mouseup", "pointerdown", "pointerup", "auxclick", "dblclick", "contextmenu"]) window.removeEventListener(t, block, opts);
        window.removeEventListener("click", onClick, opts);
        window.removeEventListener("keydown", onKey, opts);
        window.removeEventListener("scroll", onScroll, true);
        host.remove();
      },
    };
    return true;
  }

  function stopPicker() {
    if (picker) picker.destroy();
    picker = null;
  }

  /* ---------- Messages ---------- */

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string") return false;
    if (msg.type === "ab-pick-start") {
      sendResponse({ ok: startPicker() });
      return false;
    }
    if (msg.type === "ab-refresh") {
      reset();
      start();
      return false;
    }
    if (msg.type === "ab-unpicked") {
      // Inline display:none set by the picker for instant feedback is undone by a reload only;
      // the fallback <style> (when insertCSS failed) is rebuilt from scratch.
      if (styleEl) {
        reset();
        start();
      }
      return false;
    }
    return false;
  });

  start();
})();
