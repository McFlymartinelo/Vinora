/**
 * Évaluation du pipeline d'identification (Phase 1).
 *
 * Usage :
 *   npm run eval:identify
 *   npm run eval:identify -- --manifest=eval/example/manifest.jsonl --json
 *   npm run eval:identify -- --live
 *
 * Sans --live, les appels externes sont remplacés par des fakes déterministes
 * (extraction oracle issue du manifeste, enrichissement simulé) : le script
 * évalue la fusion, les règles et la latence locale sans réseau.
 * Avec --live, le vrai LLM Vision + enrichissement + Open Food Facts sont
 * utilisés (clés côté serveur uniquement, voir .env.example).
 */
import { existsSync, readFileSync } from "node:fs"
import { dirname, extname, resolve } from "node:path"
import { performance } from "node:perf_hooks"
import { openDatabase } from "../server/db/migrations.js"
import { lookupOpenFoodFacts } from "../server/integrations/open-food-facts.js"
import { readLabelImage } from "../server/integrations/label-reader.js"
import {
  enrichWineWithAI,
  extractLabelWithVision,
  isWineAiConfigured,
  type VisionLabelExtraction,
  type WineEnrichmentRequest,
} from "../server/integrations/wine-ai.js"
import { identifyWine } from "../server/modules/wine-identification.js"
import { formatIdentifyReport, summarizeIdentifyResults } from "./lib/metrics.js"
import type { IdentifySampleResult, ManifestSample } from "./lib/types.js"

interface CliOptions {
  manifest: string
  live: boolean
  json: boolean
  out: string | null
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    manifest: "eval/example/manifest.jsonl",
    live: false,
    json: false,
    out: null,
  }
  for (const arg of argv) {
    if (arg === "--live") options.live = true
    else if (arg === "--json") options.json = true
    else if (arg.startsWith("--manifest=")) options.manifest = arg.slice("--manifest=".length)
    else if (arg.startsWith("--out=")) options.out = arg.slice("--out=".length)
  }
  return options
}

function readManifest(path: string): ManifestSample[] {
  const lines = readFileSync(path, "utf8").split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const samples: ManifestSample[] = []
  for (const [index, line] of lines.entries()) {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      throw new Error(`Ligne ${index + 1} du manifeste invalide (JSON attendu).`)
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Ligne ${index + 1} du manifeste non conforme.`)
    }
    const record = parsed as Record<string, unknown>
    if (typeof record.imagePath !== "string" || !record.imagePath.trim()) {
      throw new Error(`Ligne ${index + 1} : imagePath manquant.`)
    }
    if (record.split !== "train" && record.split !== "val" && record.split !== "test") {
      throw new Error(`Ligne ${index + 1} : split doit valoir train, val ou test.`)
    }
    samples.push(record as unknown as ManifestSample)
  }
  return samples
}

function mimeTypeFor(imagePath: string): string {
  const ext = extname(imagePath).toLowerCase()
  if (ext === ".png") return "image/png"
  if (ext === ".webp") return "image/webp"
  return "image/jpeg"
}

function fakeEnrichment(request: WineEnrichmentRequest) {
  return {
    name: request.identification.name,
    winery: request.identification.winery,
    appellation: request.identification.appellation,
    region: request.identification.region ?? "",
    country: request.identification.country ?? "",
    color: request.identification.color,
    vintage: request.identification.vintage,
    grapes: [],
    drinkFromYear: undefined,
    peakStartYear: undefined,
    peakEndYear: undefined,
    drinkUntilYear: undefined,
    servingTempC: undefined,
    decantingMinutes: undefined,
    foodPairings: [],
    sommelierNote: "",
    alcoholByVolume: request.identification.alcoholByVolume ?? null,
  }
}

async function evaluateSample(sample: ManifestSample, baseDirectory: string, live: boolean): Promise<IdentifySampleResult> {
  const imagePath = resolve(baseDirectory, sample.imagePath)
  const started = performance.now()
  const { db } = openDatabase({ file: ":memory:" })
  try {
    const image = existsSync(imagePath) ? readFileSync(imagePath) : Buffer.alloc(0)
    const result = await identifyWine({
      db,
      userId: 1,
      input: {
        barcode: sample.ean ?? undefined,
      },
      currentYear: new Date().getFullYear(),
      cellarTempC: 12,
      image: image.length > 0 ? image : null,
      imageMimeType: mimeTypeFor(sample.imagePath),
      lookupBarcode: live
        ? (ean) => lookupOpenFoodFacts(ean)
        : async (ean) => ({ found: false, ean, suggestions: null, source: "Open Food Facts" }),
      readLabel: live ? (buffer) => readLabelImage(buffer) : undefined,
      extractLabel: live
        ? (buffer, mimeType) => extractLabelWithVision(buffer, mimeType)
        : async (): Promise<VisionLabelExtraction> => ({
            winery: sample.winery ?? null,
            name: sample.name ?? null,
            appellation: sample.appellation ?? null,
            vintage: sample.vintage ?? null,
            color: sample.color ?? null,
            alcoholByVolume: null,
          }),
      enrichWine: live
        ? (request) => enrichWineWithAI(request)
        : async (request) => fakeEnrichment(request),
    })
    const latencyMs = performance.now() - started
    return {
      sample,
      identified: result.identification,
      fallback: result.fallback,
      requiresManualReview: result.requiresManualReview,
      cached: result.cached,
      aiUsed: result.aiUsed,
      latencyMs,
    }
  } catch (error) {
    return {
      sample,
      identified: {},
      fallback: true,
      requiresManualReview: true,
      cached: false,
      aiUsed: false,
      latencyMs: performance.now() - started,
      error: error instanceof Error ? error.message : "Erreur inconnue",
    }
  } finally {
    db.close()
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const manifestPath = resolve(options.manifest)
  const samples = readManifest(manifestPath)
  if (samples.length === 0) throw new Error("Le manifeste ne contient aucun échantillon.")
  if (options.live && !isWineAiConfigured()) {
    console.error("Avertissement : --live demandé sans clé IA configurée (WINE_AI_API_KEY) ; repli OCR utilisé.")
  }
  const baseDirectory = dirname(manifestPath)
  const results: IdentifySampleResult[] = []
  for (const sample of samples) {
    results.push(await evaluateSample(sample, baseDirectory, options.live))
  }
  const metrics = summarizeIdentifyResults(results)
  const report = {
    mode: options.live ? "live" : "offline-fakes",
    manifest: options.manifest,
    metrics,
    results: results.map((entry) => ({
      imagePath: entry.sample.imagePath,
      split: entry.sample.split,
      latencyMs: Math.round(entry.latencyMs * 100) / 100,
      fallback: entry.fallback,
      requiresManualReview: entry.requiresManualReview,
      error: entry.error,
      identified: entry.identified,
    })),
  }
  const output = options.json ? JSON.stringify(report, null, 2) : [
    `Évaluation identification (${report.mode}) — ${options.manifest}`,
    formatIdentifyReport(metrics),
  ].join("\n")
  console.log(output)
  if (options.out) {
    const { writeFileSync } = await import("node:fs")
    writeFileSync(resolve(options.out), JSON.stringify(report, null, 2), "utf8")
  }
}

await main()
