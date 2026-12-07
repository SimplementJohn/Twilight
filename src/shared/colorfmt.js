/* Twilight — colour formats for the picker (popup only, no dependencies, Node-testable).
 * HEX / RGB / HSL / OKLCH strings, WCAG contrast ratio, dominant colours of an RGBA buffer. */
(function (g) {
  "use strict";
  if (g.TwilightColorFmt) return;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const round = (v, d = 0) => {
    const f = 10 ** d;
    const r = Math.round(v * f) / f;
    return Object.is(r, -0) ? 0 : r;
  };

  /** "#RGB" / "#RRGGBB" -> {r, g, b} (0-255), or null. */
  function hexToRgb(hex) {
    let h = String(hex || "").trim().replace(/^#/, "");
    if (/^[0-9a-f]{3}$/i.test(h)) h = h.replace(/./g, "$&$&");
    if (!/^[0-9a-f]{6}$/i.test(h)) return null;
    const n = parseInt(h, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  const toHex = ({ r, g, b }) =>
    "#" + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("").toUpperCase();

  function rgbToHsl({ r, g, b }) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (!d) return { h: 0, s: 0, l };
    const s = d / (1 - Math.abs(2 * l - 1));
    let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
    return { h, s, l };
  }

  const lin = (c) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };

  /** sRGB -> OKLab (Björn Ottosson). */
  function rgbToOklab({ r, g, b }) {
    const R = lin(r);
    const G = lin(g);
    const B = lin(b);
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    return {
      L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    };
  }

  function rgbToOklch(rgb) {
    const { L, a, b } = rgbToOklab(rgb);
    const C = Math.hypot(a, b);
    let H = (Math.atan2(b, a) * 180) / Math.PI;
    if (H < 0) H += 360;
    return { L, C, H: C < 0.0005 ? 0 : H };
  }

  /** Every format of a hex colour, as valid CSS. */
  function formats(hex) {
    const rgb = hexToRgb(hex);
    if (!rgb) return null;
    const hsl = rgbToHsl(rgb);
    const ok = rgbToOklch(rgb);
    return {
      hex: toHex(rgb),
      rgb: `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`,
      hsl: `hsl(${round(hsl.h)}, ${round(hsl.s * 100)}%, ${round(hsl.l * 100)}%)`,
      oklch: `oklch(${round(ok.L * 100, 1)}% ${round(ok.C, 3)} ${round(ok.H, 1)})`,
    };
  }

  /** WCAG 2 relative luminance. */
  function luminance({ r, g, b }) {
    const f = (c) => {
      c /= 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  }

  /** WCAG contrast ratio of two hex colours (1-21), or null. */
  function contrast(hexA, hexB) {
    const a = hexToRgb(hexA);
    const b = hexToRgb(hexB);
    if (!a || !b) return null;
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }

  /** WCAG levels reached by a ratio. */
  const levels = (ratio) => ({ aa: ratio >= 4.5, aaa: ratio >= 7, large: ratio >= 3 });

  /**
   * Dominant colours of an RGBA buffer (canvas getImageData().data): 5-bit-per-channel histogram,
   * buckets visited by population, a colour too close to one already kept (OKLab distance < minDist)
   * adds its weight to it. Greys and whites count like any other colour. Returns up to n hex strings,
   * heaviest first.
   */
  function palette(px, n = 6, minDist = 0.08) {
    const buckets = new Map();
    for (let i = 0; i + 3 < px.length; i += 4) {
      if (px[i + 3] < 128) continue;
      const key = ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3);
      let bk = buckets.get(key);
      if (!bk) buckets.set(key, (bk = { n: 0, r: 0, g: 0, b: 0 }));
      bk.n++;
      bk.r += px[i];
      bk.g += px[i + 1];
      bk.b += px[i + 2];
    }
    const sorted = [...buckets.values()].sort((a, b) => b.n - a.n).slice(0, 400);
    const kept = [];
    for (const bk of sorted) {
      const rgb = { r: bk.r / bk.n, g: bk.g / bk.n, b: bk.b / bk.n };
      const lab = rgbToOklab(rgb);
      let near = null;
      let best = Infinity;
      for (const k of kept) {
        const d = Math.hypot(k.lab.L - lab.L, k.lab.a - lab.a, k.lab.b - lab.b);
        if (d < best) [best, near] = [d, k];
      }
      if (near && best < minDist) near.w += bk.n;
      else kept.push({ rgb, lab, w: bk.n });
    }
    return kept
      .sort((a, b) => b.w - a.w)
      .slice(0, n)
      .map((k) => toHex(k.rgb));
  }

  g.TwilightColorFmt = { hexToRgb, toHex, rgbToHsl, rgbToOklab, rgbToOklch, formats, luminance, contrast, levels, palette };
})(globalThis);
