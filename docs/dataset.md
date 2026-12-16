# Collecte dataset et évaluation

Ce document décrit les décisions de conception des modes « collecte dataset » et « évaluation » de Vinora.

## Format du dataset

Le format d'échange (export serveur, dépôt `eval/`) est un dossier contenant :

- `manifest.jsonl` : une ligne JSON par échantillon ;
- `images/` : photos ré-encodées en WebP ;
- `annotations/coco.json` **ou** `labels/*.txt` + `labels/classes.txt` (YOLO).

Champs du manifeste (compatibles avec `eval/README.md`) :

`imagePath`, `ean`, `winery`, `name`, `appellation`, `vintage`, `color`, `boxes[]`, `split`.
L'export ajoute `sampleId`, `sessionId`, `kind`, `labelStatus`, `quality` comme métadonnées optionnelles.

Les boîtes sont normalisées (`x, y, width, height ∈ [0,1]`, origine en haut à gauche, `label` optionnel, `score` optionnel).
La couleur est stockée dans le vocabulaire du catalogue (`RED`, `WHITE`, `ROSE`, `SPARKLING`, `SWEET`).

## Stockage et confidentialité

- Décision : les photos de collecte sont stockées dans le répertoire privé `MEDIA_DIR` et référencées par `media_assets` (comme les étiquettes de la cave), sans être ajoutées à l'index visuel personnel.
- Chaque ingestion passe par `sharp().rotate()` puis un ré-encodage WebP **sans métadonnées** : l'orientation EXIF est appliquée mais EXIF/GPS sont supprimés.
- Les tables `dataset_sessions` / `dataset_samples` sont liées au propriétaire par des clés étrangères composées `(id, user_id)` ; toutes les routes filtrent par `user_id`.
- `GET /api/dataset/export` n'exporte que les échantillons du propriétaire authentifié.
- Aucun vin n'est créé dans `wines` par la collecte : le pré-label automatique appelle `identifyWine` avec `extractOnly: true` (EAN Open Food Facts + Vision/OCR), sans enrichissement ni écriture catalogue.
- Un échantillon reste `unlabeled` ou `auto` tant que l'utilisateur ne l'a pas confirmé explicitement (`POST /dataset/samples/:id/confirm` ou PATCH avec `labelStatus: "confirmed"`).

## API `/api/dataset`

| Méthode | Route | Rôle |
| --- | --- | --- |
| `POST` | `/dataset/sessions` | Créer une session (`storeLabel`, `notes`), `Idempotency-Key` optionnel. |
| `GET` | `/dataset/sessions` | Lister ses sessions avec compteur d'échantillons. |
| `PATCH` | `/dataset/sessions/:id/close` | Clôturer une session. |
| `POST` | `/dataset/sessions/:sessionId/samples` | Envoyer une photo multipart (`photo`, `kind`, champs optionnels, `boxes`, `quality`, `autoLabel`), `Idempotency-Key` optionnel. |
| `GET` | `/dataset/samples` | Lister ses échantillons (filtres `sessionId`, `status`, `kind`, `limit`). |
| `PATCH` | `/dataset/samples/:id` | Corriger les champs / boîtes / `labelStatus`. |
| `POST` | `/dataset/samples/:id/confirm` | Confirmer le label. |
| `DELETE` | `/dataset/samples/:id` | Supprimer l'échantillon et sa photo si plus référencée. |
| `GET` | `/dataset/export` | Archive ZIP (`manifest.jsonl`, `images/`, `annotations/coco.json` ou `labels/` YOLO) ; filtres `sessionId`, `status`, `annotations=coco\|yolo`, `split=train\|val\|test`. |

Toutes les routes sont authentifiées et rate-limitées (limite globale `/dataset`, limite d'upload et limite d'export).

## File hors-ligne (frontend)

- `src/features/dataset/dataset-store.ts` : IndexedDB `vinora-dataset` (stores `sessions` et `samples`), repli mémoire si IndexedDB est indisponible. Les photos (`Blob`) restent dans la file locale.
- `src/features/dataset/dataset-model.ts` : modèle pur testé (création, Idempotency-Key stable `dataset-session-*` / `dataset-sample-*`, correction, confirmation, tombstones de suppression, fusion local/serveur, géométrie des boîtes).
- `src/features/dataset/dataset-sync.ts` : crée les sessions, envoie les échantillons avec idempotence, confirme côté serveur les échantillons confirmés localement, pousse les PATCH et suppressions en attente, reprend après coupure réseau.
- `DatasetAutoSync` monte la synchronisation au niveau de l'application (comme le mode courses).

## Contrôle qualité de capture

`src/features/scanner/image-quality.ts` est un module pur (pixels en entrée) :

- résolution minimale (480 px de côté, 300 000 px) : **refus** ;
- photo trop sombre / surexposée : **refus** ;
- netteté par variance du Laplacien, légère sous/surexposition, reflets saturés : **avertissement**.

La photo finale de `BottleCapture` utilise `ImageCapture.takePhoto()` lorsqu'il est disponible pour viser la meilleure résolution tout en gardant le flux vidéo à 1280×720 pour la détection.

## Évaluation et calibrage du seuil visuel

Voir `eval/README.md`. Commandes :

```bash
npm run eval:identify
npm run eval:identify -- --live
npm run eval:visual
npm run test:eval
```

Le jeu de paires d'exemple (`eval/visual-example/pairs.jsonl`) produit un rapport dans `eval/visual-example/report.json` : le seuil par défaut `VISUAL_MATCH_THRESHOLD_DEFAULT` est fixé à **0,95** (seuil minimal pour une précision ≥ 95 % sur ce jeu), au lieu de l'ancien 0,88 non calibré. Il reste surchargeable par `VISUAL_MATCH_THRESHOLD` et devra être recalibré sur de vraies photos de rayons.

## Catalogue visuel partagé et détecteur

- Migration `0010_shared_visual_catalog.sql` : tables `shared_visual_references` et `shared_visual_embeddings`, **sans `user_id`, sans session et sans `media_asset_id`**. Elles ne sont alimentées que par les échantillons de type bouteille (`label`, `back_label`, `neck`, `full_bottle`) au statut `confirmed` avec un nom renseigné ; un hash d'image (`source_hash`) sert uniquement à dédupliquer/retirer l'empreinte.
- La recherche visuelle (`POST /catalog/visual-search`) interroge d'abord l'index personnel ; le catalogue partagé n'est consulté que si aucune bouteille de la cave ne dépasse le seuil. Les candidats partagés portent `source: "shared"` et `wineId: null` (pas de confirmation directe dans une cave).
- Le détecteur est remplaçable via l'interface `BottleDetector` (`src/features/scanner/bottle-detector.ts`) : `setBottleDetector()` permet de brancher un futur modèle YOLO/RT-DETR exporté en ONNX ou TF.js. COCO-SSD reste le défaut, détecte plusieurs bouteilles et le cadre fixe de `BottleCapture` est devenu optionnel (`frame`).
- Clé de cache catalogue : `normalizeWineCacheText` replie accents/casse/ponctuation et harmonise `Ch.`/`Chateaux` → `chateau`, `St` → `saint`, `Ste` → `sainte`. Les fiches `source = "fallback"` sont ré-enrichies à la requête suivante dès que l'IA répond.
- Mode courses : à la synchro, tout scan sans EAN disposant d'une photo passe par `/wines/identify` (photo + query éventuelle) pour récupérer nom, couleur, garde et service avant création de la référence.

## Limites connues et suite

- Les exemples `eval/` sont synthétiques : ils valident le câblage des scripts et des métriques, pas la précision réelle du LLM ou de CLIP. Constituer un jeu réel de plusieurs dizaines de bouteilles par magasin, avec `split` train/val/test disjoint, puis relancer `npm run eval:visual -- --out=eval/visual-example/report.json` pour ajuster `VISUAL_MATCH_THRESHOLD`.
- Le détecteur reste COCO-SSD (classe « bottle ») tant qu'un modèle fine-tuné n'est pas entraîné sur l'export. L'interface `BottleDetector` permet de brancher un modèle YOLO/RT-DETR (ONNX ou TF.js) sans changer l'écran de capture ; commencer par exporter les photos de rayon annotées (`annotations/coco.json` ou `labels/` YOLO) et séparer train/val/test par session/magasin pour éviter les fuites.
- L'export ZIP est écrit sans compression (`stored`) : les WebP sont déjà compressés et cela évite une dépendance supplémentaire.
- L'OCR/LLM restent des sources non fiables : tous les textes passent par `cleanText` / les schémas Zod et ne sont jamais interprétés comme des instructions. Aucune clé n'est loggée ; les variables IA sont lues côté serveur (`WINE_AI_*`).
- Les photos de rayon pré-remplies par COCO-SSD restent à ajuster manuellement (surtout bouteilles couchées/serrées) ; elles ne sont pas utilisées pour indexer une référence visuelle unique tant qu'un libellé de bouteille individuelle n'est pas confirmé.
