# Twilight

Deux extensions de navigateur **indépendantes**, compatibles **Chrome, Edge et Firefox** (Manifest V3), aux couleurs sombres de Claude.

| Extension | Dossier | Rôle |
|---|---|---|
| **Twilight** | [`dark-theme/`](dark-theme) | Thème sombre dynamique sur tous les sites, désactivable par site |
| **Twilight Picker** | [`color-picker/`](color-picker) | Pipette couleur avec loupe zoomée, copie le code hexa |

Palette commune :

| | Couleur | Usage |
|---|---|---|
| ![](https://placehold.co/14x14/191919/191919.png) | `#191919` | fond de page |
| ![](https://placehold.co/14x14/1F1F1F/1F1F1F.png) | `#1F1F1F` | surfaces, cartes |
| ![](https://placehold.co/14x14/303030/303030.png) | `#303030` | bordures, éléments en relief |
| ![](https://placehold.co/14x14/EFEFEF/EFEFEF.png) | `#EFEFEF` | texte |
| ![](https://placehold.co/14x14/7D7D7D/7D7D7D.png) | `#7D7D7D` | texte secondaire |

---

## Twilight — thème sombre

- **Recoloration dynamique** (pas un simple filtre inversé) : chaque feuille de style, style inline, attribut `bgcolor` / `fill` est relu et ses couleurs sont remappées sur la palette. Les teintes vives (liens, boutons, alertes) gardent leur couleur, assombrie ou éclaircie pour rester lisible.
- Images, vidéos et canvas intactes.
- Variables CSS (`--bg: #fff`, `--x: 255, 255, 255`, `--background: 0 0% 100%` façon Tailwind/shadcn) prises en charge.
- Feuilles cross-origin récupérées par le service worker.
- Contenu dynamique (SPA, CSS-in-JS) suivi par `MutationObserver`.
- Sites déjà sombres détectés : rien n'est modifié.
- Pas de flash blanc au chargement.

**Popup**
- Interrupteur global en haut.
- Interrupteur « actif sur ce site » : désactive le thème pour le domaine (et ses sous-domaines).
- Liste des sites exclus, avec ✕ pour les réactiver.
- Badge `OFF` sur l'icône quand le site courant est exclu.

**Raccourci** : `Alt+Shift+D` bascule le site courant.

## Twilight Picker — pipette

- **Pipette onglet** (`Alt+Shift+C`) : capture l'onglet, affiche une **loupe zoomée** pixel par pixel qui suit la souris et une **barre d'infos en temps réel** : mode d'échantillonnage (point, moyenne 3×3, 5×5), aperçu, `rgb(…)`, `#HEX`, position, balise HTML sous le curseur.
  - Clic ou `Entrée` : copie le hexa dans le presse-papier.
  - Flèches : ajuste au pixel près (`Shift` = 10 px). Molette : zoom. `Échap` : quitter.
- **Pipette écran** (`Alt+Shift+X`) : pipette système sur **tout le PC**, y compris hors du navigateur (API EyeDropper, Chrome et Edge). Sur les pages internes du navigateur, une petite fenêtre dédiée s'ouvre.
- Historique des 16 dernières couleurs dans le popup, clic pour recopier.
- Permissions minimales : `activeTab` + `scripting`, rien ne tourne en arrière-plan sur les pages.

> Firefox ne supporte pas l'API EyeDropper : la pipette écran y bascule sur la pipette onglet.

## Installation (mode développeur)

Chaque extension se charge séparément, depuis son dossier.

**Chrome / Edge**
1. Ouvrir `chrome://extensions` (ou `edge://extensions`).
2. Activer le **mode développeur**.
3. **Charger l'extension non empaquetée** → choisir `dark-theme/` puis `color-picker/`.

**Firefox** (121+)
1. Ouvrir `about:debugging#/runtime/this-firefox`.
2. **Charger un module complémentaire temporaire** → choisir `dark-theme/manifest.json` puis `color-picker/manifest.json`.
3. Si le popup de Twilight le demande, cliquer **Autoriser l'accès aux sites**.

## Raccourcis clavier

Modifiables :
- Chrome : `chrome://extensions/shortcuts`
- Edge : `edge://extensions/shortcuts`
- Firefox : `about:addons` → ⚙ → **Gérer les raccourcis des extensions**

Le popup du Picker a un lien direct vers cette page.

## Structure

```
dark-theme/
  manifest.json
  src/shared/settings.js     réglages (activation globale, sites exclus)
  src/background.js          badge, raccourci, proxy CSS cross-origin
  src/content/color.js       parsing et remappage des couleurs
  src/content/rewriter.js    réécriture des feuilles et styles inline
  src/content/main.js        cycle de vie, observateurs
  src/popup/                 menu
color-picker/
  manifest.json
  src/background.js          lance les pipettes à la demande
  src/content/picker.js      loupe, barre d'infos, pipette écran
  src/screen/                fenêtre pipette écran (pages internes)
  src/popup/                 menu + historique
scripts/make-icons.ps1       régénère les icônes PNG
```

## Limites connues

- Shadow DOM des Web Components non recoloré.
- Les pages internes (`chrome://`, store, `about:`) ne peuvent pas être modifiées par une extension.
- La pipette onglet travaille sur une capture : le défilement est bloqué pendant la sélection.

## Licence

MIT
