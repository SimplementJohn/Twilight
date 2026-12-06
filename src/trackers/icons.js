/* Twilight — tracker blocker icons (inline SVG, 24x24, stroke="currentColor"). */
(function (g) {
  "use strict";
  if (g.TwilightTrackerIcons) return;
  const svg = (body) =>
    '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + "</svg>";
  g.TwilightTrackerIcons = {
    // Eye crossed out: the tab icon.
    tab: svg(
      '<path d="M3 12s3.2-6 9-6c1.6 0 3 .45 4.2 1.1M21 12s-3.2 6-9 6c-1.6 0-3-.45-4.2-1.1"/>' +
      '<path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="M4 20 20 4"/>'
    ),
    // State glyphs for the 3-state control.
    block: svg('<circle cx="12" cy="12" r="8"/><path d="m6.5 6.5 11 11"/>'),
    cookieblock: svg(
      '<path d="M20 12.5A8 8 0 1 1 11.5 4a3 3 0 0 0 3.5 3.5 3 3 0 0 0 5 5z"/>' +
      '<path d="M8.5 11.5h.01M11 15.5h.01M15 14.5h.01"/>'
    ),
    allow: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
    // Radar: empty state / "apprentissage".
    radar: svg(
      '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/>' +
      '<path d="M12 12 18 6"/><circle cx="12" cy="12" r=".6" fill="currentColor"/>'
    ),
  };
})(globalThis);
