# VINORA

Application personnelle de gestion de cave à vin, fondée sur Aura 0.5.0.

## Démarrage local

Prérequis : Node.js 22.5 ou supérieur.

```bash
npm install
cp .env.example .env
```

Renseigner dans `.env` un `AUTH_SECRET` aléatoire d’au moins 32 caractères et un `AUTH_REGISTRATION_CODE` privé d’au moins 16 caractères. Le premier compte se crée depuis un terminal avec `npm run auth:bootstrap`. Pour partager l’application avec des amis, donne-leur ce code d’invitation : chacun crée son compte depuis « Créer un compte » sur l’écran de connexion, vérifie son email par OTP et dispose de sa propre cave. Le code n’est jamais envoyé dans le bundle React ; il est comparé côté serveur. En développement, les OTP sont envoyés dans la console du serveur.

En touchant le **logo VINORA** en haut de l’écran, chacun ouvre sa page Profil : modifier son nom affiché, changer son mot de passe, activer les notifications, installer la PWA et se déconnecter pour laisser un autre compte prendre le relais sur le même appareil. La navigation garde trois onglets : Accueil, Scanner, Ma cave.

Le scanner peut en option préremplir les années de garde via [grapeminds](https://grapeminds.eu/wine-api) : créer une clé gratuite et la mettre dans `GRAPEMINDS_API_KEY`. Sans clé, la recherche par nom renvoie une erreur explicite et la saisie manuelle reste disponible. L’EAN continue d’être résolu via Open Food Facts, qui ne fournit ni millésime ni fenêtre de garde. La lecture d’étiquette tourne dans le navigateur (Tesseract.js, sans clé). Ses ressources (worker, moteur WASM, modèles fra/eng, ~10 Mo) sont hébergées sur le même origine via `npm run ocr:assets`, automatiquement avant `npm run dev` et `npm run build` : le CSP de production reste strict et aucun CDN n’est nécessaire. Elles ne sont pas précachées par la PWA et sont chargées au premier usage.

```bash
npm run dev
```

L’application et l’API sont servies sur `http://localhost:3000`.

## Mode courses (scan multiple en supermarché)

Depuis l’onglet Scanner, l’interrupteur **Mode courses** garde la caméra ouverte : chaque EAN lu s’ajoute à une session et une vibration confirme la lecture. Le mode de capture (EAN ou photo) se choisit dans les deux cartes juste au-dessus. Un même EAN scanné plusieurs fois ne compte qu’une référence (le nombre de bouteilles vues est affiché à titre indicatif). Si l’EAN est déjà dans ta cave, la bouteille est marquée « Déjà en cave » au lieu d’être dupliquée.

Les scans sont d’abord enregistrés **localement** (IndexedDB) : ils survivent à une perte de réseau et à la fermeture de l’application. Le bouton **Enregistrer** envoie les références à l’API quand la connexion est disponible ; la synchronisation reprend aussi automatiquement au retour en ligne. Chaque référence utilise une clé d’idempotence stable, donc une coupure réseau au moment de l’envoi ne crée pas de doublon.

Le mode courses accepte aussi la **photo de la bouteille entière** : la recherche visuelle la compare aux étiquettes déjà indexées (les bouteilles déjà en cave sont reconnues), puis l’étiquette est lue par OCR en repli. Deux photos sans EAN restent deux références distinctes. Un nom provisoire (« Vin à identifier ») n’est jamais enregistré tel quel : la fiche passe en erreur et demande une correction.

Le mode courses ne crée **que des références de vin**, sans achat ni stock. Les noms proposés par Open Food Facts ou l’OCR restent corrigeables un par un avant l’enregistrement ; sans réseau, la fiche provisoire peut être corrigée plus tard depuis la cave.

### Appareil photo « bouteille »

Le sélecteur **Code-barres EAN / Photo bouteille** change de mode de capture. En mode photo, un détecteur d'objets COCO-SSD tourne dans le navigateur : la caméra reste ouverte, un cadre matérialise la zone cible et **la photo se déclenche dès qu'une bouteille y reste stable** (~0,7 s). Un obturateur manuel reste disponible. Le modèle (classe « bottle ») est téléchargé une fois par `npm run detect:assets` et servi depuis la même origine ; aucune image n'est envoyée pour la détection elle-même.

La photo retenue est ensuite analysée : recherche visuelle parmi les bouteilles déjà en cave, puis lecture d'étiquette. Les correspondances sous le seuil (par exemple 80 %) sont proposées à la confirmation d'un clic plutôt que rejetées. Chaque photo est conservée dans la file locale puis envoyée à la synchronisation : elle est indexée avec la nouvelle référence, ou ajoutée à l'index de la bouteille reconnue. Plus une bouteille est photographiée, plus sa reconnaissance s'améliore.

L'OCR a été renforcé : redressement, agrandissement et contraste avant Tesseract, puis séparation **producteur / cuvée / appellation / région / millésime** — une ligne d'appellation comme « COTEAUX VARO » n'est plus prise pour le nom du vin. La recherche visuelle utilise désormais les mêmes trois recadrages à l'indexation et à la requête, ce qui corrige l'écart de score entre une photo indexée et une photo prise en rayon.

`npm run test:shopping` et `npm run test:detection` couvrent la file locale et la logique du cadre.

La photo finale est prise en meilleure résolution via `ImageCapture.takePhoto()` quand le navigateur le permet (le flux vidéo reste à 1280×720 pour la détection). Un contrôle qualité local (`src/features/scanner/image-quality.ts`) analyse netteté (variance du Laplacien), exposition, reflets saturés et résolution : les photos inutilisables sont refusées, les photos moyennes sont signalées avant envoi. Sans EAN, un scan photo est identifié et enrichi au moment de la synchronisation (nom, couleur, garde, service).

## Spiritueux

Depuis **Ma cave**, la bascule **Vins / Spiritueux** ouvre la page **Mes spiritueux** sans ajouter d’onglet. Chaque référence porte sa famille (whisky, rhum, cognac, gin, liqueur, autre), son type, sa distillerie, son origine, son âge, son degré, sa contenance, son fût, son année d’embouteillage, son emplacement et son prix. Le stock distingue les **bouteilles scellées** et les **bouteilles entamées** dont le niveau restant (en %) est suivi ; il n’y a pas de fenêtre de garde pour les spiritueux.

La fiche permet d’**ouvrir une scellée** (nouvelle bouteille entamée à 100 %), d’**ajouter du stock** et d’enregistrer une **dégustation** : choix de la bouteille entamée ou d’une scellée à ouvrir, niveau restant après la dégustation, note sur 10, moment (digestif, café, cigare, cocktail, dessert, entre amis) et commentaire. Chaque mutation de stock utilise une clé d’idempotence ; l’archivage d’une référence solde le stock en conservant l’historique. Les routes `/api/spirits`, `/api/spirits-summary`, `/api/spirits/:id`, `/api/spirits/:id/open`, `/api/spirits/:id/stock` et `/api/spirits/:id/tastings` sont couvertes par `server/api/spirits.test.ts`.

Un spiritueux peut être marqué comme **cadeau** avec le switch « C’est un cadeau » à l’ajout et à la modification, accompagné de précisions facultatives « Offert par » et « Occasion ». Le résumé du bar indique le nombre de cadeaux (références non archivées), la liste et la fiche portent un repère Cadeau, et la puce **Cadeaux** filtre le bar via `GET /api/spirits?gift=true`.

## Collecte dataset (entraînement détecteur / identification)

Depuis l’onglet Scanner, le bouton **Collecte dataset** ouvre un mode de capture guidée en magasin (face, contre-étiquette, goulot, bouteille entière, photo de rayon avec boîtes annotables au doigt). **Rien n’est ajouté à la cave** : les échantillons sont stockés dans une file locale IndexedDB puis envoyés à `/api/dataset/` avec idempotence, pré-labellisés automatiquement (`auto`, jamais `confirmed` sans validation explicite) et exportables en ZIP (`manifest.jsonl` + images + annotations COCO ou YOLO). Les photos sont ré-encodées sans EXIF/GPS et l’export est réservé au propriétaire.

Le détecteur de bouteilles est remplaçable (`BottleDetector`) : COCO-SSD multi-bouteilles par défaut, sans cadre fixe obligatoire. Le catalogue visuel partagé anonyme est alimenté uniquement par les échantillons de bouteille confirmés, avec l’index personnel prioritaire. La clé de cache catalogue normalise accents, casse, ponctuation et abréviations (`Ch.` → `Château`), et une fiche issue d’un repli IA est ré-enrichie dès que l’IA redevient disponible.

Évaluation et calibrage du seuil visuel (`VISUAL_MATCH_THRESHOLD`, 0,95 par défaut après calibrage, à recalibrer sur de vraies photos) :

```bash
npm run eval:identify            # pipeline avec fakes hors-ligne
npm run eval:identify -- --live  # vrai LLM Vision + enrichissement + Open Food Facts
npm run eval:visual              # top-1/top-3 + courbe score → précision
```

Détails du format et des décisions : [`docs/dataset.md`](docs/dataset.md) et [`eval/README.md`](eval/README.md).

## Intégration Orion (compteur de bouteilles)

Pour afficher le nombre de bouteilles de la cave dans la fiche **Cave à vin**
d'Orion, définir dans `.env` un jeton partagé `ORION_BRIDGE_TOKEN` (au moins
32 caractères, identique à `VINORA_API_TOKEN` côté Orion). Vinora expose alors
`GET /api/integrations/orion/summary`, protégé par
`Authorization: Bearer <jeton>`, qui renvoie `bottlesCount`, `referenceCount`
et `updatedAt` pour les vins non archivés. Sans jeton, la route n'est pas
montée.

## Jeux, calendrier, bilan et partage

L’accueil propose quatre accès directs, également disponibles depuis le profil pour le partage :

- **Quiz du sommelier** (`GET /api/games/quiz`) : questions générées depuis les régions, cépages et millésimes de ta cave, avec un repli de culture générale quand la cave est encore petite. Score, série de bonnes réponses et lien vers la fiche du vin.
- **Bingo des cépages** (`GET /api/games/bingo`) : seize cases cochées automatiquement lorsqu’une dégustation est enregistrée pour un vin contenant ce cépage. Les cases « goûté ailleurs » sont mémorisées localement sur l’appareil.
- **Calendrier de garde** (`GET /api/calendar`) : frise de l’année précédente aux cinq prochaines années avec ouverture, apogée, dernière année et fin de fenêtre pour chaque bouteille en stock.
- **Santé de la cave** (`GET /api/cellar-health`) : score sur 100 et six repères (régions, cépages, couleurs, bouteilles prêtes, millésimes, profondeur) avec une suggestion par axe. Ce sont des indicateurs personnels, pas des notes de qualité.

Le **partage entre amis** (`/api/friends`) fonctionne par code : depuis Profil → Amis et caves partagées, crée un code à transmettre (cinq codes actifs maximum, révocables) ; l’autre compte le saisit pour obtenir un accès **en lecture seule** à ta cave. Chaque campagne peut retirer l’accès. Les routes `/api/friends/:id/summary` et `/api/friends/:id/bottles/:bottleId` vérifient le partage côté serveur : aucun ami ne peut modifier la cave d’un autre compte. Les tentatives de saisie sont limitées par débit ; un code révoqué ne peut plus être utilisé et un partage supprimé coupe immédiatement l’accès.

## Base de données et vérifications

Les migrations SQL versionnées de `server/db/migrations/` sont appliquées au démarrage. Une migration déjà appliquée est immuable : toute évolution du schéma doit être ajoutée dans un nouveau fichier numéroté.

```bash
npm run typecheck
npm test
npm run build
npm run smoke:server
```

## Sauvegarde et restauration

`npm run backup` crée un snapshot cohérent de SQLite avec `node:sqlite backup()`, copie les photos et écrit un manifeste avec empreinte SHA-256. `BACKUP_RETENTION` limite le nombre de générations conservées (14 par défaut).

Pour restaurer, arrêter le serveur puis :

```bash
npm run restore -- 2026-03-01T10-00-00-000Z
```

Le nom doit correspondre exactement à un répertoire de `BACKUP_DIR`. La restauration vérifie l’empreinte avant d’écraser la base et les images. Relancer le serveur ensuite pour reprendre les migrations.

## Déploiement ORION

`Dockerfile` et `docker-compose.yml` construisent une image Node 22 non-root qui sert l’application et l’API sur le port 3000. Les volumes persistants séparent la base, les photos et les sauvegardes. Le réseau externe du reverse proxy est configurable via `PROXY_NETWORK` (par défaut `proxy`). Ne pas modifier les autres conteneurs d’ORION.

Variables à fournir dans `.env` en production : `AUTH_SECRET`, `AUTH_REGISTRATION_CODE`, `APP_ORIGIN=https://cave.martylab.fr`, un mailer OTP (`BREVO_API_KEY` + `BREVO_SENDER_EMAIL`, ou `RESEND_API_KEY` + `MAIL_FROM`) et les trois variables VAPID pour activer les push. Le domaine `cave.martylab.fr` doit être configuré dans le reverse proxy existant ; ce dépôt ne le modifie pas.

## Déploiement Cloudflare Tunnel

Pour une instance OCI derrière le tunnel Cloudflare existant `OCI_martylab`, `deploy/cloudflare/` fournit un compose qui ne contient que `vinora` : **aucun port entrant à ouvrir**, aucun `cloudflared` à installer, aucun jeton de tunnel. Le conteneur rejoint le réseau Docker partagé sous l’alias `vinora-app-1`, attendu par la route Cloudflare, et `APP_ORIGIN` y est fixé à `https://vinora.martylab.fr`. La procédure complète est dans [`deploy/cloudflare/README.md`](deploy/cloudflare/README.md).

```bash
docker compose -f deploy/cloudflare/compose.yaml up -d --build
```

Le premier compte se crée ensuite dans le conteneur, une seule fois, avec `BOOTSTRAP_EMAIL` et `BOOTSTRAP_PASSWORD` :

```bash
docker compose -f deploy/cloudflare/compose.yaml exec -T \
  -e BOOTSTRAP_EMAIL="proprietaire@exemple.fr" \
  -e BOOTSTRAP_PASSWORD="…" \
  vinora node dist/server/auth/bootstrap-owner.mjs
```

Dans ce mode, `AUTH_TRUST_CF_IP=1` fait utiliser `CF-Connecting-IP` pour le rate limiting au lieu de l’IP du tunnel. Les scripts de `scripts/` (bootstrap interactif, sauvegarde locale) nécessitent `tsx` et ne sont pas copiés dans l’image : en production, utiliser les CLI compilés `dist/server/auth/bootstrap-owner.mjs`, `dist/server/backup/backup-service-cli.js` et `dist/server/backup/restore-cli.mjs`.

La direction artistique et les décisions d’architecture sont décrites dans `DESIGN.md` et `ARCHITECTURE.md`.
