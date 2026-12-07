/* Twilight — Liens propres : pure URL cleaner + DNR rule builder.
 * No DOM, no chrome.*: shared by the content script, the background and Node tests.
 * Needs src/linkclean/params.js loaded first. */
(function (g) {
  "use strict";
  if (g.TwilightLinkCleaner) return;

  const P = g.TwilightLinkParams;

  const RULE_FIRST = 3000; // dynamic rules 3000-3084 (navigation cleaning), 3085-3089 (AMP)
  const RULE_LAST_DYNAMIC = 3089;
  const RULE_LAST_CLEAN = 3084;
  const AMP_FIRST = 3085;
  const AMP_PRIORITY = 1550000; // above the cleaning rules (only one redirect applies), below "once"
  /* Google AMP viewer and AMP cache URLs -> the publisher's page (DNR regexSubstitution).
   * The redirect is a new request: the cleaning rules apply to it in turn. */
  const AMP_RULES = [
    { regex: "^https://www\\.google\\.[a-z.]+/amp/s/(.+)$", sub: "https://\\1" },
    { regex: "^https://[a-z0-9-]+\\.cdn\\.ampproject\\.org/[cv]/s/(.+)$", sub: "https://\\1" },
  ];
  const SESSION_FIRST = 3090; // session rules 3090-3099 ("recharger sans nettoyage")
  const SESSION_LAST = 3099;
  const PRIORITY = 1500000;
  const ONCE_PRIORITY = 1600000;

  const lower = (a) => a.map((s) => s.toLowerCase());
  const GLOBAL = new Set(lower(P.global));
  const PREFIXES = P.globalPrefixes || [];
  const SITES = P.sites.map((s) => ({ ...s, domains: lower(s.domains), set: new Set(lower(s.params)) }));

  function hostOf(hostname) {
    return String(hostname || "").toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  }

  function hostMatches(host, domain) {
    return host === domain || host.endsWith("." + domain);
  }

  /** Same semantics as TwilightSettings.matchExcluded (an entry covers its subdomains). */
  function matchExcluded(host, list) {
    if (!host || !Array.isArray(list)) return null;
    for (const e of list) if (e && hostMatches(host, e)) return e;
    return null;
  }

  /** Site groups that apply to this URL (domain + optional urlFilter substring, like DNR). */
  function groupsFor(host, href) {
    return SITES.filter((s) => s.domains.some((d) => hostMatches(host, d)) && (!s.urlFilter || href.includes(s.urlFilter)));
  }

  function decodeKey(raw) {
    try {
      return decodeURIComponent(raw.replace(/\+/g, " "));
    } catch (e) {
      return raw;
    }
  }

  /**
   * cleanUrl(url, opts?) -> { url, removed[] }
   * opts.excluded: exception list (hosts); an excluded URL host is returned untouched.
   * Only the query string is rewritten; kept parameters keep their exact original encoding,
   * the fragment is preserved. Non-http(s) or unparsable input is returned as is.
   */
  function cleanUrl(input, opts) {
    const original = String(input == null ? "" : input).trim();
    const out = { url: original, removed: [] };
    let u;
    try {
      u = new URL(original);
    } catch (e) {
      return out;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return out;
    const host = hostOf(u.hostname);
    if (opts && opts.excluded && matchExcluded(host, opts.excluded)) return out;

    const hashAt = original.indexOf("#");
    const beforeHash = hashAt >= 0 ? original.slice(0, hashAt) : original;
    const fragment = hashAt >= 0 ? original.slice(hashAt) : "";
    const qAt = beforeHash.indexOf("?");
    if (qAt < 0) return out;
    const base = beforeHash.slice(0, qAt);
    const segments = beforeHash.slice(qAt + 1).split("&");

    const groups = groupsFor(host, u.href);
    const kept = [];
    const removed = [];
    for (const seg of segments) {
      if (!seg) continue;
      const eq = seg.indexOf("=");
      const name = decodeKey(eq >= 0 ? seg.slice(0, eq) : seg);
      const key = name.toLowerCase();
      const drop = GLOBAL.has(key) || PREFIXES.some((p) => key.startsWith(p)) || groups.some((gr) => gr.set.has(key));
      if (drop) {
        if (!removed.includes(name)) removed.push(name);
      } else {
        kept.push(seg);
      }
    }
    if (!removed.length) return out;
    out.url = base + (kept.length ? "?" + kept.join("&") : "") + fragment;
    out.removed = removed;
    return out;
  }

  /** True when the URL has at least one parameter cleanUrl would remove. */
  function hasTracking(url, opts) {
    return cleanUrl(url, opts).removed.length > 0;
  }

  /** Publisher URL behind a Google AMP / AMP-cache URL, or null (same patterns as AMP_RULES). */
  function unAmp(input) {
    const s = String(input || "");
    for (const r of AMP_RULES) {
      const m = new RegExp(r.regex).exec(s);
      if (m) return "https://" + m[1];
    }
    return null;
  }

  const SHORT = new Set(lower(P.shorteners || []));
  /** True when the URL's host is a known shortener (www. ignored, exact host only). */
  function isShortener(input) {
    try {
      const u = new URL(String(input || ""));
      return (u.protocol === "https:" || u.protocol === "http:") && SHORT.has(hostOf(u.hostname)) && u.pathname.length > 1;
    } catch (e) {
      return false;
    }
  }

  /* ---------- DNR ---------- */

  /** removeParams list for DNR: exact names + percent-encoded form when it differs. */
  function dnrParams(names) {
    const out = [];
    for (const n of names) {
      for (const v of [n, encodeURIComponent(n)]) if (!out.includes(v)) out.push(v);
    }
    return out;
  }

  /**
   * Dynamic rules for navigation cleaning (ids from 3000). excluded = exception hosts:
   * they go in excludedRequestDomains (navigating to the site) and excludedInitiatorDomains
   * (links clicked on the site, frames it embeds).
   */
  function buildRules(excluded, opts) {
    const ex = [...new Set((excluded || []).map(hostOf).filter(Boolean))].sort();
    const condition = (extra) => {
      const c = { resourceTypes: ["main_frame", "sub_frame"], ...extra };
      if (ex.length) {
        c.excludedRequestDomains = ex;
        c.excludedInitiatorDomains = ex;
      }
      return c;
    };
    const redirect = (params) => ({
      type: "redirect",
      redirect: { transform: { queryTransform: { removeParams: dnrParams(params) } } },
    });
    // Only one redirect applies per request (highest priority wins): a site rule must carry
    // the global params too and outrank the global rule, still inside the 15000xx band.
    const globalParams = [...P.global, ...(P.dnrVariants || [])];
    const rules = [{ id: RULE_FIRST, priority: PRIORITY, action: redirect(globalParams), condition: condition({}) }];
    let id = RULE_FIRST + 1;
    for (const s of P.sites) {
      if (id > RULE_LAST_CLEAN) break;
      const extra = { requestDomains: lower(s.domains) };
      if (s.urlFilter) extra.urlFilter = s.urlFilter;
      rules.push({
        id: id++,
        priority: PRIORITY + (s.urlFilter ? 2 : 1),
        action: redirect([...s.params, ...globalParams]),
        condition: condition(extra),
      });
    }
    if (opts && opts.amp) {
      AMP_RULES.forEach((r, i) => {
        const c = { resourceTypes: ["main_frame"], regexFilter: r.regex };
        if (ex.length) c.excludedInitiatorDomains = ex;
        rules.push({
          id: AMP_FIRST + i,
          priority: AMP_PRIORITY,
          action: { type: "redirect", redirect: { regexSubstitution: r.sub } },
          condition: c,
        });
      });
    }
    return rules;
  }

  g.TwilightLinkCleaner = {
    RULE_FIRST,
    RULE_LAST_DYNAMIC,
    SESSION_FIRST,
    SESSION_LAST,
    PRIORITY,
    ONCE_PRIORITY,
    hostOf,
    matchExcluded,
    groupsFor,
    cleanUrl,
    hasTracking,
    unAmp,
    isShortener,
    AMP_RULES,
    buildRules,
  };
})(globalThis);
