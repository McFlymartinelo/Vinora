# VINORA — architecture fonctionnelle et technique

**Statut :** conception cible, mise à jour pendant la Phase 4. Les éléments implémentés et ceux restant à faire sont distingués ci-dessous.

## 1. Objectifs et contraintes

- Application personnelle, d’abord utilisée sur Android, également utilisable sur ordinateur.
- Accès privé, servi sous une origine HTTPS derrière le reverse proxy d’ORION.
- Aura 0.5.0 reste la fondation UI, Auth et Notify ; les adaptations métier restent dans Vinora.
- Node.js ≥ 22.5, React/TypeScript/Vite, Express/TypeScript et SQLite via `node:sqlite`.
- Données modestes, une instance applicative et une base SQLite persistante ; aucune dépendance à un ORM.
- Une référence de vin ne porte ni quantité ni achat : les achats, les positions de stock et les dégustations ont leur propre historique.

## 2. État de l’implémentation

Le socle de Phase 2 démarre un serveur Express/TypeScript, sert React via Vite en développement et `dist/client` en production, initialise Auth/Notify Aura, applique des en-têtes HTTP et raccorde les providers Aura.

Les migrations versionnées `0001_aura_auth.sql`, `0002_aura_notify.sql`, `0003_vinora_core.sql` et `0004_visual_index.sql` sont en place ; le bootstrap propriétaire utilise Auth Aura et l’inscription HTTP est ouverte aux amis munis du code d’invitation privé (`AUTH_REGISTRATION_CODE`). La recherche visuelle indexe localement les photos d’étiquettes (encodeur CLIP ViT-B/32 quantifié via ONNX Runtime, vecteurs 512 dimensions dans SQLite) et reconnaît une bouteille déjà en cave avant de se replier sur l’OCR et le catalogue. Les routes de base bouteilles, achats, dégustations, transferts/corrections, emplacements, dashboard, alertes, catalogue EAN, statistiques, recommandations et photos privées sont raccordées. Le Dashboard React affiche les données réelles de son endpoint. L’inventaire propose recherche/filtres, ajout manuel, édition, archivage protégé et fiche détaillée ; le scanner caméra `html5-qrcode` et la recherche Open Food Facts renvoient des suggestions corrigeables. Les formulaires permettent l’achat initial/ultérieur, l’enregistrement d’une dégustation avec retrait atomique et les corrections/transferts idempotents. La gestion des emplacements permet création, édition, déplacement dans l’arbre et archivage uniquement à vide. Le client regroupe les prochaines échéances de maturité/fin de garde, les synchronise avec Aura Notify uniquement si les push sont actifs, puis les resynchronise après mutation et au retour en ligne. Les statistiques agrègent dépenses, stock, achats, consommations et distributions, avec graphiques modulaires et valeurs accessibles sans graphique. Le conseiller déterministe affiche d’abord l’accord idéal pour le plat (type de vin et vins à découvrir), puis classe les bouteilles disponibles par affinité avec cet accord ; une fenêtre fermée est signalée et ne reçoit jamais la meilleure mention. Un module **Spiritueux** distinct (migrations `0012_spirits.sql` et `0013_spirit_gifts.sql`) ajoute les références `spirits`, le stock scellé `spirit_stock`, les bouteilles entamées `spirit_open_bottles`, les dégustations `spirit_tastings` et le repère cadeau (`is_gift`, `gift_from`, `gift_occasion`, compteur du bar et filtre `gift`), accessibles depuis la bascule **Vins / Spiritueux** de Ma cave sans nouvelle destination de navigation : il suit l’âge, le degré, le fût et le niveau restant plutôt que la fenêtre de garde.

Restent pour la Phase 5 : configuration réelle des clés VAPID et essais de livraison push sur Android, vérification responsive/accessibilité/Lighthouse dans un navigateur, installation PWA et essais de bout en bout avec le compte propriétaire. Le contrat OpenAPI et les 14 tests de sécurité sont en place ; les sauvegardes/restauration et Docker sont livrés.

## 3. Décisions techniques

| Sujet | Décision | Justification |
|---|---|---|
| Front et API | Une origine, `/api` pour l’API ; Express sert le build en production et utilise Vite en middleware en développement. | Cookies Auth same-site, configuration simple derrière le proxy et aucun CORS applicatif à ouvrir. |
| Auth | Auth Aura seulement, cookie de session `HttpOnly`, `Secure` en production, OTP et mailer configuré en production. | Ne pas maintenir une seconde implémentation d’authentification. |
| Inscription | Le premier propriétaire est créé par une commande de provisionnement locale. L’inscription HTTP est ensuite ouverte aux seules personnes munies du code privé `AUTH_REGISTRATION_CODE`, saisi dans l’écran Auth Aura. | Chaque ami a son propre compte et donc sa cave isolée par `user_id` ; le secret reste côté serveur et n’est jamais embarqué dans le bundle React. |
| Autorisation | Toutes les données métier ont un `user_id` provenant de la session ; toutes les requêtes de dépôt filtrent par cet identifiant. | Empêche les accès IDOR, même si la première version ne compte qu’un propriétaire. |
| Base | SQLite synchrone `node:sqlite`, fichier sur volume persistant, FK activées, mode WAL, requêtes paramétrées. | Adapté au volume et à l’instance unique ; l’adaptateur SQLite Aura est déjà disponible. |
| Migrations | SQL versionné, table `schema_migrations`, chaque migration appliquée dans une transaction. Pas de Prisma ni d’ORM. | Le schéma reste lisible et permet d’utiliser directement les transactions SQLite nécessaires au stock. |
| Validation API | Schémas Zod côté serveur aux frontières HTTP ; le navigateur peut réutiliser les règles pour l’ergonomie, jamais comme contrôle de sécurité. | Validation runtime typée sans introduire d’ORM ou de framework UI. |
| Documentation API | Contrat OpenAPI 3.1 versionné avec les routes ; Swagger UI désactivée publiquement en production (ou protégée par session). | Répond au besoin de documentation sans exposer de routes sensibles ou d’informations d’exploitation. |
| Rate limit | Aura pour Auth ; `express-rate-limit` à mémoire bornée pour recherche, upload et mutations coûteuses. | Suffisant avec une instance unique ; Redis ne sera nécessaire qu’en cas de multi-instance. |
| Prix | Entiers en centimes et devise EUR pour la première version ; les totaux sont recalculés côté serveur. | Évite les erreurs d’arrondi et reflète le contexte français. Une prise en charge multi-devises nécessiterait une règle de conversion distincte. |
| Images | Flux multipart borné avec Busboy ; décodage/ré-encodage par Sharp en JPEG/WebP autorisés, clé aléatoire, stockage hors du répertoire public ; SQLite ne contient que les métadonnées. | Vérifie que le contenu est réellement une image, limite taille/dimensions et évite l’exécution publique ou les chemins contrôlés par le client. |
| Recherche visuelle | Empreinte locale CLIP ViT-B/32 quantifié (ONNX Runtime, CPU, 512 dimensions) stockée dans `visual_embeddings` ; similarité cosinus et seuil de confiance `VISUAL_MATCH_THRESHOLD` (0,88 par défaut), repli OCR/catalogue en dessous. | Reconnaissance rapide et précise des étiquettes déjà photographiées, sans service tiers ni envoi des photos ; le modèle est téléchargé par `npm run vision:assets` et reste hors du dossier public. |
| Recommandations | Moteur déterministe local, derrière une interface de service remplaçable. | Trois propositions utiles sans abonnement IA ni envoi de notes personnelles à un tiers. |
| Graphiques | Chart.js, import modulaire des seuls contrôleurs nécessaires, avec résumé textuel/tableau accessible en complément. | Couvre barres et répartitions catégorielles sans ajouter de bibliothèque de composants UI. Dépendance à introduire uniquement avec le module Statistiques. |
| Limites d’échelle | Un processus Node, une base SQLite et un seul worker de livraison push. | Cohérent avec l’application personnelle. Plusieurs instances exigeraient un stockage partagé et une coordination des tâches. |

## 4. Architecture d’exécution

```mermaid
flowchart LR
  U[Android / navigateur desktop] -->|HTTPS même origine| RP[Reverse proxy ORION]
  RP --> APP[Express + TypeScript]
  APP --> SPA[React + Aura / PWA]
  APP --> AUTH[Auth Aura]
  APP --> DOM[Services métier Vinora]
  DOM --> DB[(SQLite node:sqlite)]
  AUTH --> DB
  NOTIFY[Notify Aura] --> DB
  APP --> MEDIA[(Volume privé photos)]
  APP --> OFF[Open Food Facts côté serveur]
  NOTIFY --> PUSH[Services Web Push]
```

Les API privées et les images passent par Express après authentification. Seuls les fichiers statiques de l’application et la clé VAPID publique sont publics. Les routes API ne sont jamais incluses dans le cache hors-ligne Workbox.

### Organisation cible

```text
src/
  app/                 # composition, navigation, providers
  features/            # dashboard, cave, scanner, dégustations, profil…
  shared/              # client API, composants métier transverses
  aura/                # copie-in Aura, sans règles métier Vinora
server/
  app.ts               # composition Express et cycle de vie
  db/                  # ouverture SQLite, migrations, transactions
  middleware/          # session, origine/CSRF, erreurs, rate limit
  modules/
    bottles/ purchases/ stock/ tastings/ locations/
    alerts/ statistics/ recommendations/ media/
  integrations/        # Open Food Facts, web-push
```

Cette organisation est une cible de découpage, pas une demande de refactor immédiat : le découpage suivra la livraison des modules et leurs tests.

## 5. Modèle de données

### Diagramme relationnel

```mermaid
erDiagram
  AURA_USERS ||--o{ WINES : owns
  AURA_USERS ||--o{ LOCATIONS : owns
  AURA_USERS ||--o{ PURCHASES : owns
  AURA_USERS ||--o{ MEDIA_ASSETS : owns
  AURA_USERS ||--o| USER_SETTINGS : configures
  WINES ||--o{ WINE_GRAPES : has
  MEDIA_ASSETS o|--o| WINES : labels
  LOCATIONS o|--o{ LOCATIONS : contains
  PURCHASES ||--|{ PURCHASE_LINES : contains
  WINES ||--o{ PURCHASE_LINES : purchased_as
  PURCHASE_LINES ||--o{ STOCK_POSITIONS : stored_at
  LOCATIONS ||--o{ STOCK_POSITIONS : holds
  STOCK_POSITIONS ||--o{ STOCK_MOVEMENTS : records
  WINES ||--o{ TASTINGS : tasted_as
  STOCK_POSITIONS ||--o{ TASTINGS : consumed_from
  TASTINGS o|--o{ STOCK_MOVEMENTS : explains
  AURA_USERS ||--o{ IDEMPOTENCY_KEYS : owns
```

`AURA_USERS` est la table du module Auth Aura. Les tables métier ne dupliquent ni mot de passe, ni rôle, ni token de session.

### Tables métier prévues

| Table | Rôle et champs clés |
|---|---|
| `wines` | Référence : `id`, `user_id`, `name`, `domaine`, `producer`, `appellation`, `region`, `country`, `color` (`red`, `white`, `rose`, `orange`, `other`), `wine_type` (`still`, `sparkling`, `champagne`, `fortified`, `sweet`, `other`), `vintage_year` nullable, `barcode_ean` nullable, `drink_from_year`, `drink_to_year`, `personal_notes`, `label_asset_id`, `created_at`, `updated_at`, `archived_at`. Aucun champ de quantité. |
| `wine_grapes` | Cépages normalisés : `wine_id`, `user_id`, `grape_name`. Contrainte unique par vin et cépage. |
| `locations` | Arbre d’emplacements avec `parent_id`, `kind` (`cellar`, `shelf`, `rack`, `row`, `slot`, `other`), nom, ordre et `archived_at`. Une clé composite garantit que parent et enfant appartiennent au même utilisateur. |
| `purchases` | En-tête d’achat : date, fournisseur, notes, horodatage de création. Un achat peut contenir plusieurs vins. |
| `purchase_lines` | Ligne/lot : référence vin, quantité reçue, prix unitaire en centimes et devise `EUR` (contrainte SQL). Une autre date ou un autre prix crée une nouvelle ligne/achat, pas une modification rétroactive du vin. |
| `stock_positions` | Quantité entière disponible pour un lot dans un emplacement. Un lot peut être réparti sur plusieurs emplacements. `quantity_on_hand >= 0`; le stock d’un vin est la somme des positions actives de ses lignes d’achat. |
| `stock_movements` | Journal append-only : réception, consommation, transfert entrant/sortant ou correction, delta signé, position, horodatage, motif et éventuel `tasting_id`/`transfer_id`. Une correction ne réécrit pas le passé. |
| `tastings` | Dégustation : vin, position/lot consommé, quantité, date, millésime instantané, note `rating_tenths` (0–100 = 0,0–10,0), commentaire et accompagnement. Les lignes restent consultables après épuisement ou archivage du vin. |
| `media_assets` | Métadonnées privées : clé de stockage aléatoire, type détecté, taille, empreinte, date. Aucun nom de fichier fourni par le client n’est utilisé comme chemin. |
| `user_settings` | Fuseau IANA, marge avant fin de garde, préférences et fréquence des rappels. La devise de la première version est EUR. |
| `idempotency_keys` | Clé unique par utilisateur et mutation de stock, empreinte de requête et réponse minimale, pour rendre les reprises réseau de dégustation/achat/ajustement idempotentes. Rétention limitée. |
| `visual_embeddings` | Empreintes visuelles en `BLOB` Float32 little-endian, dimensions, modèle et date ; rattachées à une photo privée (`media_asset_id`) ou directement à une référence (`wine_id`) quand un scan est confirmé. Toutes les requêtes filtrent par `user_id` et `model`. | Retrouver une bouteille de la cave à partir d’une photo sans OCR ni réseau, et enrichir l’index à chaque photo confirmée. |

L’EAN est interrogé uniquement via l’endpoint Open Food Facts configuré par le serveur (URL fixe, délai maximal, réponse bornée et champs autorisés). Le serveur ne récupère jamais une URL fournie par le client, afin de ne pas créer un proxy SSRF.

Les tables métier portent toutes `user_id`. Lorsque c’est possible, les relations SQLite utilisent aussi des clés étrangères composites `(id, user_id)` afin qu’une référence croisée entre utilisateurs soit refusée par la base, en plus du contrôle applicatif.

### Contraintes et invariants

- EAN validé côté serveur (format EAN-8/13/14), stocké en texte pour préserver les zéros ; unicité par utilisateur lorsqu’il est présent.
- `drink_from_year <= drink_to_year`; années valides bornées à une plage raisonnable. Millésime nul permis pour les vins sans millésime.
- Prix en centimes et quantités en entiers positifs à la réception ; aucune quantité négative ou flottante.
- `stock_positions` est la projection modifiable du stock actuel ; `stock_movements` en conserve l’explication historique. Aucun stock n’est stocké dans `wines`.
- Achats et dégustations ne sont pas supprimés en cascade. L’archivage d’un vin ne détruit ni sa fiche ni son historique ; si un stock demeure, l’archivage est refusé avec `409` jusqu’à résolution explicite du stock.
- Une suppression d’emplacement est refusée s’il contient du stock ou des sous-emplacements ; proposer d’abord un transfert.
- Une transaction de dégustation vérifie et décrémente la position, insère la dégustation et son mouvement dans la même transaction `BEGIN IMMEDIATE`. Si la position n’a plus la quantité attendue, tout est annulé et l’API répond `409`.
- Un transfert produit deux mouvements liés par `transfer_id` dans la même transaction, sans changement du stock total.

### Fenêtre de dégustation

Calcul côté serveur, avec l’année civile du fuseau configuré :

1. `current_year < drink_from_year` → **TROP JEUNE**.
2. `current_year > drink_to_year` → **DÉPASSÉ**.
3. Sinon, si `current_year >= drink_to_year - warning_years` → **À BOIRE PROCHAINEMENT**.
4. Sinon → **À MATURITÉ**.

La marge `warning_years` est configurable (valeur initiale proposée : 2 ans). Les bornes sont inclusives ; la marge n’altère jamais les années saisies. Cette classification est une estimation, modifiable manuellement sur la fiche.

## 6. API REST cible

Toutes les routes Vinora sont sous `/api`, JSON UTF-8, session obligatoire sauf indication contraire, validation serveur et filtrage par `user_id` dérivé de la session. Format d’erreur commun : `{ "error": "…", "code": "…" }`.

### Ressources principales

| Méthode | Route | Fonction et règles |
|---|---|---|
| `GET` | `/api/dashboard` | Résumé réel : total, références, valeur d’achat, couleurs et sections de maturité/activité. |
| `GET` | `/api/bottles` | Inventaire paginé ; filtres `q`, `color`, `region`, `vintage`, `drink_status`, `location_id`, `in_stock`, `sort`, `cursor`, `limit` (maximum 100). |
| `POST` | `/api/bottles` | Créer une référence uniquement ; ne crée pas implicitement de stock. Peut accepter un achat initial optionnel, validé et créé dans la même transaction. `Idempotency-Key` optionnel pour la file du mode courses ; un EAN déjà référencé renvoie `409 duplicate_ean`. |
| `GET` | `/api/bottles/by-ean/:ean` | Vérifier si un EAN est déjà référencé pour l’utilisateur (mode courses), sans créer de référence. |
| `POST` | `/api/catalog/visual-search/confirm` | Ajoute trois empreintes (image + deux zones) à une référence ; chaque photo confirmée enrichit l’index. |
| `GET` | `/api/bottles/:id` | Détail, statut de garde, stock agrégé, lots, emplacements, achats et dégustations paginés. |
| `PUT` | `/api/bottles/:id` | Remplacement validé des informations éditables ; pas de modification silencieuse des achats ou du journal. |
| `DELETE` | `/api/bottles/:id` | Archivage logique ; refus si stock restant. Aucun effacement de l’historique. |
| `GET` | `/api/purchases` | Historique paginé et filtrable par période, vin ou fournisseur. |
| `POST` | `/api/purchases` | Créer un achat et ses lignes ; création de positions et mouvements de réception atomique. `Idempotency-Key` obligatoire. |
| `GET` | `/api/tastings` | Historique paginé, filtrable par note, période, vin et couleur. |
| `POST` | `/api/tastings` | Consommer et enregistrer dans une transaction atomique ; la position source doit appartenir à l’utilisateur et avoir un stock suffisant. Idempotency-Key requis. |
| `GET` | `/api/tastings/:id` | Détail d’une dégustation, limité à son propriétaire. |
| `POST` | `/api/stock/adjustments` | Correction explicite avec quantité entière et motif ; journalise un mouvement, sans écraser l’historique. Idempotency-Key requis. |
| `POST` | `/api/stock/transfers` | Déplacer des unités entre emplacements ; paire de mouvements dans une transaction. `Idempotency-Key` obligatoire. |
| `GET` | `/api/locations` | Arbre des emplacements, quantités agrégées et recherche. |
| `POST` | `/api/locations` | Créer un emplacement et valider le parent dans le périmètre utilisateur. |
| `PUT` | `/api/locations/:id` | Renommer, réordonner ou déplacer après vérification des cycles et du propriétaire. |
| `DELETE` | `/api/locations/:id` | Archivage logique si emplacement vide ; sinon `409`. |
| `GET` | `/api/alerts` | Alertes calculées à partir des fenêtres, de la marge configurée et du stock positif. |
| `GET` | `/api/statistics?from=&to=` | Agrégats protégés : dépenses, achats, consommations, régions, couleurs, millésimes, domaines et notes. |
| `POST` | `/api/recommendations` | Accord idéal (`ideal`), vins à découvrir (`discoveries`, dont ceux déjà en cave sont signalés) et bouteilles disponibles classées (`ranked`) ; aucune bouteille avec stock nul, aucune donnée envoyée à un tiers. |
| `POST` | `/api/catalog/barcode-lookup` | Recherche serveur Open Food Facts avec EAN validé, délai réseau, rate limit et résultat considéré comme non fiable/modifiable. |
| `POST` | `/api/media` | Upload authentifié et borné de photo ; vérification du type réel, ré-encodage, stockage privé. |
| `GET` | `/api/media/:id` | Servir une image uniquement après vérification de session et propriétaire. |
| `GET` | `/api/health` | Contrôle d’état minimal, sans chemin disque, secret ou détail de configuration. |

Les listes répondent avec `{ data, page: { nextCursor, hasMore } }`. Les mutations invalides renvoient `400`, ressource absente/hors périmètre `404` (pas de révélation IDOR), stock insuffisant/conflit `409`, session absente `401` et limite dépassée `429`.

Le contrat OpenAPI documente méthodes, paramètres, schémas de réponse, erreurs, cookies et règles de pagination. Il est mis à jour avec chaque route et vérifié par CI. L’interface Swagger est réservée au développement ou aux utilisateurs authentifiés.

### Routes Aura déjà raccordées en Phase 2

- Auth : `/api/auth/*` selon le contrat Aura, avec cookies et OTP.
- Push : `GET /api/push/vapid` public ; `POST /api/push/subscribe`, `/unsubscribe`, `/test` protégés.
- Calendrier Aura : `GET` et `POST /api/notifications/schedule`, protégés.

La clé VAPID publique peut être envoyée au client ; la clé privée reste serveur. Les notifications in-app utilisent Notify Aura et ne nécessitent pas de route métier additionnelle.

## 7. Organisation fonctionnelle et navigation

La navigation mobile reste à trois onglets : **Accueil**, **Scanner** (action centrale), **Ma cave**. Le **Profil** s’ouvre en touchant le logo dans l’en-tête, avec un bouton « Accueil » pour en revenir ; il n’occupe donc pas d’onglet. Alertes, statistiques et conseiller sont accessibles depuis l’accueil sans ajouter d’onglets. Desktop conserve les mêmes destinations dans une navigation latérale ou supérieure.

| Écran | Contenu principal | Action primaire |
|---|---|---|
| Accueil | 3 indicateurs maximum, priorité de dégustation et sections maturité, à surveiller, trop jeune, derniers ajouts/dégustations. | Voir/choisir une bouteille. |
| Ma cave | Recherche, filtres, tri, liste avec quantité, emplacement et statut de garde. | Ajouter une référence. |
| Scanner | Caméra EAN, appareil photo avec détecteur COCO-SSD local et cadre de bouteille (déclenchement automatique + obturateur), lecture d’étiquette (OCR serveur enrichi), recherche par nom (grapeminds), préremplissage corrigeable. Mode courses : scan continu, file locale IndexedDB et synchronisation différée, références seules. | Confirmer l’ajout ou la recherche ; dans le mode courses, enregistrer la session. |
| Fiche bouteille | Référence, stock par lot/emplacement, fenêtre, achats, mouvements et dégustations. | Déguster ou modifier. |
| Dégustations | Historique et formulaire de consommation avec note, commentaire et accompagnement. | Enregistrer la dégustation. |
| Emplacements | Arbre cave/étagère/casier/rangée/position et stock local. | Ajouter ou déplacer. |
| Conseiller | Contexte libre ou raccourcis (« raclette », « poisson grillé ») ; bandeau « accord idéal », 4 vins à découvrir, puis bouteilles en stock classées avec mention, score et raison. | Sélectionner une proposition. |
| Alertes | À maturité, bientôt à boire, dépassé ; action vers la fiche. | Ouvrir la bouteille concernée. |
| Statistiques | Valeur, dépenses, achats/consommations et distributions. | Changer la période. |
| Profil / réglages | Identité Auth (email, vérification), nom affiché, mot de passe, notifications, installation PWA et déconnexion pour changer de profil. | Enregistrer les préférences. |

## 8. Parcours utilisateurs cibles

### Provision initiale et connexion

1. L’opérateur provisionne le premier compte via un outil local, puis partage le code d’invitation `AUTH_REGISTRATION_CODE` avec les amis autorisés.
2. Chaque ami crée son compte depuis « Créer un compte » avec ce code, puis se connecte avec Auth Aura et vérifie l’OTP email. Les données sont filtrées par `user_id` : chaque profil voit sa seule cave.
3. Il active les push de manière explicite, depuis la page Profil ouverte par le logo, lorsque HTTPS/VAPID/navigateur sont prêts. Un bouton « Se déconnecter » permet de changer de profil sur le même appareil.

### Ajouter une nouvelle référence et un achat

1. Depuis Scanner, lire l’EAN ou choisir la saisie manuelle.
2. Le serveur interroge Open Food Facts ; le résultat n’est qu’une proposition, l’utilisateur corrige les données et le millésime.
3. Renseigner fenêtre de garde, quantité achetée, date, prix unitaire, fournisseur et emplacement.
4. Créer référence, achat et stock dans une seule transaction si l’opération est proposée comme ajout complet ; l’historique conserve chaque achat distinct.

### Ajouter plusieurs bouteilles en magasin (mode courses)

1. Activer le mode courses depuis l’onglet Scanner : la caméra reste ouverte et vibre à chaque lecture.
2. Chaque EAN alimente une référence en attente ; les lectures répétées du même code fusionnent, et un EAN déjà en cave est signalé sans duplication. En mode photo, le détecteur local déclenche la capture dès qu'une bouteille est cadrée et stable ; la photo est comparée à l'index visuel avec les mêmes recadrages qu'à l'indexation, les correspondances proches sont proposées à la confirmation, puis l'OCR structuré (producteur, cuvée, appellation, région, millésime) prend le relais. Sans EAN, deux photos restent deux références distinctes.
3. Si le réseau est absent, la session reste dans IndexedDB ; les noms provisoires et les fenêtres de garde par défaut restent corrigeables. Un nom provisoire bloque l’enregistrement tant qu’il n’est pas corrigé.
4. À la demande ou au retour en ligne, la file est envoyée à `POST /api/bottles` avec une clé d’idempotence par scan ; seules des références sont créées, aucune quantité ni achat.

### Déguster

1. Ouvrir une bouteille recommandée ou une fiche avec stock disponible.
2. Choisir lot/emplacement si plusieurs options, indiquer quantité consommée, note et détails facultatifs.
3. Le serveur valide le propriétaire et le stock, puis écrit dégustation et mouvement et décrémente la position atomiquement.
4. La fiche reste visible même lorsque le stock tombe à zéro.

### Déplacer ou corriger le stock

1. Choisir source, destination ou correction et saisir une quantité entière.
2. En cas de transfert, le serveur vérifie la source et crée deux mouvements opposés dans une transaction.
3. Toute erreur/concurrence annule l’ensemble ; l’utilisateur voit un conflit explicite plutôt qu’un stock négatif.

### Notifications de garde

1. L’API fournit l’état de maturité selon l’année, le fuseau et la marge.
2. Le client calcule une liste déterministe d’échéances et la synchronise avec Aura Notify à l’ouverture et après modification pertinente.
3. Chaque échéance utilise une clé et un `tag` stables (vin + type d’alerte + année) ; le serveur `sendDue()` effectue l’envoi périodique lorsqu’un sender VAPID est configuré.
4. L’app ne demande jamais la permission push sans action explicite de l’utilisateur.

**Sémantique de livraison :** le calendrier Aura déduplique les clés en base et le tag stable aide le système à remplacer une notification équivalente. Un crash entre l’acceptation par le fournisseur push et le marquage `sent_at` peut toutefois occasionner une nouvelle tentative. La Phase Alertes devra tester ce cas ; une garantie stricte « exactly once » ne peut pas être promise par Web Push.

## 9. Sécurité et stratégie de tests

### Contrôles communs

- Session vérifiée côté serveur sur toute route privée ; `user_id` vient exclusivement de la session.
- Vérification d’origine pour les mutations navigateur, cookie same-site, HTTPS/HSTS en production, CSP, `nosniff` et `no-store` pour les réponses sensibles.
- Corps JSON bornés, validation d’entrée au runtime, listes blanches de propriétés modifiables et erreurs centralisées sans détails sensibles.
- Requêtes préparées ; jamais d’interpolation d’entrée dans SQL, chemins de fichiers, HTML ou URL de redirection.
- Rate limit sur Auth (Aura), puis upload, recherche externe, recommandations et actions de stock.
- Upload à taille limitée, MIME réel/magic bytes, formats autorisés, ré-encodage, nom aléatoire, stockage privé et lecture protégée.
- Secrets uniquement côté serveur ; `.env`, bases, journaux de sauvegarde et uploads ignorés par Git. Aucune valeur `VITE_*` secrète.
- Logs sans mot de passe, OTP, cookie, token, clé VAPID privée, note personnelle ou chemin absolu de stockage.
- Noms/appellations/note utilisateur rendus par échappement React ; pas de `dangerouslySetInnerHTML` sans sanitizer justifié.
- Backups cohérents SQLite : ne jamais copier directement le fichier principal pendant les écritures/WAL. Utiliser une méthode SQLite à snapshot (`VACUUM INTO` vers un fichier neuf, ou API backup supportée par la version retenue), puis vérifier le snapshot et tester la restauration. Les photos immuables sont copiées vers un volume versionné.

### Matrice des 14 catégories Aura

| # | Cas Vinora et contrôle attendu |
|---|---|
| 1 | `/admin` inexistant : réponse 404 ; aucune interface ne donne un privilège serveur. |
| 2 | Changer l’ID bouteille/achat/dégustation/emplacement/photo : contrôle propriétaire dans la requête et tests IDOR. |
| 3 | Inspecter bundle/source maps : aucune clé Resend, `AUTH_SECRET`, code d’inscription ou VAPID privée. |
| 4 | Modifier le prix envoyé : validation entière en centimes et agrégats recomposés côté serveur. |
| 5 | Envoyer `-1`, `0`, décimal, dépassement ou course concurrente : rejet, contrainte SQL, transaction et aucun stock négatif. |
| 6 | Paiement/webhook absent du périmètre : aucune route de paiement exposée. |
| 7 | Coupon/promotion absent du périmètre : aucun calcul commercial côté client. |
| 8 | Envoyer `isAdmin`, `role`, `user_id`, prix calculé ou champ inconnu : liste blanche et refus des champs privilégiés. |
| 9 | Brute force OTP : contrôles Auth Aura, limites/expiration et tests de non-régression. |
| 10 | Prompt injection non applicable au conseiller sans IA ; données Open Food Facts/commentaires restent non fiables si une IA est ajoutée ultérieurement. |
| 11 | Insérer HTML/script dans nom, domaine, commentaire ou accompagnement : rendu échappé, CSP, aucune injection HTML. |
| 12 | Faux type d’étiquette, extension trompeuse, fichier trop lourd ou contenu malformé : validation réelle, limites, ré-encodage et accès privé. |
| 13 | Scanner Git : aucun `.env`, SQLite, image privée, sauvegarde ou secret ; `.env.example` ne contient que des placeholders. |
| 14 | EAN, filtre, tri, commentaire ou ID SQL malformé : requêtes paramétrées et whitelist des colonnes de tri. |

Les tests métier supplémentaires couvrent : idempotence, quantité épuisée, deux dégustations concurrentes, transferts, archives, pagination/filtrage, échéances déterministes, upload, et restauration d’une sauvegarde.

## 10. Exploitation et déploiement cible

- Un conteneur Node non-root derrière le proxy HTTPS existant ; pas de modification automatique des autres services ORION.
- Volumes distincts : `/data` (SQLite et migrations d’état) et `/uploads` (images privées) ; secrets transmis hors image et hors dépôt.
- Healthcheck HTTP minimal ; ports exposés limités au réseau interne du proxy.
- Tâche quotidienne de sauvegarde cohérente, rétention de plusieurs générations, copie hors volume applicatif et exercice de restauration documenté.
- Le processus de notification périodique s’exécute dans l’unique instance. Si plusieurs replicas deviennent nécessaires, basculer le scheduler sur un mécanisme à verrou partagé avant scaling.

## 11. Ordre d’implémentation proposé

1. ✅ Migrations SQL, modèles/repositories initiaux et contraintes d’intégrité.
2. ✅ Garde de session, origine/CSRF, erreurs JSON, validation Zod et rate limit de base ; premiers tests API.
3. ✅ Commande de provisionnement du propriétaire via Auth Aura ; l’OTP réel devra être validé avec le mailer de production.
4. ✅ Dashboard réel et inventaire/fiches : recherche/filtres, création manuelle, édition, archivage protégé et détails.
5. ✅ Achats et dégustations : réception, retrait atomique, historique et clés d’idempotence.
6. ✅ Calcul des fenêtres et calendrier Notify à clés/tags stables ; configuration VAPID et essais de livraison réelle restent à faire.
7. ✅ Scanner caméra, recherche EAN, gestion des emplacements et photos d’étiquettes privées.
8. ✅ Statistiques et graphiques modulaires, puis conseiller déterministe local.
9. ✅ Sauvegardes/restauration cohérentes, Docker, contrat OpenAPI et 14 tests de sécurité ; vérifications finales mobile/PWA en Phase 5.
