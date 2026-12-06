<p align="center">
  <img src="assets/logo.svg" width="112" alt="Twilight">
</p>

<h1 align="center">Twilight</h1>

<p align="center">
  Thème sombre aux couleurs de Claude, téléchargeur de vidéos et pipette écran.<br>
  Une seule extension, pour <b>Chrome</b>, <b>Edge</b> et <b>Firefox</b> (Manifest V3).
</p>

---

Twilight réunit trois outils **indépendants** dans un seul popup :

| | Outil | Raccourci |
|---|---|---|
| 🌙 | **Thème sombre** : recolore les sites, désactivable par site | `Alt+Shift+D` |
| 🎬 | **Vidéos** : détecte les vidéos de la page et les télécharge en MP4 | — |
| 💧 | **Pipette écran** : n'importe quel pixel du PC, copie le hexa | `Alt+Shift+X` |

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
- Sites déjà sombres détectés et laissés tels quels.
- Pas de flash blanc au chargement.

**Dans le popup**
- Interrupteur global.
- Interrupteur « actif sur ce site » : exclut le domaine et ses sous-domaines.
- Liste des sites exclus, ✕ pour réactiver.
- Badge `OFF` sur l'icône quand le site courant est exclu.

**Signaler un site mal rendu** : bouton « Signaler un problème sur ce site » dans le popup. Twilight enregistre
dans `Téléchargements/Twilight-rapports/<site>_<date>/` une capture (`capture.jpg`) et un diagnostic (`rapport.md` :
zones restées claires, texte peu lisible, icônes invisibles, feuilles CSS bloquées). Donne ce dossier à Claude :
il corrige le moteur ou ajoute un correctif dans `src/dark/sites.js`.

## 🎬 Vidéos

- **Détection automatique**, même sans lancer la lecture : balises `<video>`, métadonnées `og:video`, JSON-LD, liens vers des fichiers vidéo, et tout ce qui passe sur le réseau.
- **Pastille** en bas à droite quand une vidéo est détectée (désactivable dans le popup) : liste, choix de la qualité, téléchargement avec progression.
- **Cibler** : cliquez sur un lecteur de la page pour récupérer sa vidéo.
- Formats :
  - fichiers directs MP4 / WebM / MOV ;
  - flux **HLS** (`.m3u8`) assemblés en **MP4** : segments MPEG-TS convertis (mux.js), fMP4, chiffrement **AES-128** standard. Quand le son est une piste séparée, il est enregistré à côté (`.m4a`).
- **Non pris en charge** :
  - **YouTube** : flux signés et fragmentés (vidéo et son séparés). Utilisez [yt-dlp](https://github.com/yt-dlp/yt-dlp).
  - **Contenus protégés par DRM** (Netflix, Disney+…) : impossible et non contourné.
  - **DASH** (`.mpd`).

## 💧 Pipette écran

- Bouton **Choisir à l'écran** du popup : la pipette système s'ouvre directement, sur **tout le PC** (hors navigateur compris). Le hexa est copié dans le presse-papier.
- `Alt+Shift+X` ouvre le popup, bouton prêt : `Entrée` lance la pipette (le navigateur exige un clic ou une touche).
- Historique des 16 dernières couleurs, clic pour recopier.

> Pipette système = API EyeDropper : Chrome et Edge uniquement (pas Firefox).

## Installation (mode développeur)

**Chrome / Edge**
1. Ouvrir `chrome://extensions` (ou `edge://extensions`).
2. Activer le **mode développeur**.
3. **Charger l'extension non empaquetée** → choisir le dossier du repo.

**Firefox** (121+)
1. Ouvrir `about:debugging#/runtime/this-firefox`.
2. **Charger un module complémentaire temporaire** → choisir `manifest.json`.
3. Si le popup le demande, cliquer **Autoriser l'accès aux sites**.

## Raccourcis clavier

Tous modifiables :
- Chrome : `chrome://extensions/shortcuts`
- Edge : `edge://extensions/shortcuts`
- Firefox : `about:addons` → ⚙ → **Gérer les raccourcis des extensions**

Le lien **Raccourcis** du popup ouvre directement la bonne page.

## Structure

```
manifest.json
icons/                  icônes PNG (générées depuis assets/logo.svg)
assets/logo.svg         logo maître
src/background.js       badge, raccourcis, proxy CSS, rapports de sites
src/shared/             réglages, presse-papier / historique
src/dark/               thème sombre (color, rewriter, sites = correctifs par site, main)
src/video/              vidéos : detect (page), bg (réseau + téléchargements), hls (assemblage MP4), offscreen
src/vendor/mux.min.js   mux.js 7.1.1 (Apache-2.0), conversion MPEG-TS → MP4
src/popup/              menu
scripts/render-icons.ps1  régénère les icônes
```

## Limites connues

- Shadow DOM des Web Components non recoloré.
- Les pages internes (`chrome://`, store, `about:`) ne peuvent pas être modifiées par une extension : rien n'y est appliqué.
- La pipette écran utilise la loupe native du navigateur.
- Sur certaines configurations, le navigateur ferme le popup quand la pipette s'ouvre : relancer depuis le raccourci.

## Licence

MIT
