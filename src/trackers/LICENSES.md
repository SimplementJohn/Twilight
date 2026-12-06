# Données tierces — anti-traceurs

Le code de `src/trackers/` est sous licence MIT (voir `LICENSE` à la racine). Il s'inspire du
fonctionnement de Privacy Badger (EFF) mais n'en reprend aucun code.

Les fichiers de données ci-dessous sont générés par `scripts/build-trackers.mjs` :

## `psl.json` — Public Suffix List

- Source : https://publicsuffix.org/list/public_suffix_list.dat
- Auteur : Mozilla Foundation et contributeurs
- Licence : Mozilla Public License 2.0 — https://mozilla.org/MPL/2.0/
- Modification : reformatée en JSON (règles, jokers, exceptions ; noms IDN convertis en punycode).
  Le fichier reste sous MPL-2.0.

## `seed.json` — résultats badger-sett

- Source : https://github.com/EFForg/badger-sett (`results.json`)
- Auteur : Electronic Frontier Foundation
- Licence : MIT

  Copyright (c) Electronic Frontier Foundation

  Permission is hereby granted, free of charge, to any person obtaining a copy of this software
  and associated documentation files (the "Software"), to deal in the Software without
  restriction, including without limitation the rights to use, copy, modify, merge, publish,
  distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
  Software is furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all copies or
  substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
  BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
  NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
  DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

- Modification : seuls les domaines `block` / `cookieblock` et au plus 3 sites d'exemple par
  traceur sont conservés.

## `yellowlist.json`

Liste écrite pour Twilight (MIT) : domaines nécessaires au fonctionnement des sites (CDN,
connexion, cartes, paiement, captchas, lecteurs intégrés, polices), jamais bloqués, seulement
privés de cookies ; groupes de domaines d'un même propriétaire.
