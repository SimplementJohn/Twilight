# Ad blocker — third-party data

The code in `src/adblock/` and `scripts/build-adblock.mjs` is part of Twilight (MIT).
It is an independent implementation: no code from uBlock Origin, uBlock Origin Lite,
AdGuard or Adblock Plus is included.

The generated files below are **data derived from filter lists** and keep the licence
of their source. They are produced by `node scripts/build-adblock.mjs`, which converts
the filters into declarativeNetRequest rules and element-hiding selectors.

| Files | Source | Authors | Licence |
| --- | --- | --- | --- |
| `rulesets/ab_easylist.json`, `cosmetic/*.json` (`ab_easylist` entries) | [EasyList](https://easylist.to/) — https://easylist.to/easylist/easylist.txt | The EasyList authors | GPL-3.0 or CC BY-SA 3.0 (dual licence), used here under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| `rulesets/ab_easyprivacy.json`, `cosmetic/*.json` (`ab_easyprivacy` entries) | [EasyPrivacy](https://easylist.to/) — https://easylist.to/easylist/easyprivacy.txt | The EasyList authors | GPL-3.0 or CC BY-SA 3.0 (dual licence), used here under CC BY-SA 3.0 |
| `rulesets/ab_listefr.json`, `cosmetic/*.json` (`ab_listefr` entries) | [Liste FR](https://github.com/easylist/listefr) — https://easylist-downloads.adblockplus.org/liste_fr.txt | The Liste FR / EasyList authors | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |

Changes made to the lists: filters converted to another format; filters that cannot be
expressed with declarativeNetRequest (`$popup`, `$csp`, `$redirect`, `$rewrite`,
`$removeparam`, entity domains `example.*` in `$domain=`, procedural cosmetic filters,
scriptlets) are left out; `$badfilter` entries are applied. The derived data files are
shared under CC BY-SA 3.0, like their sources.

Not used: Peter Lowe's list.
