<p align="center">
  <img src="assets/logo.svg" width="112" alt="Twilight">
</p>

<h1 align="center">Twilight</h1>

<p align="center">
  Thème sombre aux couleurs de Claude, bloqueur de pub, anti-traceurs, refus des cookies,<br>
  liens propres, téléchargeur de vidéos et pipette écran.<br>
  Une seule extension, pour <b>Chrome</b>, <b>Edge</b> et <b>Firefox</b> (Manifest V3).
</p>

---

Twilight réunit sept outils **indépendants** dans un seul popup à onglets (Thème · Pubs · Traceurs · Cookies · Liens · Vidéos · Pipette), compact et sans défilement. Les onglets n'affichent qu'une icône : le nom apparaît au survol.

**Pause sur ce site** : le bouton « Actif / En pause » en haut du popup coupe **tous** les outils sur le site courant (et ses sous-domaines) d'un seul clic, jusqu'à ce que vous recliquiez. Les exceptions propres à chaque outil ne sont pas touchées ; « Recharger » dans la notification applique tout à la page. Badge `OFF` sur l'icône pendant la pause.

| | Outil | Raccourci |
|---|---|---|
| 🌙 | **Thème sombre** : recolore les sites, désactivable par site | `Alt+Shift+D` |
| 🛡️ | **Bloqueur de pub** : EasyList, Liste FR et EasyPrivacy, masquage d'éléments, désactivable par site | — |
| 👁️ | **Anti-traceurs** : apprend quels domaines tiers pistent d'un site à l'autre et les bloque | — |
| 🍪 | **Refus des cookies** : refuse automatiquement les bandeaux de consentement | — |
| 🔗 | **Liens propres** : retire les paramètres de pistage des URL (utm_*, fbclid…) | — |
| 🎬 | **Vidéos** : détecte et télécharge en MP4 (YouTube compris), vitesse par site, PiP, anti-autoplay, SponsorBlock | `Alt+Shift+P` (PiP) |
| 💧 | **Pipette écran** : n'importe quel pixel du PC, HEX / RGB / HSL / OKLCH, contraste WCAG, couleurs de la page | `Alt+Shift+X` |

Palette :

| Couleur | Usage |
|---|---|
| `#191919` | fond de page |
| `#1F1F1F` | surfaces, cartes |
| `#303030` | bordures, éléments en relief |
| `#EFEFEF` | texte |
| `#7D7D7D` | texte secondaire |
| `#D97757` | accent (logo) |

## 🌙 Thème sombre

- **Recoloration dynamique** (pas un filtre inversé) : feuilles de style, styles inline, attributs `bgcolor` / `fill` sont relus et leurs couleurs remappées sur la palette. Les teintes vives (liens, boutons, alertes) gardent leur couleur, ajustée pour rester lisible.
- Images, vidéos et canvas intacts.
- Variables CSS prises en charge : `--bg: #fff`, `--x: 255, 255, 255`, `--background: 0 0% 100%` (Tailwind / shadcn).
- Feuilles cross-origin récupérées par le service worker.
- Contenu dynamique (SPA, CSS-in-JS) suivi en direct.
- **Web Components** recolorés : shadow DOM ouvert, fermé ou imbriqué, et `adoptedStyleSheets`.
- Couleurs de repli des variables (`background: var(--x, #fff)`) recolorées.
- Sites déjà sombres détectés et laissés tels quels (le popup affiche « Site déjà sombre »). Réactiver le site relance la détection.
- Pas de flash blanc au chargement.

**Dans le popup**
- Interrupteur global (l'icône de l'onglet passe de la lune au soleil).
- Interrupteur « actif sur ce site » : exclut le domaine et ses sous-domaines. La ligne du site prend un fondu aux couleurs de sa favicon (couleur dominante, plus une seconde teinte si l'icône en a deux ; halo neutre pour une icône grise).
- Liste des sites exclus, ✕ pour réactiver.
- Badge `OFF` sur l'icône quand le site courant est exclu.

**Signaler un site mal rendu** : bouton « Signaler un problème sur ce site » dans le popup. Twilight enregistre
dans `Documents/Twilight/<site>_<date>/` (via le compagnon ; sinon `Téléchargements/Twilight-rapports/`) une capture
(`capture.jpg`) et un diagnostic (`rapport.md` : zones restées claires, textes peu lisibles regroupés par couleurs,
champs de formulaire, icônes invisibles, feuilles CSS bloquées, et la règle CSS du site à l'origine de chaque
problème). Donne ce dossier à Claude : il corrige le moteur ou ajoute un correctif dans `src/dark/sites.js`.

## 🛡️ Bloqueur de pub

- Blocage réseau par règles `declarativeNetRequest` statiques générées depuis **EasyList**, **Liste FR** et **EasyPrivacy** (chaque liste activable dans le pli « Listes de filtres »).
- Masquage d'éléments (filtres cosmétiques) injecté avec `scripting.insertCSS`, désactivable.
- **Masquer un élément** : cliquez sur un élément de la page pour le cacher ; « Annuler mes masquages » les retire pour le site.
- Nombre de requêtes bloquées sur la page, et hôtes les plus bloqués. Le badge de l'icône affiche pubs + traceurs bloqués.

## 👁️ Anti-traceurs

- Fonctionne comme Privacy Badger (code propre) : un domaine tiers qui pose un cookie identifiant ou envoie des balises sur **3 sites différents** est bloqué.
- Les domaines nécessaires au fonctionnement (CDN, connexion, paiement…) sont seulement **privés de cookies**.
- Pour chaque domaine vu sur la page : Bloquer / Bloquer les cookies / Autoriser ; recliquer l'état actif d'un choix manuel revient au réglage appris.
- Base de départ issue de badger-sett (EFF) ; « Réinitialiser » efface l'apprentissage.
- **Pas de Referer aux traceurs tolérés** (activé par défaut) : les domaines privés de cookies ne reçoivent plus non plus l'adresse de la page. Le navigateur n'envoie déjà que l'origine aux autres sites tiers.
- **Masquer l'IP locale (WebRTC)** : WebRTC n'expose plus les adresses du réseau local ; les appels vidéo continuent de fonctionner. Réglage de tout le navigateur (permission « confidentialité »), non concerné par la pause par site.

## 🍪 Refus des cookies

- Détecte les bandeaux des plateformes connues (Didomi, OneTrust, Axeptio, Cookiebot…) puis, à défaut, par le texte ; clique **Refuser** ou décoche tout dans les paramètres. Ne clique jamais sur Accepter.
- Sans bouton de refus, le bandeau est masqué. « Réessayer » relance la détection sur la page.
- Désactivable par site (pli « Sites en exception »).

## 🔗 Liens propres

- Retire les paramètres de pistage (utm_*, fbclid, gclid, msclkid…) avant le chargement de la page (redirection `declarativeNetRequest`).
- Nettoie aussi les liens copiés, et ajoute « Copier le lien propre » au menu contextuel.
- « Recharger sans nettoyage » si un site a besoin de l'URL d'origine ; exceptions par site.
- **Déplier les liens courts au clic** (bit.ly, t.co, tinyurl, lnkd.in…) : Twilight suit la redirection en arrière-plan (sans cookies), nettoie la destination et l'ouvre directement. Rien n'est contacté pour les liens non cliqués.
- **Contourner les pages AMP** : les URL AMP de Google (`google.com/amp/s/…`) et des caches `cdn.ampproject.org` redirigent vers le site ; une page AMP ouverte directement est remplacée par sa page normale (`link rel=canonical`).

## 🎬 Vidéos

- **Détection automatique**, même sans lancer la lecture : balises `<video>`, métadonnées `og:video`, JSON-LD, liens vers des fichiers vidéo, et tout ce qui passe sur le réseau.
- **Liste avec miniatures** (durée, qualité, taille, progression, annulation, « afficher le fichier »).
- **Pastille** en bas à droite quand une vidéo est détectée (désactivable dans le popup) : liste, choix de la qualité, téléchargement avec progression.
- **Cibler** : cliquez sur un lecteur de la page pour récupérer sa vidéo.
- **Analyser la page** (popup) : passe la page à yt-dlp, utile pour les lecteurs non reconnus.
- Formats :
  - fichiers directs MP4 / WebM / MOV ;
  - flux **HLS** (`.m3u8`) assemblés en **MP4** : segments MPEG-TS convertis (mux.js), fMP4, chiffrement **AES-128** standard. Quand le son est une piste séparée, il est enregistré à côté (`.m4a`).
  - **YouTube, Vimeo, Dailymotion, X, TikTok, Instagram, Twitch, Reddit, Facebook, Bilibili…** via le **compagnon yt-dlp** (ci-dessous) : choix de la qualité, MP4 H.264 + AAC, enregistré dans Téléchargements.
- **Non pris en charge** : contenus protégés par **DRM** (Netflix, Disney+…), impossible et non contourné.

**Lecture** (onglet Vidéos)
- **Vitesse par site** : 1× / 1,25× / 1,5× / 2×, mémorisée pour le site et appliquée à chaque nouvelle vidéo (une vitesse choisie ensuite dans le lecteur du site est respectée).
- **Image dans l'image** : bouton PiP ou `Alt+Shift+P` (la plus grande vidéo en lecture ; recliquer pour quitter). Chrome / Edge ; Firefox a son propre bouton PiP sur les vidéos.
- **Bloquer la lecture automatique** : une vidéo qui démarre sans clic ni touche de votre part est mise en pause (les fonds vidéo muets en boucle sont laissés).
- **Sauter les sponsors YouTube** (désactivé par défaut) : segments « sponsor », « autopromo » et « rappel d'abonnement » de la base publique [SponsorBlock](https://sponsor.ajay.app). Seul un préfixe de 4 caractères du hachage de l'ID de la vidéo est envoyé.

### Compagnon yt-dlp (YouTube et sites de streaming)

Ces sites découpent et signent leurs flux : une extension seule ne peut pas les assembler. Twilight délègue à
[yt-dlp](https://github.com/yt-dlp/yt-dlp) via un petit programme local (native messaging), installé une fois.

**En un clic** (Windows) : onglet Vidéos → **Installer le compagnon** → ouvrir `Twilight-compagnon.cmd`
(choisir « Conserver » si le navigateur le signale). Il installe ce qui manque (Python, yt-dlp, ffmpeg, Deno via
winget / pip), sans droits administrateur, et enregistre le compagnon pour Chrome, Edge, Brave et Firefox.

Ou à la main : `pwsh companion/install.ps1`.

Le popup (onglet Vidéos) indique l'état du compagnon et propose **Mettre à jour** yt-dlp (à faire si YouTube renvoie une erreur 403).
Désinstallation : `pwsh companion/install.ps1 -Uninstall`.

> L'ID de l'extension est fixé par la clé `key` du manifeste (`kldhlidooefjkamphngkbpdoblopobic`) : c'est lui que le compagnon autorise.

## 💧 Pipette écran

- Bouton **Choisir à l'écran** du popup : la pipette système s'ouvre directement, sur **tout le PC** (hors navigateur compris). Le hexa est copié dans le presse-papier.
- `Alt+Shift+X` ouvre le popup, bouton prêt : `Entrée` lance la pipette (le navigateur exige un clic ou une touche).
- Historique des 16 dernières couleurs, clic pour recopier.
- **Formats** : la couleur choisie s'affiche en HEX, RGB, HSL et OKLCH ; clic sur un format pour le copier.
- **Contraste WCAG** entre la couleur choisie et la précédente (ratio + AA, AAA, grand texte). Cliquez deux pastilles pour comparer.
- **Couleurs de la page** (bouton palette) : ajoute à l'historique les 6 couleurs dominantes de l'onglet, telles qu'affichées (thème Twilight compris). Fonctionne aussi sur Firefox.

> Pipette système = API EyeDropper : Chrome et Edge uniquement (pas Firefox).

## Installation (mode développeur)

**Chrome / Edge**
1. Ouvrir `chrome://extensions` (ou `edge://extensions`).
2. Activer le **mode développeur**.
3. **Charger l'extension non empaquetée** → choisir le dossier du repo.

**Firefox** (121+)
1. Générer le paquet Firefox : `node scripts/build-firefox.mjs` (crée `dist/firefox/`, à refaire après chaque mise à jour).
2. Ouvrir `about:debugging#/runtime/this-firefox`.
3. **Charger un module complémentaire temporaire** → choisir `dist/firefox/manifest.json`.
4. Si le popup le demande, cliquer **Autoriser l'accès aux sites**.

## Raccourcis clavier

Tous modifiables :
- Chrome : `chrome://extensions/shortcuts`
- Edge : `edge://extensions/shortcuts`
- Firefox : `about:addons` → ⚙ → **Gérer les raccourcis des extensions**

Le lien **Modifier** (onglet Pipette, barre « Raccourcis clavier ») ouvre directement la bonne page. Le raccourci du thème est rappelé au survol de l'interrupteur du site.

## Structure

```
manifest.json
icons/                  icônes PNG (générées depuis assets/logo.svg)
assets/logo.svg         logo maître
src/background.js       badge, raccourcis, proxy CSS, rapports de sites
src/shared/             réglages (+ pause par site), presse-papier / historique, colorfmt (formats, contraste, palette)
src/dark/               thème sombre (color, rewriter, sites = correctifs par site, main)
src/adblock/            bloqueur de pub : bg, content (cosmétique, sélecteur), rulesets/ + cosmetic/ générés
src/trackers/           anti-traceurs : bg (apprentissage + règles), psl (Public Suffix List), seed / yellowlist
src/cookies/            refus des cookies : rules (plateformes connues), content, bg
src/linkclean/          liens propres : params (liste), clean, content (copie), bg (règles)
src/video/              vidéos : detect (page), play (vitesse, autoplay), sponsor (SponsorBlock), pip, bg (réseau + téléchargements), hls (assemblage MP4), companion (yt-dlp), offscreen
companion/              compagnon natif Python (yt-dlp) + install.ps1
src/vendor/mux.min.js   mux.js 7.1.1 (Apache-2.0), conversion MPEG-TS → MP4
src/popup/              menu
scripts/render-icons.ps1  régénère les icônes
scripts/build-adblock.mjs   régénère les règles du bloqueur de pub
scripts/build-trackers.mjs  régénère psl.json et seed.json
```

Mettre à jour les listes :

```
node scripts/build-adblock.mjs
node scripts/build-trackers.mjs
```

## Limites connues

- Les pages internes (`chrome://`, store, `about:`) ne peuvent pas être modifiées par une extension : rien n'y est appliqué.
- La pipette écran utilise la loupe native du navigateur.
- Sur certaines configurations, le navigateur ferme le popup quand la pipette s'ouvre : relancer depuis le raccourci.

## Licence

Code : MIT. Données tierces (détails dans les `LICENSES.md` de chaque dossier) :

| Données | Source | Licence |
|---|---|---|
| `src/adblock/rulesets/`, `src/adblock/cosmetic/` | [EasyList, EasyPrivacy](https://easylist.to/), [Liste FR](https://github.com/easylist/listefr) | CC BY-SA 3.0 (données dérivées, même licence) |
| `src/trackers/psl.json` | [Public Suffix List](https://publicsuffix.org/) (Mozilla) | MPL-2.0 |
| `src/trackers/seed.json` | [badger-sett](https://github.com/EFForg/badger-sett) (EFF) | MIT |
| `src/trackers/yellowlist.json`, `src/cookies/rules.js`, `src/linkclean/params.js` | écrits pour Twilight | MIT |
| `src/vendor/mux.min.js` | mux.js 7.1.1 | Apache-2.0 |
