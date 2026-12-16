/**
 * Évaluation de la recherche visuelle par paires (Phase 1).
 *
 * Usage :
 *   npm run eval:visual
 *   npm run eval:visual -- --pairs=eval/visual-example/pairs.jsonl --json
 *   npm run eval:visual -- --fallback   (sans charger le modèle CLIP)
 *
 * Le script calcule la similarité cosinus de chaque paire (photo requête /
 * photo de référence), puis top-1, top-3 et la courbe score → précision pour
 * calibrer VISUAL_MATCH_THRESHOLD. Par défaut il tente le modèle CLIP local
 * (vision-assets) et bascule sur un descripteur couleur 8×8 déterministe si le
 * modèle est absent (ou avec --fallback).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import sharp from "sharp"
import { defaultVisualEmbedder, extractVisualEmbeddingCrops, type ImageEmbedder } from "../server/integrations/visual-embedder.js"
import { cosineSimilarity, normalizeVector, readVisualThreshold } from "../server/integrations/visual-index.js"
import { evaluateVisualPairs, formatVisualReport } from "./lib/metrics.js"
import type { VisualPairRecord } from "./lib/types.js"

interface PairDefinition {
  queryId: string
  referenceId: string
  query: string
  reference: string
  same: boolean
}

interface CliOptions {
  pairs: string
  json: boolean
  fallback: boolean
  threshold: number
  out: string | null
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    pairs: "eval/visual-example/pairs.jsonl",
    json: false,
    fallback: false,
    threshold: readVisualThreshold(),
    out: null,
  }
  for (const arg of argv) {
    if (arg === "--json") options.json = true
    else if (arg === "--fallback") options.fallback = true
    else if (arg.startsWith("--pairs=")) options.pairs = arg.slice("--pairs=".length)
    else if (arg.startsWith("--threshold=")) {
      const parsed = Number(arg.slice("--threshold=".length))
      if (Number.isFinite(parsed) && parsed > 0 && parsed <= 1) options.threshold = parsed
    } else if (arg.startsWith("--out=")) options.out = arg.slice("--out=".length)
  }
  return options
}

function readPairs(path: string): PairDefinition[] {
  const lines = readFileSync(path, "utf8").split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const pairs: PairDefinition[] = []
  for (const [index, line] of lines.entries()) {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      throw new Error(`Ligne ${index + 1} des paires invalide (JSON attendu).`)
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Ligne ${index + 1} des paires non conforme.`)
    }
    const record = parsed as Record<string, unknown>
    if (
      typeof record.query !== "string"
      || typeof record.reference !== "string"
      || typeof record.same !== "boolean"
    ) {
      throw new Error(`Ligne ${index + 1} : query, reference et same sont requis.`)
    }
    const queryId = typeof record.queryId === "string" && record.queryId.trim()
      ? record.queryId.trim()
      : `query-${index + 1}`
    const referenceId = typeof record.referenceId === "string" && record.referenceId.trim()
      ? record.referenceId.trim()
      : record.reference
    pairs.push({ queryId, referenceId, query: record.query, reference: record.reference, same: record.same })
  }
  return pairs
}

/** Descripteur déterministe léger (grille RGB 8×8) pour les tests hors modèle. */
const fallbackEmbedder: ImageEmbedder = {
  modelId: "eval-rgb-grid-8x8",
  dimensions: 192,
  async embed(image: Buffer): Promise<Float32Array> {
    const { data, info } = await sharp(image, { failOn: "error", limitInputPixels: 40_000_000 })
      .rotate()
      .flatten({ background: "#ffffff" })
      .removeAlpha()
      .resize(8, 8, { fit: "cover" })
      .raw()
      .toBuffer({ resolveWithObject: true })
    const pixels = info.width * info.height
    const values = new Float32Array(pixels * 3)
    const channelMean = [0, 0, 0]
    for (let pixel = 0; pixel < pixels; pixel += 1) {
      const offset = pixel * info.channels
      for (let channel = 0; channel < 3; channel += 1) {
        const value = (data[offset + channel] ?? 0) / 255
        values[pixel * 3 + channel] = value
        channelMean[channel] = (channelMean[channel] ?? 0) + value / pixels
      }
    }
    // Centre chaque canal pour obtenir un descripteur discriminant en cosinus
    // (des images majoritairement sombres ne doivent pas toutes se ressembler).
    for (let pixel = 0; pixel < pixels; pixel += 1) {
      for (let channel = 0; channel < 3; channel += 1) {
        values[pixel * 3 + channel] = (values[pixel * 3 + channel] ?? 0) - (channelMean[channel] ?? 0)
      }
    }
    return normalizeVector(values)
  },
}

async function embedFile(
  path: string,
  embedder: ImageEmbedder,
  applyCrops: boolean,
): Promise<Float32Array[]> {
  const image = readFileSync(path)
  if (!applyCrops) {
    return [normalizeVector(await embedder.embed(image))]
  }
  const crops = await extractVisualEmbeddingCrops(image)
  const vectors: Float32Array[] = []
  for (const crop of crops) vectors.push(normalizeVector(await embedder.embed(crop)))
  return vectors
}

async function selectEmbedder(forceFallback: boolean): Promise<{ embedder: ImageEmbedder; applyCrops: boolean; usedFallback: boolean }> {
  if (forceFallback) return { embedder: fallbackEmbedder, applyCrops: false, usedFallback: true }
  try {
    if (defaultVisualEmbedder.checkAvailability) await defaultVisualEmbedder.checkAvailability()
    return { embedder: defaultVisualEmbedder, applyCrops: true, usedFallback: false }
  } catch {
    return { embedder: fallbackEmbedder, applyCrops: false, usedFallback: true }
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const pairsPath = resolve(options.pairs)
  const pairs = readPairs(pairsPath)
  if (pairs.length === 0) throw new Error("Le fichier de paires ne contient aucune entrée.")
  const baseDirectory = dirname(pairsPath)
  const { embedder, applyCrops, usedFallback } = await selectEmbedder(options.fallback)
  const cache = new Map<string, Float32Array[]>()
  const vectorsFor = async (relativePath: string) => {
    const normalized = relativePath.replace(/\\/g, "/")
    let vectors = cache.get(normalized)
    if (!vectors) {
      const absolute = resolve(baseDirectory, relativePath)
      if (!existsSync(absolute)) throw new Error(`Image introuvable : ${relativePath}`)
      vectors = await embedFile(absolute, embedder, applyCrops)
      cache.set(normalized, vectors)
    }
    return vectors
  }
  const records: VisualPairRecord[] = []
  for (const pair of pairs) {
    const queryVectors = await vectorsFor(pair.query)
    const referenceVectors = await vectorsFor(pair.reference)
    let score = -1
    for (const query of queryVectors) {
      for (const reference of referenceVectors) {
        score = Math.max(score, cosineSimilarity(query, reference))
      }
    }
    records.push({
      queryId: pair.queryId,
      referenceId: pair.referenceId,
      same: pair.same,
      score: Math.max(0, Math.min(1, score)),
    })
  }
  const metrics = evaluateVisualPairs(records)
  const atThreshold = metrics.curve.reduce((best, point) => (
    Math.abs(point.threshold - Math.round(options.threshold * 1000) / 1000) < Math.abs(best.threshold - Math.round(options.threshold * 1000) / 1000)
      ? point
      : best
  ), metrics.curve[0]!)
  const report = {
    embedder: usedFallback ? embedder.modelId : defaultVisualEmbedder.modelId,
    fallback: usedFallback,
    pairs: options.pairs,
    currentThreshold: options.threshold,
    atCurrentThreshold: atThreshold,
    metrics,
  }
  const output = options.json ? JSON.stringify(report, null, 2) : [
    `Évaluation visuelle — ${options.pairs} (${report.embedder}${usedFallback ? ", secours" : ""})`,
    formatVisualReport(metrics),
    `Seuil actuel ${options.threshold.toFixed(2)} : P ${(atThreshold.precision * 100).toFixed(1)} % · R ${(atThreshold.recall * 100).toFixed(1)} %`,
  ].join("\n")
  console.log(output)
  if (options.out) writeFileSync(resolve(options.out), JSON.stringify(report, null, 2), "utf8")
}

await main()
