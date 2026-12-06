/* Twilight — cookie icons for the popup (24x24, currentColor). Same drawing as
 * assets/cookie-on.svg / cookie-off.svg. Size them with CSS (15 px tab, 20 px hero). */
(function (g) {
  "use strict";
  if (g.TwilightCookieIcons) return;

  const BODY = '<path d="M14.3 3.3A9 9 0 1 0 20.7 9.7A3.4 3.4 0 0 1 17.1 6.9A3.4 3.4 0 0 1 14.3 3.3Z"/>';
  const CHIPS =
    '<g fill="currentColor" stroke="none"><circle cx="7" cy="12.2" r="1.4"/><circle cx="10.4" cy="16.6" r="1.4"/>' +
    '<circle cx="11.6" cy="7.4" r="1.4"/><circle cx="16.6" cy="13.4" r="1.4"/></g>';
  const OPEN =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';

  g.TwilightCookieIcons = {
    on: OPEN + BODY + CHIPS + "</svg>",
    // The bar gets a transparent gap (mask), so it reads on any background.
    off:
      OPEN +
      '<mask id="tw-ck-gap"><rect width="24" height="24" fill="#fff" stroke="none"/>' +
      '<path d="M3 3L21 21" stroke="#000" stroke-width="5"/></mask>' +
      '<g mask="url(#tw-ck-gap)">' + BODY + CHIPS + "</g>" +
      '<path d="M3 3L21 21"/></svg>',
  };
})(globalThis);
