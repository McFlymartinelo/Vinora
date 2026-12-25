# VINORA — direction artistique et expérience utilisateur

**Direction choisie : Soft / lifestyle.** Une cave contemporaine, chaleureuse et premium, construite avec Aura 0.5.0. Ce document complète le contrat visuel de `src/aura/aura.css` sans modifier le framework.

L’identité visuelle est contractualisée par le **kit de marque VINORA v1.0** (12 décembre 2026), versionné dans `docs/brand/vinora-brand-kit/` : logos, symbole, icônes PWA, guide PDF et tokens. Le symbole est une silhouette de bouteille ; il est affiché à côté du nom VINORA déjà écrit, jamais à sa place. Les fichiers servis par l’app sont dans `public/logos/` et `public/icons/` et se resynchronisent avec `npm run brand:assets`. Les couleurs `fond #F6F2EA` et `bordeaux #6E2337` sont les valeurs connues du projet ; les autres sont les propositions du kit.

## 1. Intention

VINORA doit aider à répondre rapidement à trois questions : **qu’ai-je en cave ?**, **qu’est-ce qui est prêt ?**, **que puis-je boire ce soir ?** L’interface donne la priorité aux bouteilles, aux quantités et aux échéances réelles ; la décoration ne doit jamais concurrencer ces informations.

Mots-clés : élégance calme, matière naturelle, repères fiables, photographie de bouteille, micro-interactions discrètes. Pas d’imagerie de chai luxueux générique ni de contenu de remplissage.

## 2. Tokens et couleur

Les écrans métier consomment les tokens `--aura-*` et ne contiennent pas de valeurs hexadécimales.

| Rôle | Direction VINORA |
|---|---|
| Fond principal | Crème chaud, légèrement teinté, issu de `--aura-bg`. |
| Surfaces | Blanc cassé et crème secondaire ; séparation par `--aura-line`, pas par empilement de cartes. |
| Accent | Bordeaux profond `#6E2337` (`#D2788E` en sombre), unique, sélectionné via `data-accent="bordeaux"` et déclaré dans `src/vinora.css`. Porte l’action principale, l’onglet actif et les détails de marque. |
| Texte | Anthracite pour le texte principal, tokens secondaires Aura pour la hiérarchie. Contraste cible WCAG AA. |
| États | Olive via les tokens de succès Aura ; ambre via `--aura-warn`; rouge de danger via `--aura-danger`. Ces couleurs restent des états, pas de nouveaux accents de marque. |
| Mode sombre | Pris en charge par les tokens Aura et leurs surcharges projet. Le mode clair crème reste le choix initial. |

Les valeurs colorimétriques personnalisées restent centralisées dans `src/vinora.css`, sous forme de tokens `--vinora-brand-*` traduits vers les tokens `--aura-*` consommés par l’UI. Les couleurs du manifest, des favicons et des images PWA sont des métadonnées d’assets, pas des couleurs codées dans les composants métier.

## 3. Typographie et iconographie

- **Bricolage Grotesque** : titres, valeurs principales et nom de marque uniquement.
- **Inter Tight** : formulaires, navigation, libellés, textes courants.
- Deux familles maximum ; corps à 15 px minimum sur mobile. Les chiffres de stock, prix et statistiques utilisent les chiffres tabulaires Aura (`.aura-num`).
- SVG Aura ou icônes métier cohérentes ; aucune émoticône pour remplacer une icône.
- Le symbole de marque est fourni par `src/BrandMark.tsx` (tracé du kit, `currentColor`) et utilisé dans l’en-tête, l’écran de chargement et l’authentification. Le logo horizontal complet est disponible dans `public/logos/` pour les documents et les fonds clairs/sombres.
- Les photos d’étiquettes sont des données de catalogue, présentées à taille maîtrisée et sans recadrage qui masque l’étiquette.

## 4. Layout et navigation

### Mobile

- Contenu centré sur **448 px maximum**, marges latérales **16–20 px**.
- En-tête de 56–64 px, tab bar Aura de 62–68 px, avec prise en compte des safe areas.
- Cinq destinations maximum :
  1. **Accueil**
  2. **Ma cave**
  3. **Scanner** — CTA central `BottomTabs`, accessible et clairement annoncé
  4. **Dégustations**
  5. **Profil**
- Alertes, statistiques et conseiller sont des sections accessibles depuis l’accueil/profil ; ils ne deviennent pas des onglets supplémentaires.
- Dans **Ma cave**, une bascule **Vins / Spiritueux** (sans onglet supplémentaire) donne accès à la page **Mes spiritueux** : résumé du bar (scellées / entamées / cadeaux / valeur d’achat), recherche, filtres par famille et liste des références. La fiche spiritueux remplace la fenêtre de garde par l’âge, le degré, le fût et le niveau restant des bouteilles entamées ; la dégustation met à jour ce niveau. Un switch **« C’est un cadeau »** dans le formulaire d’ajout et de modification marque la référence (précisions facultatives « Offert par » et « Occasion ») ; un repère Cadeau apparaît dans la liste et la fiche, et la puce **Cadeaux** filtre le bar.
- Navigation verticale ; défilement horizontal uniquement pour une liste de filtres/chips utile.

### Tablette

Référence : OnePlus Pad Lite 11", 600 à 800 px CSS de large en vertical selon la taille d’affichage réglée sur la tablette. Maquette : `maquette-tablette.html`. Styles : `src/vinora-tablet.css` ; seuil (600 px de large, 450 px de haut) partagé avec `src/shared/useTabletLayout.ts`.

- **Vertical** : onglets en bas. **Horizontal** (dès 900 px) : rail à gauche avec logo, onglets et profil.
- **Ma cave** : liste et fiche côte à côte, chacune avec son défilement. La première bouteille est ouverte d’office ; pas de vue Grille.
- **Accueil** : « Ce soir » en pleine largeur, trois bouteilles prioritaires visibles ; deux colonnes à l’horizontale.
- **Scanner** : caméra et panneau séparés ; en mode courses, la liste reste affichée.
- **Dégustation** : note et stock à gauche, impressions à droite.
- Les autres pages gardent une colonne de lecture centrée de 688 px maximum. Les téléphones, même à l’horizontale, gardent l’affichage mobile.

### Ordinateur

- Même hiérarchie, palette, libellés et composants ; la navigation passe dans un rail : c’est la disposition de la tablette horizontale, limitée à 1360 px.
- Les listes peuvent s’élargir pour afficher davantage de métadonnées, sans forcer un tableau dense sur téléphone.
- Un cadre de lecture reste centré ; les formulaires et fiches ne s’étirent pas sur toute la largeur du moniteur.

## 5. Principes d’écran

- Une seule **carte héro** par écran, au maximum trois statistiques visibles et une action primaire.
- Pas de carte imbriquée dans une autre ; une liste est structurée par séparateurs Aura, titres de section et espaces.
- Un statut de garde toujours accompagné de son libellé, jamais signalé uniquement par une couleur.
- Quantité et emplacement restent visibles dans les lignes d’inventaire ; les bouteilles épuisées restent consultables, avec un état « Épuisé ».
- Actions rares/destructives dans une `Sheet` accessible, avec confirmation explicite ; pas d’actions cachées uniquement au survol.
- États de chargement en `Skeleton`, listes vides en `EmptyState`, erreurs d’action dans le contexte où elles surviennent.

## 6. Écrans et composants Aura

| Écran | Structure et primitives privilégiées |
|---|---|
| Connexion | `AuthScreen` Aura, plein écran calme. Création de compte non publique ; le provisionnement propriétaire se fait côté serveur. |
| Accueil | `AppBar`, une carte héro « À déguster », jusqu’à trois `Stat`, sections de listes Aura, raccourcis secondaires, `PwaInstallCard` non bloquante. Les informations viennent de l’API. |
| Ma cave | `Input` pour recherche, `Segmented`/`Chip` pour filtres, `Select` pour tri ou emplacement, `ListRow` pour les références, `Badge` pour les statuts. Bascule **Vins / Spiritueux** en tête de page. |
| Scanner | Vue caméra plein écran, grande cible de scan, permission expliquée avant demande ; `Button` pour saisir l’EAN ou créer manuellement si la caméra échoue. |
| Résultat scanner | Fiche préremplie modifiable avec `Input`, `Select`, `Textarea`; les champs inconnus restent vides et ne sont jamais devinés. |
| Fiche bouteille | Titre, millésime, statut Aura, stock/emplacement et fenêtre de garde ; sections achats, mouvements et dégustations. Une action primaire (« Déguster » si stock > 0). |
| Mes spiritueux / Fiche spiritueux | Carte héro du bar, filtres par famille, liste avec stock scellé et niveau des bouteilles entamées ; fiche avec famille, âge, degré, fût, origine, prix et dégustations. | Ajouter un spiritueux, ouvrir une scellée ou déguster (niveau restant, note, moment). |
| Dégustation | `Sheet` ou écran dédié selon la longueur : note de 0 à 10, commentaire et accompagnement facultatifs ; récapitulatif explicite avant décrémentation. |
| Emplacements | Arbre lisible et filtrable, `ListRow` avec quantité ; formulaire léger, transfert avec origine/destination clairement affichées. |
| Nouveau badge | Une annonce par badge, une seule fois : nouvelle région sur la carte de France tachée de vin, passage argent ou or dans un bandeau qui repart seul, collection en plein écran qui se remplit. Un toucher termine l’animation ; avec le mouvement réduit, l’état final s’affiche directement. Dans l’atlas, toucher la médaille d’une fiche ou un badge de collection débloqué rejoue l’animation. Des verres trinquent quand la médaille apparaît. |
| Alertes | Groupes « À déguster », « À surveiller », « Encore trop jeune » et « Dépassé », chaque ligne ouvrant la fiche et indiquant la raison. |
| Conseiller | Une seule carte héro « L’accord idéal » (type de vin, explication, cépages), puis grille « À découvrir » avec badges « Pas dans votre cave » / « Déjà dans votre cave », puis liste séparée « Dans votre cave » classée avec mention, barre d’affinité, stock et statut. Liste d’envies locale sur l’appareil. Pas de boîte de dialogue façon assistant IA. |
| Statistiques | Une vue par sujet avec période sélectionnable ; graphiques Chart.js sobres, accompagnés d’un tableau ou résumé accessible. Aucun graphique 3D ou décoratif. |
| Profil / réglages | Profil Auth Aura, marge de fin de garde, fuseau, préférences de notification, `PushCard`, sons, thème et procédure d’installation PWA. |

### Sons

| Son | Moment | Origine |
| --- | --- | --- |
| `cork` | Une bouteille est ouverte : dégustation, sortie « bue », spiritueux scellé | Work With Sounds |
| `shelf` | Des bouteilles entrent en cave : nouvelle référence avec stock, achat, spiritueux | Work With Sounds |
| `scan` | Le scanner a lu un code-barres ou pris l’étiquette, en même temps que la vibration | Deux notes synthétisées |
| `toast` | La médaille d’un nouveau badge apparaît | Work With Sounds |
| `pour` | L’écran d’un badge de collection se remplit, juste avant `toast` | Pouring iced tea |

Pas de son sur la navigation, les boutons ou les erreurs. Un son ne porte jamais une information à lui seul. Le réglage « Sons » du profil les coupe, appareil par appareil.

Les fichiers sont dans `public/sounds/`, découpés, filtrés et ajustés en volume :

- [Work With Sounds](https://commons.wikimedia.org/wiki/File:WWS_Sparklingwineopeningpouringandmakingatoast.ogg) : prise de son Boštjan Troha, Technical Museum of Slovenia, CC BY 4.0. La licence impose de garder le crédit affiché dans le profil.
- [Pouring iced tea](https://commons.wikimedia.org/wiki/File:Pouring_iced_tea.ogg) : chocoholic (PDSounds), domaine public.

## 7. Contenu du dashboard

Priorité et ordre mobile proposés :

1. Une seule priorité claire : prochaine bouteille à boire ou appel à ajouter la première référence.
2. Trois chiffres maximum : bouteilles en stock, références, valeur d’achat ; le nombre à maturité peut remplacer une statistique moins utile sur petit écran.
3. « À déguster maintenant » — fenêtre ouverte et stock strictement positif.
4. « À surveiller » — approche de la fin de garde selon la marge utilisateur.
5. « Encore trop jeunes » — fenêtre pas encore ouverte.
6. Derniers ajouts et dernières dégustations, sous forme de listes compactes.

Les sections sans résultats ne disparaissent pas si leur présence apporte du contexte : un état vide court explique pourquoi et propose une action pertinente. Aucun chiffre fictif n’est utilisé pendant le chargement ou en cas d’erreur API.

## 8. Statuts de dégustation

| Statut | Présentation |
|---|---|
| Trop jeune | Libellé + date/année de début ; ton neutre/informatif. |
| À maturité | Libellé explicite et ton olive de succès ; bouteille recommandable si son stock est positif. |
| À boire prochainement | Libellé + année de fin et niveau d’attention ambre. |
| Dépassé | Libellé + fenêtre terminée ; ton de prudence, sans prétendre que le vin est nécessairement impropre à boire. |
| Épuisé | Quantité zéro affichée comme telle ; la fiche et l’historique restent accessibles, aucune recommandation possible. |

Le calcul et la marge sont expliqués dans `ARCHITECTURE.md`. Les années de garde sont des estimations modifiables et ne constituent pas une promesse de qualité.

## 9. Accessibilité et mouvement

- Cibles tactiles ≥ 44 px, focus clavier visible, formulaires avec libellés explicites, erreurs reliées aux champs et annonce des changements de stock/statut.
- Dialogues Aura `Sheet` : focus piégé puis restitué, fermeture `Échap`, scroll de fond verrouillé ; conserver un titre accessible.
- Contraste AA sur fond crème et mode sombre ; statut toujours écrit en toutes lettres.
- Respect de `prefers-reduced-motion` via Aura ; transitions limitées aux changements d’état utiles.
- Caméra et notifications push demandent une permission au moment où la fonction est sollicitée, avec une alternative manuelle.
- Les graphiques exposent aussi les valeurs sous forme de texte/tableau ; aucun sens ne repose exclusivement sur le rouge/vert.

## 10. Parcours et retours d’interface

### Premiers pas (tutoriel)

À la première connexion d’un compte sans bouteille, un écran de bienvenue présente les trois promesses de VINORA. L’accueil affiche ensuite la carte **Premiers pas** : décrire sa cave, ajouter une bouteille, la ranger sur une étagère, comprendre la fenêtre de garde. L’ordre est imposé, les étapes suivantes disent pourquoi elles attendent. Chaque étape est validée par l’action réelle (emplacements créés, référence enregistrée, stock positif), et une bulle à la fois pointe l’élément concerné, sans bloquer l’écran ; « Passer le tuto » reste toujours visible. Décrire sa cave crée aussi les emplacements « Ma cave » et « Étagère n · affectation ». Un compte qui avait déjà des bouteilles ne voit pas le tutoriel ; Profil › Aide › **Revoir le tutoriel** le relance. Maquette : `maquette-tutoriel.html`.

### Ajouter une bouteille

Depuis **Scanner**, le scan ou la recherche manuelle propose les données disponibles ; l’utilisateur les corrige, saisit les informations d’achat et confirme l’emplacement. Après succès, VINORA indique la quantité réellement ajoutée et propose d’ouvrir la fiche. Un EAN inconnu ouvre le même formulaire sans bloquer la saisie manuelle.

### Déguster une bouteille

Depuis une recommandation ou une fiche avec stock, l’utilisateur choisit éventuellement le lot, vérifie la quantité à retirer, ajoute note/commentaire/accompagnement, puis confirme. Le succès présente le nouveau stock et ajoute l’entrée à l’historique. Une rupture de stock concurrente annule l’opération et demande de recharger, sans perdre la dégustation saisie.

### Choisir une bouteille

Le conseiller demande le plat ou l’occasion (saisie libre ou raccourcis) puis affiche **l’accord idéal** avant tout résultat : « Avec ce plat, tel type de vin s’accorderait le mieux », avec une explication concrète et 3 à 4 vins qui existent même s’ils ne sont pas dans la cave. Il propose ensuite les bouteilles réellement disponibles, classées par affinité décroissante avec l’accord idéal ; chaque ligne porte une mention (Très bon / Bon / Possible), le stock, le statut de garde et une raison lisible. Une fenêtre fermée est signalée et ne reçoit jamais la meilleure mention. S’il n’y a aucune bouteille en stock, le dire explicitement et renvoyer vers les vins à découvrir plutôt que recommander une bouteille épuisée.

### Gérer une alerte

Une alerte in-app ouvre directement la fiche. Une notification push reste courte, nomme le vin/millésime et mène à une route interne. Les préférences et la marge de maturité sont réglables ; aucun push n’est activé sans consentement.

## 11. États à concevoir systématiquement

- Chargement initial et chargement partiel d’une section.
- Inventaire vide, filtre sans résultat, cave sans bouteille à maturité.
- Réseau indisponible : signalement clair ; aucune mutation optimiste ne prétend avoir décrémenté le stock sans confirmation serveur.
- Scanner sans permission, navigateur incompatible, EAN inconnu et API publique indisponible.
- Stock insuffisant, emplacement archivé, conflit de modification et erreur de sauvegarde d’image.
- PWA installable, déjà installée, push non disponible, permission refusée et VAPID non configuré.

## 12. Interdits visuels

- Dégradé violet/rose générique, halos néon, glassmorphism sur le contenu ou ombres excessives.
- Emojis comme icônes, photos décoratives sans rapport ou faux avis/données.
- Plus de cinq onglets, plusieurs cartes héros, cartes imbriquées ou mur de statistiques.
- Couleurs hexadécimales dans les composants métier, troisième police ou typographie de corps trop petite.
- Micro-animations permanentes, animations de chaque section au scroll ou effets qui retardent une action.
