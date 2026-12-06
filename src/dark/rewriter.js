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
  let varsVersion = 0;
  const VAR_ONLY = /^\s*var\(\s*(--[\w-]+)\s*(?:,\s*([^]*))?\)\s*$/;

  function registerVar(name, value) {
    const v = (value || "").trim();
    if (!v || C.isOurs(v)) return;
    if (vars.get(name) !== v) {
      vars.set(name, v);
      varsVersion++;
    }
  }

  /** Follow var() references to a concrete value; null when it cannot be resolved. */
  function resolveVar(value, depth = 0) {
    const m = VAR_ONLY.exec(value);
    if (!m) return value;
    if (depth > 8) return null;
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
    if (role === "var") return C.mapVar(prop, value);
    if (role === "bgimg") return /gradient/i.test(value) ? C.mapValue(value, "bg") : null;
    return C.mapValue(value, role);
  }

  /** Declarations block ("prop:value;") holding only the rewritten color properties. */
  function processStyle(style) {
    let out = "";
    for (let i = 0; i < style.length; i++) {
      const p = style[i];
      const v = style.getPropertyValue(p);
      if (p.startsWith("--")) registerVar(p, v);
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

    // Forget originals the site has since replaced (unmapped value) or removed:
    // restoring them on disable would bring back stale values.
    if (map) {
      for (const p of [...map.keys()]) {
        if (!C.isOurs(st.getPropertyValue(p))) map.delete(p);
      }
    }

    for (let i = 0; i < st.length; i++) {
      const p = st[i];
      const v = st.getPropertyValue(p);
      if (C.isOurs(v)) continue;
      if (p.startsWith("--")) registerVar(p, v);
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
        const computed = C.parseColor(getComputedStyle(el)[attr]);
        if (!computed || computed.r !== orig.r || computed.g !== orig.g || computed.b !== orig.b) continue;
        map = map || new Map();
        remember(map, el, attr);
        changes.push([attr, nv, ""]);
      }
    }

    if (!changes.length) return;
    inlineState.set(el, map);
    for (const [p, v, pri] of changes) st.setProperty(p, v, pri);
  }

  function processInlineTree(root) {
    if (root.nodeType !== 1) return;
    if (root.matches(INLINE_SELECTOR)) processInline(root);
    const list = root.querySelectorAll(INLINE_SELECTOR);
    for (let i = 0; i < list.length; i++) processInline(list[i]);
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

  function restoreAllInline() {
    const list = document.querySelectorAll("[style]");
    for (let i = 0; i < list.length; i++) restoreInline(list[i]);
  }

  g.TwilightRewriter = {
    processRules,
    processStyle,
    wrapMedia,
    processInline,
    processInlineTree,
    restoreInline,
    restoreAllInline,
    get varsVersion() {
      return varsVersion;
    },
  };
})(globalThis);
