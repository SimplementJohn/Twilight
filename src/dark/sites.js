/* Twilight — per-site fixes for the dark theme.
 * Filled from the reports saved with "Signaler ce site" (Downloads/Twilight-rapports/).
 * Prefer fixing the generic engine (color.js / rewriter.js); add an entry here only for
 * what is specific to one site.
 *
 * Key: hostname without "www." (also applies to its subdomains).
 * Fields:
 *   css:  extra CSS appended after the generated overrides (use !important when needed)
 *   off:  true to never apply the theme on this site (same as excluding it)
 *   note: why the fix exists (report folder, date)
 *
 * Example:
 *   "example.com": {
 *     css: ".header{background:#1F1F1F !important}",
 *     note: "2026-12-06 — header stayed white (Twilight-rapports/example.com_2026-12-06_21-40)",
 *   },
 */
(function (g) {
  "use strict";
  if (g.TwilightSites) return;

  const SITES = {};

  function forHost(host) {
    if (!host) return null;
    for (const [key, fix] of Object.entries(SITES)) {
      if (host === key || host.endsWith("." + key)) return fix;
    }
    return null;
  }

  g.TwilightSites = { SITES, forHost };
})(globalThis);
