/* Twilight — Liens propres : tracking parameters removed from URLs.
 *
 * Own curated list (MIT), written from public documentation of the analytics / ad platforms.
 * No third-party list is copied here (ClearURLs rules are LGPL-3: not used).
 *
 * Rules of thumb for this file:
 *  - a parameter goes in `global` only if it never carries page content on any site;
 *  - anything with a generic name (ref, source, s, t, si, spm…) goes in a `sites` group,
 *    limited to the domains (and URL part) where it is known to be pure tracking;
 *  - never list a parameter a site needs to work (YouTube v/t/list/index, Amazon psc/th/smid,
 *    Google q, affiliate "tag"…). A wrong removal breaks a site: when in doubt, leave it out.
 *
 * Names are compared case-insensitively by cleanUrl(); DNR removeParams is exact, so
 * clean.js also adds the encoded / uppercase variants listed in dnrVariants.
 */
(function (g) {
  "use strict";
  if (g.TwilightLinkParams) return;

  /* utm_* (Google Analytics campaign tags). cleanUrl() removes every utm_* name;
   * DNR has no wildcard, so the known ones are enumerated for navigation cleaning. */
  const UTM = [
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id",
    "utm_name", "utm_reader", "utm_social", "utm_social-type", "utm_brand", "utm_place",
    "utm_pubreferrer", "utm_swu", "utm_viz_id", "utm_cid", "utm_referrer", "utm_keyword",
    "utm_campaignid", "utm_marketing_tactic", "utm_source_platform", "utm_creative_format",
    "utm_userid", "utm_emcid", "utm_emmid", "utm_int", "utm_channel", "utm_type", "utm_audience",
  ];

  const GLOBAL_GROUPS = {
    // Click identifiers appended by ad networks and social platforms.
    clickIds: [
      "fbclid", "gclid", "gclsrc", "dclid", "gbraid", "wbraid", "gad_source", "gad_campaignid",
      "msclkid", "ttclid", "twclid", "li_fat_id", "igshid", "igsh", "yclid", "ysclid",
      "rb_clickid", "s_kwcid", "ef_id", "epik", "srsltid", "_gl",
    ],
    // E-mail / marketing automation (Mailchimp, HubSpot, Marketo, Klaviyo, MailerLite, Vero…).
    email: [
      "mc_cid", "mc_eid", "_hsenc", "_hsmi", "__hsfp", "__hssc", "__hstc", "hsCtaTracking",
      "mkt_tok", "_kx", "ml_subscriber", "ml_subscriber_hash", "vero_id", "vero_conv",
      "oly_anon_id", "oly_enc_id", "wickedid", "_bta_tid", "_bta_c", "dm_i", "nr_email_referer",
      "trk_contact", "trk_msg", "trk_module", "trk_sid",
    ],
    // Matomo / Piwik campaign tags (enumerated: "pk_" alone is too generic).
    matomo: [
      "pk_campaign", "pk_kwd", "pk_keyword", "pk_source", "pk_medium", "pk_content", "pk_cid",
      "piwik_campaign", "piwik_kwd", "piwik_keyword", "mtm_campaign", "mtm_keyword", "mtm_kwd",
      "mtm_source", "mtm_medium", "mtm_content", "mtm_cid", "mtm_group", "mtm_placement",
      "matomo_campaign", "matomo_keyword",
    ],
    // AT Internet / Piano Analytics (very common on French news sites).
    atInternet: [
      "xtor", "xtref", "at_medium", "at_campaign", "at_platform", "at_creation", "at_variant",
      "at_send_date", "at_recipient_id", "at_recipient_list", "at_format", "at_link", "at_type",
      "at_ptr_name", "at_emailtype", "at_custom1", "at_custom2", "at_custom3", "at_custom4",
    ],
    // Misc campaign / referral tags (Adobe, Openstat, Branch, Microsoft, Twitter cards…).
    misc: [
      "s_cid", "ncid", "ocid", "cmpid", "sc_cid", "_openstat", "ref_src", "ref_url",
      "_branch_match_id", "_branch_referrer",
    ],
  };

  /* Site groups: params removed only on these domains (subdomains included) and, when
   * urlFilter is set, only on URLs containing that string (same semantics as DNR urlFilter
   * without anchors: plain substring of the full URL). */
  const GOOGLE = [
    "google.com", "google.fr", "google.de", "google.co.uk", "google.be", "google.ch", "google.ca",
    "google.es", "google.it", "google.nl", "google.pt", "google.pl", "google.at", "google.ie",
    "google.lu", "google.com.br", "google.com.mx", "google.co.jp", "google.co.in", "google.com.au",
    "google.se", "google.dk", "google.no", "google.fi", "google.com.tr", "google.gr", "google.cz",
    "google.ro", "google.hu", "google.co.ma", "google.dz", "google.tn", "google.sn", "google.ci",
    "google.cm", "google.com.ar", "google.cl", "google.ru",
  ];
  const AMAZON = [
    "amazon.com", "amazon.fr", "amazon.de", "amazon.co.uk", "amazon.it", "amazon.es", "amazon.ca",
    "amazon.co.jp", "amazon.com.be", "amazon.nl", "amazon.se", "amazon.pl", "amazon.com.mx",
    "amazon.com.br", "amazon.in", "amazon.com.au", "amazon.com.tr", "amazon.ae", "amazon.sa",
    "amazon.sg", "amazon.eg",
  ];

  const SITES = [
    {
      id: "youtube",
      label: "YouTube",
      // si = share id, pp = search-result tracking blob, feature = share source.
      // Kept: v, t, list, index, start, end.
      domains: ["youtube.com", "youtu.be", "youtube-nocookie.com"],
      params: ["si", "pp", "feature"],
    },
    {
      id: "spotify",
      label: "Spotify",
      domains: ["open.spotify.com", "spotify.link"],
      params: ["si"],
    },
    {
      id: "instagram",
      label: "Instagram / Threads",
      domains: ["instagram.com", "threads.net", "threads.com"],
      params: ["igsh", "igshid"],
    },
    {
      id: "x",
      label: "X / Twitter (liens de post)",
      // s = share platform, t = share token. Only on status links: elsewhere "s"/"t" may matter.
      domains: ["x.com", "twitter.com"],
      urlFilter: "/status/",
      params: ["s", "t"],
    },
    {
      id: "amazon",
      label: "Amazon",
      // Kept: psc (selected variant), th, smid (seller), tag / linkCode (affiliate: left alone).
      domains: AMAZON,
      params: [
        "ref_", "pd_rd_w", "pd_rd_wg", "pd_rd_r", "pd_rd_i", "pd_rd_p", "pd_rd_plhdr",
        "pf_rd_r", "pf_rd_p", "pf_rd_m", "pf_rd_s", "pf_rd_t", "pf_rd_i", "_encoding",
        "content-id", "qid", "sr", "crid", "sprefix", "dib", "dib_tag",
      ],
    },
    {
      id: "tiktok",
      label: "TikTok",
      domains: ["tiktok.com"],
      params: [
        "_r", "_t", "is_from_webapp", "sender_device", "is_copy_url", "share_app_id",
        "share_link_id", "share_item_id", "u_code", "social_sharing", "tt_from", "sec_user_id",
      ],
    },
    {
      id: "linkedin",
      label: "LinkedIn",
      domains: ["linkedin.com"],
      params: ["trackingId", "refId", "lipi", "trk", "trkInfo", "midToken", "midSig", "originTrackingId", "lici"],
    },
    {
      id: "reddit",
      label: "Reddit",
      domains: ["reddit.com", "redd.it"],
      params: ["share_id", "rdt", "ref_campaign", "ref_source", "$deep_link", "$3p", "_branch_match_id"],
    },
    {
      id: "alibaba",
      label: "AliExpress / Alibaba",
      // spm / scm are Alibaba analytics positions (generic names: only here).
      domains: ["aliexpress.com", "aliexpress.us", "aliexpress.ru", "alibaba.com", "taobao.com", "tmall.com"],
      params: [
        "spm", "scm", "scm_id", "scm-url", "aff_platform", "aff_trace_key", "aff_fcid", "aff_fsk",
        "aff_request_id", "aff_short_key", "algo_pvid", "algo_exp_id", "pdp_npi", "pdp_ext_f",
        "gatewayAdapt", "terminal_id", "srcSns", "spreadType", "social_params",
      ],
    },
    {
      id: "ebay",
      label: "eBay",
      domains: [
        "ebay.com", "ebay.fr", "ebay.de", "ebay.co.uk", "ebay.it", "ebay.es", "ebay.ca", "ebay.com.au",
        "ebay.be", "ebay.nl", "ebay.ch", "ebay.at", "ebay.ie", "ebay.pl",
      ],
      params: ["_trkparms", "_trksid", "_from", "mkcid", "mkevt", "mkrid", "campid", "toolid", "customid", "amdata", "hash"],
    },
    {
      id: "google",
      label: "Google (recherche)",
      // Only on /search: q, tbm, tbs, hl, start, num, ie… are kept.
      domains: GOOGLE,
      urlFilter: "/search?",
      params: [
        "ved", "ei", "sa", "gs_lcrp", "gs_lp", "gs_lcp", "gs_ssp", "oq", "aqs", "sxsrf", "sca_esv",
        "sca_upv", "iflsig", "uact", "sclient", "rlz", "sourceid", "biw", "bih",
      ],
    },
    {
      id: "bing",
      label: "Bing (recherche)",
      domains: ["bing.com"],
      urlFilter: "/search?",
      params: ["form", "cvid", "qs", "sp", "pq", "sc", "sk", "ghsh", "ghacc", "ghpl"],
    },
    {
      id: "facebook",
      label: "Facebook",
      domains: ["facebook.com", "fb.com", "fb.watch", "messenger.com"],
      params: ["__tn__", "__cft__[0]", "__xts__[0]", "__eep__", "mibextid", "rdid", "sfnsn", "eav", "paipv"],
    },
  ];

  const GLOBAL = [...UTM, ...Object.values(GLOBAL_GROUPS).flat()];

  /* URL shorteners resolved on click ("Déplier les liens courts"): HTTP redirect only, no page
   * content needed. Only pure shorteners: a host that also serves real pages does not belong here. */
  const SHORTENERS = [
    "bit.ly", "t.co", "tinyurl.com", "ow.ly", "buff.ly", "is.gd", "v.gd", "rebrand.ly", "cutt.ly",
    "shorturl.at", "lnkd.in", "t.ly", "rb.gy", "tiny.cc", "s.id", "dlvr.it", "fb.me", "amzn.to",
    "bit.do", "ift.tt", "trib.al", "j.mp", "bl.ink", "short.io", "tr.ee", "shorturl.ly", "soo.gd",
    "clck.ru", "qr.ae",
  ];

  g.TwilightLinkParams = {
    UTM,
    GLOBAL_GROUPS,
    global: GLOBAL,
    // cleanUrl() removes any name starting with these (lowercase), DNR uses the UTM list.
    globalPrefixes: ["utm_"],
    // Uppercase variants seen in the wild (DNR removeParams is case-sensitive).
    dnrVariants: ["UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN", "UTM_TERM", "UTM_CONTENT"],
    sites: SITES,
    shorteners: SHORTENERS,
  };
})(globalThis);
