<p align="center">
  <img src="assets/logo.svg" width="112" alt="Twilight">
</p>

<h1 align="center">Twilight</h1>

<p align="center">
  Thème sombre aux couleurs de Claude et pipette couleur avec loupe.<br>
  Une seule extension, pour <b>Chrome</b>, <b>Edge</b> et <b>Firefox</b> (Manifest V3).
</p>

---

Twilight réunit deux outils **indépendants** dans un seul popup :

| | Outil | Raccourci |
|---|---|---|
| 🌙 | **Thème sombre** : recolore les sites, désactivable par site | `Alt+Shift+D` |
| 💧 | **Pipette** : loupe zoomée, copie le code hexa | `Alt+Shift+C` (onglet) · `Alt+Shift+X` (écran) |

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

## 💧 Pipette

- **Onglet** (`Alt+Shift+C`) : capture l'onglet, puis :
  - **loupe zoomée** pixel par pixel qui suit la souris ;
  - **barre d'infos en temps réel** : mode d'échantillonnage (point, moyenne 3×3, 5×5), aperçu, `rgb(…)`, `#HEX`, position, balise HTML sous le curseur ;
  - clic ou `Entrée` : copie le hexa dans le presse-papier ;
  - flèches : ajustement au pixel (`Shift` = 10 px), molette : zoom, `Échap` : quitter.
- **Écran entier** (`Alt+Shift+X`) : pipette système sur **tout le PC**, hors navigateur compris (API EyeDropper, Chrome et Edge). Un clic la lance. Sur les pages internes du navigateur, une petite fenêtre dédiée s'ouvre.
- Historique des 16 dernières couleurs dans le popup, clic pour recopier.

> Firefox ne supporte pas l'API EyeDropper : « Écran entier » y bascule sur la pipette onglet.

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
src/background.js       badge, raccourcis, proxy CSS, lancement des pipettes
src/shared/             réglages, helpers presse-papier / historique
src/dark/               moteur du thème sombre (color, rewriter, main)
src/picker/picker.js    loupe + barre d'infos + pipette écran (injecté à la demande)
src/screen/             fenêtre pipette écran (pages internes)
src/popup/              menu
scripts/render-icons.ps1  régénère les icônes
```

## Limites connues

- Shadow DOM des Web Components non recoloré.
- Les pages internes (`chrome://`, store, `about:`) ne peuvent pas être modifiées par une extension.
- La pipette onglet travaille sur une capture : le défilement est bloqué pendant la sélection.
- La pipette écran utilise la loupe native du navigateur, sans barre d'infos.

## Licence

MIT
