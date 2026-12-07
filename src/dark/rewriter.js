/* Twilight — rewrites stylesheets and inline styles into palette overrides. */
(function (g) {
  "use strict";
  if (g.TwilightRewriter) return;
  const C = g.TwilightColor;

  const ROLE = {
    "background-color": "bg",
    "background-image": "bgimg",
    color: "text",
    "caret-color": "text",
    "text-decoration-color": "text",
    "text-emphasis-color": "text",
    "-webkit-text-fill-color": "text",
    "-webkit-text-stroke-color": "text",
    "border-top-color": "border",
    "border-right-color": "border",
    "border-bottom-color": "border",
    "border-left-color": "border",
    "border-block-start-color": "border",
    "border-block-end-color": "border",
    "border-inline-start-color": "border",
    "border-inline-end-color": "border",
    "outline-color": "border",
    "column-rule-color": "border",
    fill: "svg",
    stroke: "svg",
  };

  /* ---------- Custom property registry ----------
   * Design systems chain variables: `--text-default: var(--gray-500)` and `--gray-500: #000`.
   * The palette color alone has no role (the same #000 is text AND dark background), so each
   * reference is resolved to its final color and mapped with the role of the variable or
   * property that uses it. */
  const vars = new Map(); // name -> raw value as written by the site
  const looked = new Set(); // names resolveVar was asked for
  let varsVersion = 0;
  const VAR_ONLY = /^\s*var\(\s*(--[\w-]+)\s*(?:,\s*([^]*))?\)\s*$/;

  function registerVar(name, value) {
    const v = (value || "").trim();
    if (!v) return;
    if (vars.get(name) !== v) {
      vars.set(name, v);
      // Only a name some var() already looked up can change earlier results: frameworks
      // (Tailwind --tw-*, CSS-in-JS) redefine many unused names, which must not force a full pass.
      if (looked.has(name)) varsVersion++;
      if (v.includes("var(")) noteUsage(v, null, name);
    }
  }

  /* ---------- Variable usage ----------
   * Hashed names (YouTube: --t3e41d7b17b187f69) say nothing about the role, and lightness
   * alone is wrong for a dark site (#0f0f0f background read as text). Record where each
   * variable is used: `background: var(--x)` makes --x a background. */
  const usage = new Map(); // var name -> { bg, text, border, svg } counts
  const usedBy = new Map(); // var name -> Set of vars whose value references it
  const VAR_REF = /var\(\s*(--[\w-]+)/g;
  const USAGE_ROLE = { bg: "bg", bgimg: "bg", text: "text", border: "border", svg: "svg" };

  function propUsageRole(prop) {
    const r = ROLE[prop];
    if (r) return USAGE_ROLE[r];
    if (prop.startsWith("background")) return "bg";
    if (prop.startsWith("border") || prop.startsWith("outline") || prop === "column-rule") return "border";
    return null;
  }

  /** role: usage role of the property; from: the variable whose value holds the references. */
  function noteUsage(value, role, from) {
    VAR_REF.lastIndex = 0;
    let m;
    while ((m = VAR_REF.exec(value))) {
      const name = m[1];
      if (from) {
        let set = usedBy.get(name);
        if (!set) usedBy.set(name, (set = new Set()));
        set.add(from);
      } else if (role) {
        let u = usage.get(name);
        if (!u) {
          usage.set(name, (u = { bg: 0, text: 0, border: 0, svg: 0 }));
          if (vars.has(name)) varsVersion++; // its definition was mapped without this hint
        }
        u[role]++;
      }
    }
  }

  /** Dominant usage role of a variable, following the variables that reference it. */
  function usageRole(name, depth = 0) {
    const u = usage.get(name);
    if (u) {
      let best = null;
      for (const k in u) if (u[k] && (!best || u[k] > u[best])) best = k;
      if (best) return best;
    }
    if (depth > 4) return null;
    const refs = usedBy.get(name);
    if (refs) {
      for (const r of refs) {
        const role = usageRole(r, depth + 1);
        if (role) return role;
      }
    }
    return null;
  }

  /** Follow var() references to a concrete value; null when it cannot be resolved. */
  function resolveVar(value, depth = 0) {
    const m = VAR_ONLY.exec(value);
    if (!m) return value;
    if (depth > 8) return null;
    looked.add(m[1]);
    const v = vars.get(m[1]);
    if (v !== undefined) return resolveVar(v, depth + 1);
    return m[2] !== undefined ? resolveVar(m[2], depth + 1) : null;
  }

  function mapDecl(prop, value) {
    const role = ROLE[prop] || (prop.startsWith("--") ? "var" : null);
    if (!role || !value) return null;
    if (VAR_ONLY.test(value)) {
      value = resolveVar(value);
      if (!value) return null;
    }
    if (role === "var") return C.mapVar(prop, value, usageRole(prop));
    if (role === "bgimg") return /gradient/i.test(value) ? C.mapValue(value, "bg") : null;
    return C.mapValue(value, role);
  }

  /** Rewrites the fallback colors of var() in a value: "var(--a, #fff) url(x)" -> "var(--a, <dark>) url(x)".
   *  Returns null when nothing changed. Nested fallbacks (var(--a, var(--b, #fff))) included. */
  function mapFallbacks(value, role, exprs) {
    let changed = false;
    let nest = 0; // only top-level var() expressions are reported in exprs
    const walk = (s) => {
      let out = "";
      let i = 0;
      for (;;) {
        const at = s.indexOf("var(", i);
        if (at < 0) return out + s.slice(i);
        // find the matching ")" and the first top-level comma
        let depth = 0, comma = -1, end = -1;
        for (let k = at + 3; k < s.length; k++) {
          const ch = s[k];
          if (ch === "(") depth++;
          else if (ch === ")") {
            depth--;
            if (depth === 0) { end = k; break; }
          } else if (ch === "," && depth === 1 && comma < 0) comma = k;
        }
        if (end < 0) return out + s.slice(i); // unbalanced: leave as is
        out += s.slice(i, at);
        if (comma < 0) out += s.slice(at, end + 1);
        else {
          const fb = s.slice(comma + 1, end);
          nest++;
          let nf = fb.includes("var(") ? walk(fb) : C.mapValue(fb.trim(), role);
          nest--;
          if (nf && nf !== fb.trim()) changed = true;
          else nf = fb;
          const expr = s.slice(at, comma + 1) + nf + ")";
          if (exprs && !nest && nf !== fb) exprs.push({ name: s.slice(at + 4, comma).trim(), expr });
          out += expr;
        }
        i = end + 1;
      }
    };
    const res = walk(value);
    return changed ? res : null;
  }

  /** Index of the ")" closing the "(" at index open. */
  function matchParen(s, open) {
    let d = 0;
    for (let k = open; k < s.length; k++) {
      if (s[k] === "(") d++;
      else if (s[k] === ")" && --d === 0) return k;
    }
    return -1;
  }
  /** A variable never defined in the page, or defined as a color (through var() chains). */
  function varIsColor(name) {
    if (!vars.has(name)) return true;
    const v = resolveVar(vars.get(name));
    return !!v && !!C.parseColor(v.trim());
  }

  /** Declarations block ("prop:value;") holding only the rewritten color properties. */
  function processStyle(style) {
    let out = "";
    let shorthands = null;
    for (let i = 0; i < style.length; i++) {
      const p = style[i];
      const v = style.getPropertyValue(p);
      if (p.startsWith("--")) registerVar(p, v);
      else if (v) {
        if (v.includes("var(")) noteUsage(v, propUsageRole(p));
      } else {
        // Longhand of a shorthand holding var(): only the shorthand has the text.
        const sh = p.startsWith("background") ? "background" : p.startsWith("border") ? "border" : p.startsWith("outline") ? "outline" : null;
        if (sh && !(shorthands || (shorthands = new Set())).has(sh)) {
          shorthands.add(sh);
          const sv = style.getPropertyValue(sh) || (sh === "border" ? style.getPropertyValue("border-color") : "");
          if (sv && sv.includes("var(")) {
            const role = sh === "background" ? "bg" : "border";
            noteUsage(sv, role);
            // `background: var(--x, #fff)`: the variable's definition is rewritten where it is
            // declared; the fallback color (used when --x is undefined here) is rewritten now.
            const exprs = [];
            mapFallbacks(sv, role, exprs);
            const e = exprs[0];
            // background: only "background: var(...)" alone (else the var may hold an image);
            // and the variable, if defined anywhere, must be a color, or *-color would be invalid.
            if (e && (sh !== "background" || /^var\(/.test(sv.trim()) && matchParen(sv.trim(), 3) === sv.trim().length - 1) && varIsColor(e.name)) {
              const longhand = sh === "background" ? "background-color" : sh + "-color";
              const pri = style.getPropertyPriority(sh) || style.getPropertyPriority(p) ? " !important" : "";
              out += `${longhand}:${e.expr}${pri};`;
            }
          }
        }
      }
      const nv = mapDecl(p, v);
      if (nv !== null) out += `${p}:${nv}${style.getPropertyPriority(p) ? " !important" : ""};`;
    }
    return out;
  }

  /**
   * Walk a CSSRuleList. onImport(url) is called for @import sheets that cannot be read.
   * Uses rule.type and feature checks (not instanceof) so it works through Firefox Xray wrappers.
   */
  function processRules(rules, onImport) {
    let out = "";
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      try {
        out += processRule(rule, onImport);
      } catch (e) {
        /* skip broken rule */
      }
    }
    return out;
  }

  function processRule(rule, onImport) {
    switch (rule.type) {
      case 1: { // style rule (may contain nested rules)
        const decls = processStyle(rule.style);
        const nested = rule.cssRules && rule.cssRules.length ? processRules(rule.cssRules, onImport) : "";
        return decls || nested ? `${rule.selectorText}{${decls}${nested}}` : "";
      }
      case 3: { // @import
        let sub = null;
        try {
          sub = rule.styleSheet && rule.styleSheet.cssRules;
        } catch (e) {}
        if (sub) return wrapMedia(processRules(sub, onImport), rule.media && rule.media.mediaText);
        if (rule.href && onImport) onImport(new URL(rule.href, rule.parentStyleSheet.href || location.href).href);
        return "";
      }
      case 4: { // @media
        const inner = processRules(rule.cssRules, onImport);
        return inner ? `@media ${rule.media.mediaText}{${inner}}` : "";
      }
      case 12: { // @supports
        const inner = processRules(rule.cssRules, onImport);
        return inner ? `@supports ${rule.conditionText}{${inner}}` : "";
      }
      case 5: // @font-face
      case 6: // @page
      case 7: // @keyframes
      case 8: // keyframe
        return "";
      default: {
        // Newer rule kinds (@layer, @container, @scope, @starting-style, nested declarations)
        // report type 0 or a browser-specific value: detect them by shape.
        if (rule.style && !("selectorText" in rule) && !rule.cssRules) return processStyle(rule.style); // nested declarations
        if (!rule.cssRules) return "";
        const inner = processRules(rule.cssRules, onImport);
        if (!inner) return "";
        if ("name" in rule && !("conditionText" in rule) && !("containerName" in rule)) return inner; // @layer block: flatten
        if ("containerName" in rule && "conditionText" in rule) {
          return `@container ${rule.containerName ? rule.containerName + " " : ""}${rule.conditionText}{${inner}}`;
        }
        const text = rule.cssText;
        const header = text.slice(0, text.indexOf("{"));
        return header.startsWith("@") ? `${header}{${inner}}` : "";
      }
    }
  }

  function wrapMedia(css, media) {
    if (!css) return "";
    return media && media !== "all" ? `@media ${media}{${css}}` : css;
  }

  /* ---------- Inline styles and presentation attributes ---------- */

  const inlineState = new WeakMap(); // el -> Map(prop -> [origValue, origPriority])
  const INLINE_SELECTOR = "[style],[bgcolor],font[color],svg [fill],svg [stroke]";

  function remember(map, el, prop) {
    if (!map.has(prop)) map.set(prop, [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]);
  }

  function processInline(el) {
    const st = el.style;
    if (!st) return;
    let map = inlineState.get(el);
    const changes = [];

    // Forget originals the site has since replaced or removed: restoring them on disable
    // would bring back stale values. What is left in the map is exactly what we wrote.
    // (Per element and property: comparing with every color the engine ever produced
    // would skip site colors that happen to be equal, e.g. a #555 input text.)
    if (map) {
      for (const [p, entry] of [...map]) {
        if (entry[2] !== st.getPropertyValue(p)) map.delete(p);
      }
    }

    for (let i = 0; i < st.length; i++) {
      const p = st[i];
      if (map && map.has(p)) continue; // our own value
      const v = st.getPropertyValue(p);
      if (p.startsWith("--")) registerVar(p, v);
      else if (v.includes("var(")) noteUsage(v, propUsageRole(p));
      const nv = mapDecl(p, v);
      if (nv !== null) {
        map = map || new Map();
        const pri = st.getPropertyPriority(p);
        map.set(p, [v, pri]); // site value (new or updated)
        changes.push([p, nv, pri]); // keep the site's priority: same cascade outcome
      }
    }

    const bgAttr = el.getAttribute("bgcolor");
    if (bgAttr && !st.backgroundColor) {
      const nv = C.mapValue(bgAttr, "bg");
      if (nv) {
        map = map || new Map();
        remember(map, el, "background-color");
        changes.push(["background-color", nv, ""]);
      }
    }

    if (el.localName === "font") {
      const colorAttr = el.getAttribute("color");
      if (colorAttr && !st.color) {
        const nv = C.mapValue(colorAttr, "text");
        if (nv) {
          map = map || new Map();
          remember(map, el, "color");
          changes.push(["color", nv, ""]);
        }
      }
    }

    if (el.namespaceURI === "http://www.w3.org/2000/svg") {
      for (const attr of ["fill", "stroke"]) {
        const a = el.getAttribute(attr);
        if (!a || st.getPropertyValue(attr)) continue;
        const orig = C.parseColor(a);
        const nv = orig && C.mapValue(a, "svg");
        if (!nv) continue;
        // Only when no stylesheet overrides the attribute.
        const pre = precomputed && precomputed.get(el);
        const computed = C.parseColor(pre ? pre[attr] : getComputedStyle(el)[attr]);
        if (!computed || computed.r !== orig.r || computed.g !== orig.g || computed.b !== orig.b) continue;
        map = map || new Map();
        remember(map, el, attr);
        changes.push([attr, nv, ""]);
      }
    }

    if (!changes.length) return;
    inlineState.set(el, map);
    for (const [p, v, pri] of changes) {
      st.setProperty(p, v, pri);
      map.get(p)[2] = st.getPropertyValue(p); // as serialized by the browser
    }
  }

  /** True when the inline value of prop on el was written by Twilight. */
  function wroteInline(el, prop) {
    const map = inlineState.get(el);
    const entry = map && map.get(prop);
    return !!entry && entry[2] === el.style.getPropertyValue(prop);
  }

  // Computed fill/stroke read for a whole subtree before any write: reading after each
  // setProperty would force one style recalc per SVG node.
  let precomputed = null;
  const SVG_NS = "http://www.w3.org/2000/svg";

  function processInlineTree(root) {
    if (root.nodeType !== 1 && root.nodeType !== 11) return; // element or shadow root
    const list = [...root.querySelectorAll(INLINE_SELECTOR)];
    if (root.nodeType === 1 && root.matches(INLINE_SELECTOR)) list.unshift(root);
    precomputed = new Map();
    for (const el of list) {
      if (el.namespaceURI === SVG_NS && (el.hasAttribute("fill") || el.hasAttribute("stroke"))) {
        const cs = getComputedStyle(el);
        precomputed.set(el, { fill: cs.fill, stroke: cs.stroke });
      }
    }
    try {
      for (const el of list) processInline(el);
    } finally {
      precomputed = null;
    }
  }

  function restoreInline(el) {
    const map = inlineState.get(el);
    if (!map) return;
    for (const [p, [v, pri]] of map) {
      if (v) el.style.setProperty(p, v, pri);
      else el.style.removeProperty(p);
    }
    if (el.getAttribute("style") === "") el.removeAttribute("style");
    inlineState.delete(el);
  }

  function restoreAllInline(extraRoots) {
    for (const root of [document, ...(extraRoots || [])]) {
      const list = root.querySelectorAll("[style]");
      for (let i = 0; i < list.length; i++) restoreInline(list[i]);
    }
  }

  g.TwilightRewriter = {
    processRules,
    processStyle,
    wrapMedia,
    processInline,
    processInlineTree,
    restoreInline,
    restoreAllInline,
    wroteInline,
    get varsVersion() {
      return varsVersion;
    },
  };
})(globalThis);
