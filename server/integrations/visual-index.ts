/**
 * Opérations pures sur les empreintes visuelles : normalisation, encodage
 * binaire pour SQLite et classement par similarité cosinus.
 */

export function normalizeVector(values: ArrayLike<number>): Float32Array {
  const vector = new Float32Array(values.length)
  let norm = 0
  for (let index = 0; index < values.length; index += 1) {
    const value = Number(values[index])
    if (!Number.isFinite(value)) throw new Error("Vecteur invalide.")
    vector[index] = value
    norm += value * value
  }
  norm = Math.sqrt(norm)
  if (norm === 0) throw new Error("Vecteur nul.")
  for (let index = 0; index < vector.length; index += 1) vector[index] /= norm
  return vector
}

export function vectorToBuffer(vector: Float32Array): Buffer {
  const copy = Buffer.allocUnsafe(vector.length * 4)
  for (let index = 0; index < vector.length; index += 1) copy.writeFloatLE(vector[index]!, index * 4)
  return copy
}

export function bufferToVector(blob: Uint8Array): Float32Array {
  if (blob.byteLength % 4 !== 0) throw new Error("Empreinte visuelle corrompue.")
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength)
  const vector = new Float32Array(blob.byteLength / 4)
  for (let index = 0; index < vector.length; index += 1) vector[index] = view.getFloat32(index * 4, true)
  return vector
}

export function cosineSimilarity(left: Float32Array, right: Float32Array): number {
  if (left.length !== right.length) return 0
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!
    const b = right[index]!
    dot += a * b
    leftNorm += a * a
    rightNorm += b * b
  }
  if (leftNorm === 0 || rightNorm === 0) return 0
  return Math.max(-1, Math.min(1, dot / Math.sqrt(leftNorm * rightNorm)))
}

export interface VisualIndexRow {
  wineId: number
  embedding: Uint8Array
  dimensions: number
}

export interface VisualRankingEntry<T extends VisualIndexRow = VisualIndexRow> {
  row: T
  score: number
}

/**
 * Classe les empreintes par similarité et ne conserve que le meilleur score
 * par référence (plusieurs photos peuvent pointer vers le même vin).
 */
export function rankVisualEmbeddings<T extends VisualIndexRow>(
  query: Float32Array,
  rows: T[],
): Array<VisualRankingEntry<T>> {
  const bestByWine = new Map<number, VisualRankingEntry<T>>()
  for (const row of rows) {
    if (row.dimensions !== query.length) continue
    let vector: Float32Array
    try {
      vector = bufferToVector(row.embedding)
    } catch {
      continue
    }
    if (vector.length !== query.length) continue
    const score = cosineSimilarity(query, vector)
    const current = bestByWine.get(row.wineId)
    if (!current || score > current.score) bestByWine.set(row.wineId, { row, score })
  }
  return [...bestByWine.values()].sort((left, right) => right.score - left.score || left.row.wineId - right.row.wineId)
}

/**
 * Classe avec plusieurs empreintes d'une même photo (image entière + zones)
 * et garde le meilleur score par vin, toutes requêtes confondues. À l'index,
 * chaque photo fournit aussi plusieurs empreintes : les deux côtés doivent
 * utiliser les mêmes recadrages pour que les scores soient comparables.
 */
export function rankVisualEmbeddingsWithQueries<T extends VisualIndexRow>(
  queries: Float32Array[],
  rows: T[],
): Array<VisualRankingEntry<T>> {
  const best = new Map<number, VisualRankingEntry<T>>()
  for (const query of queries) {
    for (const entry of rankVisualEmbeddings(query, rows)) {
      const current = best.get(entry.row.wineId)
      if (!current || entry.score > current.score) best.set(entry.row.wineId, entry)
    }
  }
  return [...best.values()].sort((left, right) => right.score - left.score || left.row.wineId - right.row.wineId)
}

/**
 * Seuil par défaut calibré avec `npm run eval:visual` sur le jeu de paires de
 * référence (voir eval/visual-example/report.json) : on retient le seuil
 * garantissant une précision ≥ 95 %, plutôt que l'ancien 0.88 arbitraire.
 * À recalibrer sur un jeu de vraies photos via VISUAL_MATCH_THRESHOLD.
 */
export const VISUAL_MATCH_THRESHOLD_DEFAULT = 0.95

export function readVisualThreshold(): number {
  const raw = process.env.VISUAL_MATCH_THRESHOLD
  if (raw == null || raw.trim() === "") return VISUAL_MATCH_THRESHOLD_DEFAULT
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 && value <= 1 ? value : VISUAL_MATCH_THRESHOLD_DEFAULT
}
