VINORA — kit d'identité visuelle, version 1.0 (12 décembre 2026)
================================================================

Symbole : bouteille issue de l'icône vinora-icon.svg fournie par le projet (silhouette conservée à l'identique).
Adaptations : la bande du col (opacité 0,9) et l'arc (trait de 15 u) sont devenus de vraies découpes
transparentes, pour que le symbole fonctionne sur tout fond ; le favicon retire la bande et épaissit l'arc.

Nom de marque : VINORA (toujours en capitales). Aucun slogan n'est défini.
Le nom VINORA est écrit ici en texte ; dans les SVG, le wordmark est converti en tracés
(aucune police requise) et porte un <title> et un aria-label "VINORA".

IMPORTANT — limites de ce travail
- Le dépôt de code et les fichiers existants n'ont pas été vus. Aucune intégration n'a été testée.
- Valeurs de couleur CONNUES (métadonnées PWA du projet) : fond #F6F2EA, thème #6E2337.
- Toutes les autres couleurs sont des PROPOSITIONS DE DESIGN.
- Aucune conversion CMJN n'est fournie : aucun profil ICC CMJN n'était disponible pour la faire
  de façon documentée. À produire avec le profil de l'imprimeur. Aucune référence Pantone.

CONTENU
01-logos/
  vinora-logo-horizontal.svg        principal ; suit le thème clair/sombre du navigateur (media query prefers-color-scheme)
  vinora-logo-horizontal-light.svg  fond clair, couleurs fixes
  vinora-logo-horizontal-dark.svg   fond sombre, couleurs fixes
  vinora-logo-stacked.svg           version empilée
  vinora-symbol.svg                 symbole seul, couleur
  vinora-symbol-black.svg / vinora-symbol-white.svg   monochromes
  vinora-favicon.svg                symbole simplifié (sans bande, arc épaissi) sur carré crème arrondi
02-icons/
  vinora-pwa-192.png, vinora-pwa-512.png            192 et 512 px
  vinora-maskable-icon-512.png                      512 px, symbole réduit à 90 %, dans la zone sûre (cercle de 80 %)
  vinora-apple-touch-icon-180.png                   180 px
  vinora-favicon-16.png, -32.png, -48.png
  Composition de l'icône source : fond plein crème #F6F2EA, bouteille bordeaux #6E2337 (deux valeurs connues).
03-guide/
  vinora-brand-guide.pdf            guide de marque, 12 pages A4 paysage
  vinora-brand-board.png            planche synthétique, 1600 x 1000 px
04-tokens/
  vinora-tokens.css                 variables --vinora-brand-* ; à fusionner à la main avec vos tokens

TYPOGRAPHIES
Bricolage Grotesque (titres, valeurs, marque) et Inter Tight (texte, interface), via Google Fonts.
Licence : SIL Open Font License 1.1 (lue dans les paquets @fontsource utilisés pour le wordmark).
Fallbacks : voir vinora-tokens.css.

INTÉGRATION PWA (à adapter ; dépôt non consulté)
Dans le manifeste, mettre à jour les entrées "icons" vers les nouveaux fichiers, par exemple :
  { "src": "/icons/vinora-pwa-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" }
  { "src": "/icons/vinora-pwa-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" }
  { "src": "/icons/vinora-maskable-icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
Les chemins ci-dessus sont des exemples. Ne pas modifier "theme_color" (#6E2337) ni "background_color"
(#F6F2EA) : ils sont déjà ceux du projet.
Dans le <head> : lien apple-touch-icon vers vinora-apple-touch-icon-180.png ; liens favicon vers
vinora-favicon.svg (type image/svg+xml) et vinora-favicon-32.png / -48.png en repli.

USAGES
Voir le guide : zone de protection, tailles minimales (recommandations), fonds, usages interdits.
Les maquettes du guide utilisent des données fictives ; aucune fonctionnalité n'est ajoutée.

VÉRIFICATIONS EFFECTUÉES
SVG : XML valide, viewBox présent, aucune balise <image>, aucun <text>, aucune police ni lien externe.
PNG : dimensions relues avec Pillow. PDF : 12 pages relues avec pypdf, polices Bricolage Grotesque et Inter Tight incorporées.
Contrastes : calculés (formule WCAG), tableau en page 6 du guide.
Non fait : test sur un appareil Android réel, validation du manifeste dans un navigateur.
