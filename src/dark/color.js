/* Twilight — color parsing and palette mapping.
 * Palette: #191919 page, #1F1F1F surface, #303030 border/raised, #EFEFEF text, #7D7D7D muted. */
(function (g) {
  "use strict";
  if (g.TwilightColor) return;

  const NAMED = {};
  (
    "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 " +
    "black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 " +
    "chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff " +
    "darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 " +
    "darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 " +
    "darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f " +
    "darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 " +
    "dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc " +
    "ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 " +
    "honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa " +
    "lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff " +
    "lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 " +
    "lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 " +
    "lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 " +
    "mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 " +
    "mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 " +
    "midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 " +
    "oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa " +
    "palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f " +
    "pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f " +
    "royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee " +
    "sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa " +
    "springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 " +
    "violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32 " +
    "canvas ffffff canvastext 000000 buttonface efefef buttontext 000000 field ffffff fieldtext 000000"
  )
    .split(" ")
    .forEach((v, i, a) => {
      if (i % 2 === 0) NAMED[v] = a[i + 1];
    });

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * clamp(t, 0, 1);

  function fromHex(h) {
    h = h.replace("#", "");
    if (!/^[0-9a-f]+$/i.test(h)) return null;
    if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
    };
  }

  function num(s, max) {
    if (s === "none") return 0;
    return s.endsWith("%") ? (parseFloat(s) / 100) * max : parseFloat(s);
  }

  function hue(s) {
    if (s === "none") return 0;
    const v = parseFloat(s);
    if (s.endsWith("turn")) return v * 360;
    if (s.endsWith("rad")) return (v * 180) / Math.PI;
    if (s.endsWith("grad")) return v * 0.9;
    return v;
  }

  /** Parse a CSS color into {r,g,b,a} (0-255, alpha 0-1). null if unknown or non-color. */
  function parseColor(str) {
    if (!str) return null;
    const s = str.trim().toLowerCase();
    if (s[0] === "#") return fromHex(s);
    const m = /^(rgba?|hsla?)\(([^()]*)\)$/.exec(s);
    if (m) {
      const p = m[2].split(/[\s,/]+/).filter(Boolean);
      if (p.length < 3) return null;
      const a = p[3] !== undefined ? clamp(num(p[3], 1), 0, 1) : 1;
      let c;
      if (m[1][0] === "r") {
        c = { r: num(p[0], 255), g: num(p[1], 255), b: num(p[2], 255), a };
      } else {
        c = hslToRgb(hue(p[0]), num(p[1], 1), num(p[2], 1));
        c.a = a;
      }
      if ([c.r, c.g, c.b, c.a].some(Number.isNaN)) return null;
      c.r = clamp(Math.round(c.r), 0, 255);
      c.g = clamp(Math.round(c.g), 0, 255);
      c.b = clamp(Math.round(c.b), 0, 255);
      return c;
    }
    if (NAMED[s]) return fromHex(NAMED[s]);
    return null;
  }

  function rgbToHsl({ r, g, b }) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
    }
    return { h, s, l };
  }

  function hslToRgb(h, s, l) {
    h = (((h % 360) + 360) % 360) / 360;
    s = clamp(s, 0, 1); l = clamp(l, 0, 1);
    if (s === 0) {
      const v = l * 255;
      return { r: v, g: v, b: v };
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return { r: f(h + 1 / 3) * 255, g: f(h) * 255, b: f(h - 1 / 3) * 255 };
  }

  function gray(v, a) {
    v = Math.round(v);
    return { r: v, g: v, b: v, a };
  }

  function hsl(h, s, l, a) {
    const c = hslToRgb(h, s, l);
    return { r: Math.round(c.r), g: Math.round(c.g), b: Math.round(c.b), a };
  }

  /* Chroma (0-1) decides whether a color carries a hue worth keeping. */
  const isColorful = (s, l, min = 0.12) => s * (1 - Math.abs(2 * l - 1)) > min;

  /* Backgrounds: light -> #191919 / #1F1F1F, mid -> up to #303030. */
  function mapBg(c) {
    const { h, s, l } = rgbToHsl(c);
    if (c.a < 0.9 && l < 0.15) return c; // dark overlays / backdrops stay as they are
    if (isColorful(s, l, 0.06)) {
      const nl = clamp(0.14 + (1 - l) * 0.3, 0.14, 0.32);
      return hsl(h, l > 0.85 ? Math.min(s, 0.35) : Math.min(s, 0.7), nl, c.a);
    }
    let v;
    if (l >= 0.95) v = 0x19;
    else if (l >= 0.85) v = 0x1f;
    else if (l >= 0.5) v = lerp(0x1f, 0x30, (0.85 - l) / 0.35);
    else v = lerp(0x30, 0x22, (0.5 - l) / 0.5);
    return gray(v, c.a);
  }

  /* Text: dark -> #EFEFEF, mid gray -> toward #7D7D7D, colorful -> same hue, lighter. */
  function mapText(c) {
    const { h, s, l } = rgbToHsl(c);
    if (isColorful(s, l)) {
      return hsl(h, Math.min(s, 0.85), clamp(Math.max(l, 0.65), 0.65, 0.82), c.a);
    }
    let v;
    if (l <= 0.25 || l > 0.75) v = 0xef;
    else v = lerp(0xef, 0x7d, (l - 0.25) / 0.5);
    return gray(v, c.a);
  }

  /* Borders: grays -> #303030 band, colorful -> same hue, medium. */
  function mapBorder(c) {
    const { h, s, l } = rgbToHsl(c);
    if (isColorful(s, l)) return hsl(h, Math.min(s, 0.6), 0.45, c.a);
    const v = l > 0.6 ? 0x30 : lerp(0x30, 0x55, (0.6 - l) / 0.6);
    return gray(v, c.a);
  }

  /* SVG fill/stroke: only flip near-white and near-black, keep real colors. */
  function mapSvg(c) {
    const { s, l } = rgbToHsl(c);
    if (s > 0.25) return c;
    if (l > 0.85) return mapBg(c);
    if (l < 0.25) return mapText(c);
    return c;
  }

  const MAPPERS = { bg: mapBg, text: mapText, border: mapBorder, svg: mapSvg };

  const OURS = new Set();

  /** Remember a value this engine produced, so it is never mapped a second time. */
  function mark(out) {
    OURS.add(String(out).replace(/\s/g, "").toLowerCase());
    if (OURS.size > 50000) OURS.clear();
    return out;
  }

  function format(c) {
    const r = Math.round(c.r), gg = Math.round(c.g), b = Math.round(c.b);
    return mark(c.a >= 1 ? `rgb(${r}, ${gg}, ${b})` : `rgba(${r}, ${gg}, ${b}, ${+c.a.toFixed(3)})`);
  }

  /** True if the value is one this engine produced (prevents double mapping). */
  function isOurs(value) {
    return OURS.has(String(value).replace(/\s/g, "").toLowerCase());
  }

  function mapColor(c, role) {
    return (MAPPERS[role] || mapBg)(c);
  }

  const TOKEN = /#[0-9a-fA-F]{3,8}\b|(?:rgba?|hsla?)\([^()]*\)|\b[a-zA-Z]+\b/g;
  const UNSUPPORTED = /var\(|url\(|color-mix|light-dark|oklch|oklab|\blab\(|\blch\(|\bcolor\(|attr\(|env\(/i;
  const memo = new Map();

  /** Map every color found in a CSS value. Returns the new value, or null when nothing changed. */
  function mapValue(value, role) {
    if (!value) return null;
    const key = role + "|" + value;
    if (memo.has(key)) return memo.get(key);
    let result = null;
    // Pure: callers skip values they wrote themselves (rewriter keeps track per element).
    if (!UNSUPPORTED.test(value)) {
      let changed = false;
      const out = value.replace(TOKEN, (t) => {
        if (/^[a-z]+$/i.test(t) && !NAMED[t.toLowerCase()]) return t;
        const c = parseColor(t);
        if (!c) return t;
        changed = true;
        return format(mapColor(c, role));
      });
      if (changed) result = mark(out);
    }
    if (memo.size > 20000) memo.clear();
    memo.set(key, result);
    return result;
  }

  /* Custom properties: guess the role from the name, else from the lightness. */
  function varRole(name, c, hint) {
    const n = name.toLowerCase();
    if (/border|divider|outline|stroke|separator|rule|line/.test(n)) return "border";
    if (/(^|[-_])(text|fg|foreground|font|ink|heading|title|link|icon|placeholder)/.test(n)) return "text";
    if (/(^|[-_])(bg|background|surface|canvas|backdrop|fill|card|panel|paper|layer|body|overlay|elevation)/.test(n)) return "bg";
    if (hint) return hint; // how the page uses the variable (background, color…)
    return rgbToHsl(c).l > 0.5 ? "bg" : "text";
  }

  const TRIPLET = /^\s*(\d{1,3})(\s*,\s*|\s+)(\d{1,3})\2(\d{1,3})\s*$/;
  const HSL_TRIPLET = /^\s*(-?[\d.]+)(deg)?\s+([\d.]+)%\s+([\d.]+)%\s*$/;

  /** Map a custom property value (single color, "r g b" or "h s% l%" triplet). null when not a color. */
  function mapVar(name, value, hint) {
    if (!value) return null;
    const v = value.trim();
    let m;
    if ((m = TRIPLET.exec(v))) {
      const c = { r: +m[1], g: +m[3], b: +m[4], a: 1 };
      if (c.r > 255 || c.g > 255 || c.b > 255) return null;
      const o = mapColor(c, varRole(name, c, hint));
      return mark([o.r, o.g, o.b].map(Math.round).join(m[2]));
    }
    if ((m = HSL_TRIPLET.exec(v))) {
      const c = hslToRgb(+m[1], +m[3] / 100, +m[4] / 100);
      c.a = 1;
      const o = rgbToHsl(mapColor(c, varRole(name, c, hint)));
      return mark(`${Math.round(o.h)}${m[2] || ""} ${Math.round(o.s * 1000) / 10}% ${Math.round(o.l * 1000) / 10}%`);
    }
    const c = parseColor(v);
    if (!c) return null;
    return format(mapColor(c, varRole(name, c, hint)));
  }

  function luminance(c) {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  }

  g.TwilightColor = { parseColor, rgbToHsl, mapColor, mapValue, mapVar, isOurs, luminance, format };
})(globalThis);
