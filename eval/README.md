# Évaluation Vinora

Ce dossier contient les jeux d'évaluation et les scripts de mesure de la Phase 1.

## Format du dataset d'identification

Un dossier contient :

- `images/` : les photos (JPEG, PNG ou WebP) ;
- `manifest.jsonl` : une ligne JSON par échantillon, encodée en UTF-8.

Chaque ligne respecte ce format :

| Champ | Type | Description |
| --- | --- | --- |
| `imagePath` | string | Chemin de l'image, relatif au dossier du manifeste (`images/...`). |
| `ean` | string \| null | Code-barres EAN-8 / EAN-13 / EAN-14 attendu, ou `null`. |
| `winery` | string \| null | Producteur / domaine attendu. |
| `name` | string \| null | Nom de la cuvée ou du vin attendu. |
| `appellation` | string \| null | Appellation attendue. |
| `vintage` | integer \| null | Millésime attendu. |
| `color` | string \| null | `RED`, `WHITE`, `ROSE`, `SPARKLING` ou `SWEET` (casse libre). |
| `boxes[]` | array | Boîtes normalisées `{ x, y, width, height, label?, score? }` avec `x,y,width,height ∈ [0,1]`, origine en haut à gauche. |
| `split` | `train` \| `val` \| `test` | Découpage de l'échantillon. |

La comparaison des champs texte replie accents, ligatures, casse et ponctuation avant égalité stricte. Le millésime et la couleur sont comparés après normalisation. Chaque champ est évalué sur tous les échantillons (une valeur `null` attendue et prédite compte comme correcte).

### Mini-exemple

`eval/example/` fournit 8 entrées factices avec des images synthétiques. Pour régénérer les exemples :

```bash
node --import tsx eval/generate-examples.ts
```

### Lancer l'évaluation d'identification

```bash
npm run eval:identify
npm run eval:identify -- --manifest=eval/example/manifest.jsonl --json
npm run eval:identify -- --live   # vrai LLM Vision + enrichissement + Open Food Facts
```

Sans `--live`, le script utilise des fakes déterministes (extraction oracle issue du manifeste, enrichissement simulé, EAN non résolu) pour rejouer `identifyWine` sans réseau. Il affiche le taux d'identification correcte par champ (`winery`, `name`, `appellation`, `vintage`, `color`), le taux de repli (`fallback`), le taux de `requiresManualReview` et la latence p50/p95. `--out=rapport.json` écrit aussi le rapport complet.

Avec `--live`, les clés restent lues côté serveur via les variables d'environnement documentées dans `.env.example` (`WINE_AI_API_KEY`, etc.).

## Format du jeu de paires visuelles

Un fichier `pairs.jsonl` contient une ligne par paire :

```json
{"queryId":"query-a","query":"images/a-query.png","referenceId":"ref-a","reference":"images/ref-a.png","same":true}
```

- `queryId` regroupe les références comparées à une même photo requête (top-1 / top-3) ;
- `same` indique si la référence correspond au même vin que la requête ;
- `query` et `reference` sont relatifs au dossier du fichier `pairs.jsonl` ;
- `queryId` et `referenceId` sont optionnels (valeurs par défaut dérivées des chemins).

### Lancer l'évaluation visuelle

```bash
npm run eval:visual
npm run eval:visual -- --pairs=eval/visual-example/pairs.jsonl --json
npm run eval:visual -- --fallback --threshold=0.88
```

Le script calcule la similarité cosinus de chaque paire avec le modèle CLIP local (3 recadrages) s'il est disponible dans `vision-assets/`, sinon avec un descripteur RGB 8×8 déterministe (ou `--fallback`). Il sort :

- top-1 et top-3 ;
- la courbe `score → précision / rappel / F1` (pas de 0,01) ;
- le seuil recommandé au F1 maximal et le seuil minimal pour une précision ≥ 95 % (à reporter dans `VISUAL_MATCH_THRESHOLD` ou dans la constante calibrée) ;
- les métriques au seuil actuellement configuré.

`--out=rapport.json` écrit le rapport complet.

## Tests des métriques

```bash
npm run test:eval
```

Les fonctions pures testées vivent dans `eval/lib/metrics.ts`.
