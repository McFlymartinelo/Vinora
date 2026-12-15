/**
 * Indexe à la demande les photos d'étiquettes déjà stockées avant l'ajout de
 * la recherche visuelle (ou avant le changement de version du modèle). Appelé
 * en arrière-plan au démarrage : chaque photo est lue depuis le volume privé,
 * ses recadrages sont transformés en empreintes puis insérés.
 */
import { readFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import {
  defaultVisualEmbedder,
  extractVisualEmbeddingCrops,
  VisualModelUnavailableError,
  type ImageEmbedder,
} from "./visual-embedder.js"
import { normalizeVector, vectorToBuffer } from "./visual-index.js"

type Database = {
  all(sql: string, params?: unknown[]): unknown[]
  get(sql: string, params?: unknown[]): unknown
  run(sql: string, params?: unknown[]): unknown
}

const STORAGE_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/
const MAX_BATCH = 500

export async function backfillVisualEmbeddings({
  db,
  mediaDirectory = resolve(process.env.MEDIA_DIR ?? "./uploads"),
  embedder = defaultVisualEmbedder,
  limit = MAX_BATCH,
}: {
  db: Database
  mediaDirectory?: string
  embedder?: ImageEmbedder
  limit?: number
}): Promise<number> {
  const rows = db.all(
    `SELECT ma.id, ma.user_id, ma.storage_key
     FROM media_assets ma
     WHERE NOT EXISTS (
       SELECT 1 FROM visual_embeddings ve
       WHERE ve.user_id = ma.user_id AND ve.media_asset_id = ma.id AND ve.model = ?
     )
     ORDER BY ma.id LIMIT ?`,
    [embedder.modelId, Math.min(Math.max(1, limit), MAX_BATCH)],
  ) as Array<{ id: number; user_id: number; storage_key: string }>

  let indexed = 0
  for (const row of rows) {
    if (!STORAGE_KEY.test(row.storage_key)) continue
    let image: Buffer
    try {
      image = await readFile(join(mediaDirectory, row.storage_key))
    } catch {
      continue
    }
    try {
      const crops = await extractVisualEmbeddingCrops(image)
      const vectors: Float32Array[] = []
      for (const crop of crops) {
        const vector = normalizeVector(await embedder.embed(crop))
        if (vector.length === embedder.dimensions) vectors.push(vector)
      }
      if (vectors.length === 0) continue
      const now = new Date().toISOString()
      for (const vector of vectors) {
        db.run(
          `INSERT INTO visual_embeddings (user_id, media_asset_id, embedding, dimensions, model, created_at)
           SELECT ?, ?, ?, ?, ?, ?
           WHERE NOT EXISTS (
             SELECT 1 FROM visual_embeddings
             WHERE user_id = ? AND media_asset_id = ? AND model = ?
           )`,
          [
            row.user_id, row.id, vectorToBuffer(vector), vector.length, embedder.modelId, now,
            row.user_id, row.id, embedder.modelId,
          ],
        )
      }
      indexed += 1
    } catch (error) {
      if (error instanceof VisualModelUnavailableError) return indexed
      // Une image illisible ou une erreur ponctuelle ne doit pas bloquer le démarrage.
    }
  }
  return indexed
}
