import { createHash, randomBytes, randomUUID } from "node:crypto"
import { createReadStream } from "node:fs"
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import Busboy from "busboy"
import express, { Router, type NextFunction, type Request, type Response } from "express"
import { rateLimit } from "express-rate-limit"
import sharp, { type Metadata, type OutputInfo } from "sharp"
import { z } from "zod"
import { readCookie } from "../../src/aura/auth/server/index.mjs"
import { openDatabase } from "../db/migrations.js"
import { getWineDetails, GrapeMindsError, searchWine } from "../integrations/grapeminds.js"
import { readLabelImage } from "../integrations/label-reader.js"
import { lookupOpenFoodFacts } from "../integrations/open-food-facts.js"
import { extractLabelWithVision, enrichWineWithAI, type VisionLabelExtraction, type WineEnrichmentRequest } from "../integrations/wine-ai.js"
import { getWineCatalogById, identifyWine, parseStringArray, type IdentifyWineInput, type WineCatalogRecord } from "../modules/wine-identification.js"
import { WINE_COLORS, buildWineCacheKey, foldWineText, getCellarStatus, getPreparationAdvice, normalizeWineColor, type WineColor, type WineType } from "../../lib/wineRules.js"
import { SPIRIT_CATEGORIES } from "../../lib/spirits.js"
import { BADGE_TIERS, COLLECTION_BADGES, WINE_REGIONS, matchWineRegion, regionBadgeTier } from "../../lib/wine-regions.js"
import { defaultVisualEmbedder, extractVisualEmbeddingCrops, VisualModelUnavailableError, type ImageEmbedder } from "../integrations/visual-embedder.js"
import { normalizeVector, rankVisualEmbeddingsWithQueries, readVisualThreshold, vectorToBuffer } from "../integrations/visual-index.js"
import { registerOpenApi } from "./openapi.js"
import { buildDiscoveries, buildIdeal, findDishProfile, rankPairingWines, type DrinkStatus } from "./pairing-advisor.js"
import {
  buildCocoJson,
  buildManifestEntries,
  buildManifestJsonl,
  buildYoloFiles,
  rowToDatasetSample,
  rowToDatasetSession,
  type DatasetBox,
  type DatasetQuality,
  type ExportImageInfo,
  type ExportableSample,
} from "../modules/dataset-export.js"
import { createZip, type ZipEntry } from "../modules/zip.js"
import { buildBingo, buildCalendar, buildFriendSummary, buildHealth, buildQuiz } from "../modules/cellar-insights.js"

type Database = ReturnType<typeof openDatabase>["db"]

interface AuthGateway {
  config: { cookieName: string }
  requireSession(input: { token?: string }): Promise<{ id: number }>
}

type BarcodeLookup = (ean: string) => ReturnType<typeof lookupOpenFoodFacts>
type WineSearchLookup = (query: string) => ReturnType<typeof searchWine>
type WineDetailsLookup = (wineId: number, vintageYear: number | null) => ReturnType<typeof getWineDetails>
type LabelReader = (image: Buffer) => ReturnType<typeof readLabelImage>
type VisionExtractor = (image: Buffer, mimeType: string) => Promise<VisionLabelExtraction>
type WineEnricher = (input: WineEnrichmentRequest) => Promise<unknown>

interface RecommendationCandidate {
  id: number
  name: string
  domaine: string | null
  appellation: string | null
  region: string | null
  color: string
  wineType: string
  vintageYear: number | null
  drinkFromYear: number
  drinkToYear: number
  personalNotes: string | null
  quantityAvailable: number
  grapes: string | null
  ratingTenths: number | null
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

const year = z.number().int().min(1800).max(2200)
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional()
const priceCents = z.number().int().min(0).max(100_000_000).nullable().optional()
const ean = z.string().regex(/^(?:\d{8}|\d{13,14})$/).refine(isValidEan, "EAN invalide.").nullable().optional()
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
})

const shareInviteSchema = z.object({ label: optionalText(80) }).strict()
const shareJoinSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[0-9A-F]{16}$/, "Code invalide."),
}).strict()

const bottleFields = {
  name: z.string().trim().min(1).max(180),
  domaine: optionalText(180),
  producer: optionalText(180),
  appellation: optionalText(180),
  region: optionalText(120),
  country: optionalText(100),
  color: z.enum(["red", "white", "rose", "orange", "other"]),
  wineType: z.enum(["still", "sparkling", "champagne", "fortified", "sweet", "other"]),
  vintageYear: year.nullable().optional(),
  barcodeEan: ean,
  drinkFromYear: year,
  drinkToYear: year,
  personalNotes: optionalText(4000),
  labelAssetId: z.number().int().positive().nullable().optional(),
  catalogId: z.number().int().positive().nullable().optional(),
  peakStartYear: year.nullable().optional(),
  peakEndYear: year.nullable().optional(),
  servingTempC: z.number().int().min(0).max(30).nullable().optional(),
  decantingMinutes: z.number().int().min(0).max(240).nullable().optional(),
  foodPairings: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
  sommelierNote: optionalText(1000),
  alcoholByVolume: z.number().min(0).max(30).nullable().optional(),
}

const bottleSchema = z.object({
  ...bottleFields,
  grapes: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  openingPurchase: z.object({
    purchasedOn: dateOnly,
    supplier: optionalText(180),
    quantity: z.number().int().min(1).max(10000),
    unitPriceCents: priceCents,
    locationId: z.number().int().positive(),
  }).optional(),
}).strict().refine((value) => value.drinkFromYear <= value.drinkToYear, {
  message: "La fin de garde doit être postérieure ou égale au début.",
  path: ["drinkToYear"],
})

const bottlePatchSchema = z.object(bottleFields).partial().strict()
  .extend({
    grapes: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    unitPriceCents: priceCents,
  })
  .refine((value) => value.drinkFromYear == null || value.drinkToYear == null || value.drinkFromYear <= value.drinkToYear, {
    message: "La fin de garde doit être postérieure ou égale au début.",
    path: ["drinkToYear"],
  })

const purchaseSchema = z.object({
  purchasedOn: dateOnly,
  supplier: optionalText(180),
  notes: optionalText(2000),
  lines: z.array(z.object({
    wineId: z.number().int().positive(),
    quantity: z.number().int().min(1).max(10000),
    unitPriceCents: priceCents,
    locationId: z.number().int().positive(),
  }).strict()).min(1).max(20),
}).strict()

const tastingNoteTags = z.array(z.string().trim().min(1).max(40)).max(12)

const tastingSchema = z.object({
  wineId: z.number().int().positive(),
  stockPositionId: z.number().int().positive(),
  quantityConsumed: z.number().int().min(1).max(10000).default(1),
  tastedAt: z.string().datetime({ offset: true }).optional(),
  ratingTenths: z.number().int().min(0).max(100).nullable().optional(),
  comment: optionalText(4000),
  pairing: optionalText(500),
  notes: z.object({
    nose: tastingNoteTags.default([]),
    palate: tastingNoteTags.default([]),
    finish: tastingNoteTags.default([]),
  }).strict().optional(),
}).strict()

const spiritCategory = z.enum(SPIRIT_CATEGORIES)
const spiritAromas = z.array(z.string().trim().min(1).max(40)).max(16)
const spiritFields = {
  name: z.string().trim().min(1).max(180),
  category: spiritCategory,
  spiritType: optionalText(120),
  producer: optionalText(180),
  region: optionalText(160),
  ageLabel: optionalText(60),
  abvTenths: z.number().int().min(10).max(1000).nullable().optional(),
  volumeCl: z.number().int().min(1).max(1000).optional(),
  cask: optionalText(160),
  bottledYear: year.nullable().optional(),
  locationLabel: optionalText(160),
  priceCents: priceCents,
  aromas: spiritAromas.optional(),
  personalNotes: optionalText(4000),
  isGift: z.boolean().optional(),
  giftFrom: optionalText(120),
  giftOccasion: optionalText(120),
}

const spiritCreateSchema = z.object({
  ...spiritFields,
  initialSealedQuantity: z.number().int().min(0).max(10000).default(0),
}).strict()

const spiritUpdateSchema = z.object(spiritFields).partial().strict()
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: "Aucun champ à modifier.",
  })

const spiritStockSchema = z.object({
  quantity: z.number().int().min(1).max(10000),
  unitPriceCents: priceCents,
}).strict()

const spiritTastingSchema = z.object({
  source: z.enum(["open", "sealed"]),
  openBottleId: z.number().int().positive().nullable().optional(),
  remainingPercent: z.number().int().min(0).max(100),
  ratingTenths: z.number().int().min(0).max(100).nullable().optional(),
  moment: optionalText(60),
  comment: optionalText(4000),
  tastedAt: z.string().datetime({ offset: true }).optional(),
}).strict()
  .refine((value) => value.source !== "open" || value.openBottleId != null, {
    message: "Bouteille entamée requise.",
    path: ["openBottleId"],
  })
  .refine((value) => value.source !== "sealed" || value.openBottleId == null, {
    message: "Ne pas préciser de bouteille entamée pour une bouteille scellée.",
    path: ["openBottleId"],
  })

const bottleExitReasons = {
  drunk: "Bue",
  gifted: "Offerte",
  sold: "Vendue",
  broken: "Cassée",
  other: "Autre sortie",
} as const

const bottleExitSchema = z.object({
  quantity: z.number().int().min(1).max(10000),
  reason: z.enum(["drunk", "gifted", "sold", "broken", "other"]),
  note: optionalText(400),
}).strict()

const stockAdjustmentSchema = z.object({
  stockPositionId: z.number().int().positive(),
  delta: z.number().int().min(-10000).max(10000).refine((value) => value !== 0),
  reason: z.string().trim().min(1).max(500),
}).strict()

const stockTransferSchema = z.object({
  sourcePositionId: z.number().int().positive(),
  targetLocationId: z.number().int().positive(),
  quantity: z.number().int().min(1).max(10000),
}).strict()

const recommendationSchema = z.object({
  occasion: z.string().trim().min(2).max(400),
}).strict()

const locationSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(["cellar", "shelf", "rack", "row", "slot", "other"]),
  parentId: z.number().int().positive().nullable().optional(),
  sortOrder: z.number().int().min(-100000).max(100000).optional(),
}).strict()

const locationPatchSchema = locationSchema.partial().strict()

const settingsSchema = z.object({
  cellarTempC: z.number().int().min(4).max(24).optional(),
  warningYears: z.number().int().min(0).max(10).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  remindersEnabled: z.boolean().optional(),
}).strict()

const cellarTypeSchema = z.enum(["service", "vieillissement", "classique"])
const cellarAssignmentSchema = z.enum(["Rouge", "Blanc", "Rosé", "Bulles", "Service", "Vieillissement", "À boire", "Mixte"])
const cellarConfigSchema = z.object({
  type: cellarTypeSchema.optional(),
  capacity: z.number().int().min(6).max(480).optional(),
  shelves: z.number().int().min(2).max(8).optional(),
  temperature: z.number().int().min(4).max(24).optional(),
  assignments: z.array(cellarAssignmentSchema).min(2).max(8).optional(),
}).strict()

const BADGE_KEYS = new Set([
  ...WINE_REGIONS.map((region) => `region:${region.id}`),
  ...COLLECTION_BADGES.map((badge) => `collection:${badge.id}`),
])
const badgesSeenSchema = z.object({
  badges: z.array(z.object({
    id: z.string().refine((id) => BADGE_KEYS.has(id), "Badge inconnu."),
    tier: z.number().int().min(1).max(3),
  }).strict()).min(1).max(BADGE_KEYS.size),
}).strict()

const onboardingSchema = z.object({
  welcomeSeen: z.literal(true).optional(),
  guardSeen: z.literal(true).optional(),
  dismissed: z.literal(true).optional(),
  restart: z.literal(true).optional(),
}).strict()

const onboardingCellarSchema = z.object({
  type: cellarTypeSchema,
  capacity: z.number().int().min(6).max(480),
  shelves: z.number().int().min(2).max(8),
  temperature: z.number().int().min(4).max(24),
}).strict()

const identifySchema = z.object({
  barcode: z.string().regex(/^(?:\d{8}|\d{13,14})$/).refine(isValidEan, "EAN invalide.").optional(),
  vintage: year.nullable().optional(),
  query: z.string().trim().min(1).max(255).optional(),
  purchaseDate: dateOnly.optional(),
  extractOnly: z.boolean().optional(),
  winery: optionalText(180),
  name: optionalText(180),
  appellation: optionalText(180),
  region: optionalText(120),
  country: optionalText(100),
  color: z.string().trim().max(40).nullable().optional(),
  alcoholByVolume: z.number().min(0).max(30).nullable().optional(),
  grapes: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  image: z.string().max(20_000_000).optional(),
}).strict()

const datasetKinds = ["shelf", "label", "back_label", "neck", "full_bottle"] as const
const datasetBoxSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
  label: z.string().trim().min(1).max(80).optional(),
  score: z.number().min(0).max(1).optional(),
}).strict()
const datasetQualitySchema = z.record(
  z.string().max(60),
  z.union([
    z.number().finite(),
    z.string().max(300),
    z.boolean(),
    z.array(z.string().max(200)).max(20),
    z.null(),
  ]),
).refine((value) => JSON.stringify(value).length <= 4000, "Métadonnées de qualité trop volumineuses.")

const datasetSessionSchema = z.object({
  storeLabel: optionalText(180),
  notes: optionalText(2000),
}).strict()

const datasetPatchSchema = z.object({
  kind: z.enum(datasetKinds).optional(),
  ean: ean,
  winery: optionalText(180),
  name: optionalText(180),
  appellation: optionalText(180),
  vintage: year.nullable().optional(),
  color: z.enum(WINE_COLORS).nullable().optional(),
  boxes: z.array(datasetBoxSchema).max(200).optional(),
  quality: datasetQualitySchema.nullable().optional(),
  labelStatus: z.enum(["unlabeled", "auto", "confirmed"]).optional(),
}).strict().refine((value) => Object.values(value).some((entry) => entry !== undefined), {
  message: "Aucun champ à modifier.",
})

const datasetExportQuerySchema = z.object({
  sessionId: z.coerce.number().int().positive().optional(),
  status: z.enum(["all", "unlabeled", "auto", "confirmed"]).default("all"),
  annotations: z.enum(["coco", "yolo"]).default("coco"),
  split: z.enum(["train", "val", "test"]).default("train"),
}).strict()

export function createVinoraRouter({
  db,
  auth,
  lookupBarcode = lookupOpenFoodFacts,
  searchWineCatalog = searchWine,
  getWineCatalogDetails = getWineDetails,
  readLabel = readLabelImage,
  mediaDirectory = resolve(process.env.MEDIA_DIR ?? "./uploads"),
  visualEmbedder = defaultVisualEmbedder,
  extractLabel = extractLabelWithVision,
  enrichWine = enrichWineWithAI,
}: {
  db: Database
  auth: AuthGateway
  lookupBarcode?: BarcodeLookup
  searchWineCatalog?: WineSearchLookup
  getWineCatalogDetails?: WineDetailsLookup
  readLabel?: LabelReader
  mediaDirectory?: string
  visualEmbedder?: ImageEmbedder
  extractLabel?: VisionExtractor
  enrichWine?: WineEnricher
}) {
  const router = Router()
  registerOpenApi(router, { allowDocsUi: !isProductionEnv() })
  // Le pipeline d'identification accepte une image base64 : on lui réserve un
  // parseur borné dédié pour ne pas élargir le corps JSON des autres routes.
  const standardJson = express.json({ limit: "64kb" })
  router.use((req, res, next) => {
    if (req.path === "/wines/identify") return next()
    return standardJson(req, res, next)
  })
  router.use(rateLimit({
    windowMs: 15 * 60_000,
    limit: 300,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Trop de requêtes.", code: "rate_limited" }),
  }))

  const barcodeLookupLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Trop de recherches de code-barres.", code: "rate_limited" }),
  })
  router.post("/catalog/barcode-lookup", barcodeLookupLimit, asyncRoute(async (req, res) => {
    await requireUser(req, auth)
    const input = parse(z.object({
      ean: z.string().regex(/^(?:\d{8}|\d{13,14})$/).refine(isValidEan, "EAN invalide."),
    }).strict(), req.body)
    try {
      res.json(await lookupBarcode(input.ean))
    } catch {
      throw new ApiError(502, "Le catalogue produit est momentanément indisponible. Tu peux continuer la saisie manuellement.", "catalog_unavailable")
    }
  }))

  // Deux appels par ajout environ ; le quota gratuit grapeminds est de 250 requêtes/mois.
  const wineCatalogLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Trop de recherches de vins.", code: "rate_limited" }),
  })

  router.post("/catalog/wine-search", wineCatalogLimit, asyncRoute(async (req, res) => {
    await requireUser(req, auth)
    const input = parse(z.object({
      query: z.string().trim().min(3).max(255),
    }).strict(), req.body)
    try {
      res.json({ candidates: await searchWineCatalog(input.query) })
    } catch (caught) {
      throw wineCatalogError(caught)
    }
  }))

  router.post("/catalog/wine-details", wineCatalogLimit, asyncRoute(async (req, res) => {
    await requireUser(req, auth)
    const input = parse(z.object({
      wineId: z.number().int().positive(),
      vintageYear: year.nullable().optional(),
    }).strict(), req.body)
    try {
      res.json(await getWineCatalogDetails(input.wineId, input.vintageYear ?? null))
    } catch (caught) {
      throw wineCatalogError(caught)
    }
  }))

  const labelReadingLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 12,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Trop de lectures d’étiquette.", code: "rate_limited" }),
  })
  router.post("/catalog/label-reading", labelReadingLimit, asyncRoute(async (req, res) => {
    await requireUser(req, auth)
    const original = await readSingleImage(req)
    let metadata: Metadata
    try {
      metadata = await sharp(original, { failOn: "error", limitInputPixels: 40_000_000 }).metadata()
    } catch {
      throw new ApiError(400, "Le fichier envoyé n’est pas une image valide.", "invalid_image")
    }
    if (!metadata.format || !["jpeg", "png", "webp"].includes(metadata.format) || !metadata.width || !metadata.height || metadata.width > 12000 || metadata.height > 12000) {
      throw new ApiError(400, "Format ou dimensions d’image non pris en charge.", "invalid_image")
    }
    let converted: Buffer
    try {
      converted = await sharp(original, { failOn: "error", limitInputPixels: 40_000_000 })
        .rotate()
        .flatten({ background: "#ffffff" })
        .resize({ width: 2200, height: 2200, fit: "inside", withoutEnlargement: false })
        .grayscale()
        .normalise()
        .sharpen({ sigma: 1 })
        // PNG plutôt que WebP : pas d'artefacts de compression pour l'OCR.
        .png({ compressionLevel: 6 })
        .toBuffer()
    } catch {
      throw new ApiError(400, "Impossible de traiter cette image.", "invalid_image")
    }
    try {
      res.json(await readLabel(converted))
    } catch (error) {
      console.error("Échec de la lecture d’étiquette", error)
      throw new ApiError(504, "La lecture d’étiquette a échoué. Tu peux saisir le nom du vin manuellement.", "label_reading_failed")
    }
  }))

  const identifyLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 40,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Trop de demandes d’identification.", code: "rate_limited" }),
  })

  router.post(
    "/wines/identify",
    identifyLimit,
    express.json({ limit: "18mb" }),
    asyncRoute(async (req, res) => {
      const user = await requireUser(req, auth)
      let body: unknown
      let uploadedImage: Buffer | null = null
      if (req.is("multipart/form-data")) {
        const multipart = await readIdentifyMultipart(req)
        uploadedImage = multipart.image
        body = identifyFieldsToBody(multipart.fields)
      } else {
        body = req.body
      }
      const input = parse(identifySchema, body)
      const { image: imageBase64, ...identifyInput } = input
      let image = uploadedImage
      if (imageBase64) image = decodeBase64Image(imageBase64)
      let preparedImage: { buffer: Buffer; mimeType: string } | null = null
      if (image) preparedImage = await prepareWineLabelImage(image)
      if (!identifyInput.barcode && !preparedImage && !identifyInput.query && !identifyInput.name) {
        throw new ApiError(400, "Fournis un code-barres, une photo d’étiquette ou un nom de vin.", "missing_identification_input")
      }
      const userSettings = readUserSettings(db, user.id)
      const currentYear = currentYearForUser(db, user.id)
      const result = await identifyWine({
        db,
        userId: user.id,
        input: identifyInput as IdentifyWineInput,
        currentYear,
        cellarTempC: userSettings.cellarTempC,
        image: preparedImage?.buffer ?? null,
        imageMimeType: preparedImage?.mimeType ?? null,
        lookupBarcode,
        readLabel,
        extractLabel,
        enrichWine,
      })
      res.json(result)
    }),
  )

  const readSettings = (userId: number) => readUserSettings(db, userId)
  const settingsResponse = (settings: ReturnType<typeof readUserSettings>) => ({ ...settings, settings })
  const updateSettings = asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(settingsSchema, req.body)
    const current = readUserSettings(db, user.id)
    const next = {
      cellarTempC: input.cellarTempC ?? current.cellarTempC,
      warningYears: input.warningYears ?? current.warningYears,
      timezone: input.timezone ?? current.timezone,
      remindersEnabled: input.remindersEnabled ?? current.remindersEnabled,
    }
    const now = new Date().toISOString()
    db.run(
      `INSERT INTO user_settings
        (user_id, timezone, warning_years, reminders_enabled, weekly_digest_enabled, cellar_temp_c, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         timezone = excluded.timezone,
         warning_years = excluded.warning_years,
         reminders_enabled = excluded.reminders_enabled,
         cellar_temp_c = excluded.cellar_temp_c,
         updated_at = excluded.updated_at`,
      [user.id, next.timezone, next.warningYears, next.remindersEnabled ? 1 : 0, next.cellarTempC, now, now],
    )
    res.json(settingsResponse(readSettings(user.id)))
  })
  router.get("/settings", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    res.json(settingsResponse(readSettings(user.id)))
  }))
  router.put("/settings", updateSettings)
  router.patch("/settings", updateSettings)

  const DEFAULT_ASSIGNMENTS = ["Rouge", "Rouge", "Blanc", "Rosé", "Bulles", "Mixte", "Service", "Vieillissement", "À boire"] as const
  const readCellarConfig = (userId: number) => {
    const row = db.get(
      "SELECT cellar_type, cellar_capacity, cellar_shelves, cellar_temp_c FROM user_settings WHERE user_id = ?",
      [userId],
    ) as { cellar_type?: string; cellar_capacity?: number; cellar_shelves?: number; cellar_temp_c?: number } | undefined
    const shelves = Number(row?.cellar_shelves ?? 5)
    const stored = db.all(
      "SELECT shelf_no, assignment FROM cellar_shelf_assignments WHERE user_id = ? ORDER BY shelf_no",
      [userId],
    ) as Array<{ shelf_no: number; assignment: string }>
    const byShelf = new Map(stored.map((entry) => [entry.shelf_no, entry.assignment]))
    return {
      type: row?.cellar_type === "service" || row?.cellar_type === "vieillissement" ? row.cellar_type : "classique",
      capacity: Number(row?.cellar_capacity ?? 50),
      shelves,
      temperature: Number(row?.cellar_temp_c ?? 12),
      assignments: Array.from({ length: shelves }, (_, index) => byShelf.get(index + 1) ?? DEFAULT_ASSIGNMENTS[index % DEFAULT_ASSIGNMENTS.length]),
    }
  }
  const updateCellarConfig = asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(cellarConfigSchema, req.body)
    const current = readCellarConfig(user.id)
    const next = {
      type: input.type ?? current.type,
      capacity: input.capacity ?? current.capacity,
      shelves: input.shelves ?? current.shelves,
      temperature: input.temperature ?? current.temperature,
      assignments: (input.assignments ?? current.assignments).slice(0, input.shelves ?? current.shelves),
    }
    if (next.assignments.length !== next.shelves) {
      throw new ApiError(400, "Le nombre d'affectations doit correspondre au nombre d'étagères.", "validation_error")
    }
    withTransaction(db, () => writeCellarConfig(user.id, next))
    res.json(readCellarConfig(user.id))
  })
  /** À appeler dans une transaction. */
  const writeCellarConfig = (userId: number, next: ReturnType<typeof readCellarConfig>) => {
    const now = new Date().toISOString()
    db.run(
      `INSERT INTO user_settings
         (user_id, timezone, warning_years, reminders_enabled, weekly_digest_enabled, cellar_temp_c, cellar_type, cellar_capacity, cellar_shelves, created_at, updated_at)
        VALUES (?, 'Europe/Paris', 2, 1, 0, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          cellar_temp_c = excluded.cellar_temp_c,
          cellar_type = excluded.cellar_type,
          cellar_capacity = excluded.cellar_capacity,
          cellar_shelves = excluded.cellar_shelves,
          updated_at = excluded.updated_at`,
      [userId, next.temperature, next.type, next.capacity, next.shelves, now, now],
    )
    db.run("DELETE FROM cellar_shelf_assignments WHERE user_id = ?", [userId])
    next.assignments.forEach((assignment, index) => {
      db.run(
        "INSERT INTO cellar_shelf_assignments (user_id, shelf_no, assignment, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        [userId, index + 1, assignment, now, now],
      )
    })
  }
  router.get("/cellar-config", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    res.json(readCellarConfig(user.id))
  }))
  router.put("/cellar-config", updateCellarConfig)
  router.patch("/cellar-config", updateCellarConfig)

  const readOnboarding = (userId: number) => {
    const facts = db.get(
      `SELECT
         (SELECT count(*) FROM locations WHERE user_id = ? AND archived_at IS NULL) AS locations,
         (SELECT count(*) FROM wines WHERE user_id = ? AND archived_at IS NULL) AS wines,
         (SELECT COALESCE(sum(quantity_on_hand), 0) FROM stock_positions WHERE user_id = ?) AS stock,
         (SELECT sp.wine_id FROM stock_positions sp JOIN wines w ON w.id = sp.wine_id AND w.user_id = sp.user_id
           WHERE sp.user_id = ? AND sp.quantity_on_hand > 0 AND w.archived_at IS NULL
           ORDER BY sp.created_at DESC, sp.id DESC LIMIT 1) AS stocked_wine_id,
         (SELECT id FROM wines WHERE user_id = ? AND archived_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1) AS latest_wine_id`,
      [userId, userId, userId, userId, userId],
    ) as { locations: number; wines: number; stock: number; stocked_wine_id: number | null; latest_wine_id: number | null }
    let row = db.get(
      "SELECT welcome_seen_at, guard_seen_at, dismissed_at FROM user_onboarding WHERE user_id = ?",
      [userId],
    ) as { welcome_seen_at: string | null; guard_seen_at: string | null; dismissed_at: string | null } | undefined
    if (!row && Number(facts.wines) > 0) {
      // Compte antérieur au tutoriel : il connaît déjà l'app, on ne lui montre rien.
      const now = new Date().toISOString()
      db.run(
        "INSERT OR IGNORE INTO user_onboarding (user_id, welcome_seen_at, dismissed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        [userId, now, now, now, now],
      )
      row = { welcome_seen_at: now, guard_seen_at: null, dismissed_at: now }
    }
    const steps = {
      cellar: Number(facts.locations) > 0,
      bottle: Number(facts.wines) > 0,
      placed: Number(facts.stock) > 0,
      guard: Boolean(row?.guard_seen_at),
    }
    return {
      welcomeSeen: Boolean(row?.welcome_seen_at),
      dismissed: Boolean(row?.dismissed_at),
      steps,
      completed: steps.cellar && steps.bottle && steps.placed && steps.guard,
      bottleId: facts.stocked_wine_id ?? facts.latest_wine_id ?? null,
    }
  }
  const touchOnboarding = (userId: number, column: "welcome_seen_at" | "guard_seen_at" | "dismissed_at") => {
    const now = new Date().toISOString()
    db.run(
      `INSERT INTO user_onboarding (user_id, ${column}, created_at, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET ${column} = COALESCE(user_onboarding.${column}, excluded.${column}), updated_at = excluded.updated_at`,
      [userId, now, now, now],
    )
  }
  router.get("/onboarding", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    res.json(readOnboarding(user.id))
  }))
  router.patch("/onboarding", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(onboardingSchema, req.body)
    withTransaction(db, () => {
      if (input.restart) {
        const now = new Date().toISOString()
        db.run(
          `INSERT INTO user_onboarding (user_id, created_at, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET welcome_seen_at = NULL, guard_seen_at = NULL, dismissed_at = NULL, updated_at = excluded.updated_at`,
          [user.id, now, now],
        )
      }
      if (input.welcomeSeen) touchOnboarding(user.id, "welcome_seen_at")
      if (input.guardSeen) touchOnboarding(user.id, "guard_seen_at")
      if (input.dismissed) touchOnboarding(user.id, "dismissed_at")
    })
    res.json(readOnboarding(user.id))
  }))
  router.post("/onboarding/cellar", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(onboardingCellarSchema, req.body)
    const current = readCellarConfig(user.id)
    const assignments = Array.from({ length: input.shelves }, (_, index) =>
      current.assignments[index] ?? DEFAULT_ASSIGNMENTS[index % DEFAULT_ASSIGNMENTS.length])
    const config = { type: input.type, capacity: input.capacity, shelves: input.shelves, temperature: input.temperature, assignments }
    const createdLocations = withTransaction(db, () => {
      writeCellarConfig(user.id, config)
      const existing = db.get("SELECT count(*) AS n FROM locations WHERE user_id = ? AND archived_at IS NULL", [user.id]) as { n: number }
      // Une cave déjà décrite par ses emplacements n'est pas dupliquée.
      if (Number(existing.n) > 0) return 0
      const now = new Date().toISOString()
      const rootId = db.run(
        "INSERT INTO locations (user_id, parent_id, name, kind, sort_order, created_at, updated_at) VALUES (?, NULL, ?, 'cellar', 0, ?, ?)",
        [user.id, "Ma cave", now, now],
      ).lastInsertRowid
      assignments.forEach((assignment, index) => {
        db.run(
          "INSERT INTO locations (user_id, parent_id, name, kind, sort_order, created_at, updated_at) VALUES (?, ?, ?, 'shelf', ?, ?, ?)",
          [user.id, rootId, `Étagère ${index + 1} · ${assignment}`, index + 1, now, now],
        )
      })
      return assignments.length + 1
    })
    res.status(201).json({ ...readOnboarding(user.id), cellar: readCellarConfig(user.id), createdLocations })
  }))

  router.get("/cellar-stock", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const rows = db.all(
      `SELECT w.color, w.wine_type, SUM(sp.quantity_on_hand) AS quantity
         FROM stock_positions sp
         JOIN wines w ON w.id = sp.wine_id AND w.user_id = sp.user_id
        WHERE sp.user_id = ? AND sp.quantity_on_hand > 0 AND w.archived_at IS NULL
        GROUP BY w.color, w.wine_type`,
      [user.id],
    ) as Array<{ color: string; wine_type: string | null; quantity: number }>
    const buckets = { rouge: 0, blanc: 0, rose: 0, bulles: 0, autre: 0 }
    for (const row of rows) {
      const quantity = Number(row.quantity) || 0
      if (row.wine_type === "sparkling" || row.wine_type === "champagne") buckets.bulles += quantity
      else if (row.color === "red") buckets.rouge += quantity
      else if (row.color === "white") buckets.blanc += quantity
      else if (row.color === "rose" || row.color === "orange") buckets.rose += quantity
      else buckets.autre += quantity
    }
    res.json({ buckets, total: Object.values(buckets).reduce((sum, value) => sum + value, 0) })
  }))

  const visualSearchLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Trop de recherches visuelles.", code: "rate_limited" }),
  })

  function ensureValidImage(original: Buffer): Promise<Metadata> {
    return sharp(original, { failOn: "error", limitInputPixels: 40_000_000 }).metadata().then((metadata) => {
      if (!metadata.format || !["jpeg", "png", "webp"].includes(metadata.format) || !metadata.width || !metadata.height || metadata.width > 12000 || metadata.height > 12000) {
        throw new ApiError(400, "Format ou dimensions d’image non pris en charge.", "invalid_image")
      }
      return metadata
    }, () => {
      throw new ApiError(400, "Le fichier envoyé n’est pas une image valide.", "invalid_image")
    })
  }

  async function removeSharedEmbeddingsForHash(sourceHash: string) {
    // Une même photo peut servir à plusieurs échantillons : on ne retire
    // l'empreinte partagée que si aucun échantillon confirmé exploitable ne
    // pointe encore vers cette image.
    const stillIndexed = db.get(
      `SELECT 1 AS found
       FROM dataset_samples s
       JOIN media_assets ma ON ma.id = s.media_asset_id AND ma.user_id = s.user_id
       WHERE ma.sha256 = ? AND s.label_status = 'confirmed' AND s.kind <> 'shelf'
         AND length(trim(COALESCE(s.name, ''))) > 0
       LIMIT 1`,
      [sourceHash],
    )
    if (stillIndexed) return
    db.run("DELETE FROM shared_visual_embeddings WHERE model = ? AND source_hash = ?", [visualEmbedder.modelId, sourceHash])
    db.run("DELETE FROM shared_visual_references WHERE id NOT IN (SELECT DISTINCT reference_id FROM shared_visual_embeddings)")
  }

  /**
   * Alimente le catalogue visuel partagé uniquement depuis un échantillon de
   * collecte confirmé : aucune référence utilisateur, session ou image privée
   * n'est copiée dans les tables partagées (seule l'empreinte + identité vin).
   */
  async function syncSharedVisualSample(userId: number, sampleId: number) {
    const row = db.get(
      `SELECT s.*, ma.storage_key, ma.sha256
       FROM dataset_samples s
       JOIN media_assets ma ON ma.id = s.media_asset_id AND ma.user_id = s.user_id
       WHERE s.id = ? AND s.user_id = ?`,
      [sampleId, userId],
    ) as Record<string, unknown> | undefined
    if (!row) return
    const sourceHash = String(row.sha256 ?? "")
    if (!/^[0-9a-f]{64}$/.test(sourceHash)) return
    const name = typeof row.name === "string" ? row.name.trim().slice(0, 180) : ""
    const shouldIndex = row.label_status === "confirmed" && row.kind !== "shelf" && name.length > 0
    if (!shouldIndex) {
      await removeSharedEmbeddingsForHash(sourceHash)
      return
    }
    try {
      const storageKey = String(row.storage_key ?? "")
      if (!/^[0-9a-f-]{36}\.webp$/.test(storageKey)) return
      const image = await readFile(join(mediaDirectory, storageKey))
      const crops = await extractVisualEmbeddingCrops(image)
      const vectors: Float32Array[] = []
      for (const crop of crops) {
        const vector = normalizeVector(await visualEmbedder.embed(crop))
        if (vector.length === visualEmbedder.dimensions) vectors.push(vector)
      }
      if (vectors.length === 0) return
      const winery = typeof row.winery === "string" ? row.winery.trim().slice(0, 180) : ""
      const appellation = typeof row.appellation === "string" ? row.appellation.trim().slice(0, 180) : ""
      const vintage = row.vintage == null ? null : Number(row.vintage)
      const color = datasetColorFromWineColor(row.color)
      const referenceKey = buildWineCacheKey({ winery, name, appellation, vintage, color })
      const now = new Date().toISOString()
      withTransaction(db, () => {
        db.run(
          `INSERT INTO shared_visual_references (reference_key, winery, name, appellation, vintage, color, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(reference_key) DO UPDATE SET
             winery = excluded.winery,
             name = excluded.name,
             appellation = excluded.appellation,
             vintage = excluded.vintage,
             color = excluded.color,
             updated_at = excluded.updated_at`,
          [referenceKey, winery, name, appellation, vintage, color, now, now],
        )
        const reference = db.get("SELECT id FROM shared_visual_references WHERE reference_key = ?", [referenceKey]) as { id: number }
        db.run("DELETE FROM shared_visual_embeddings WHERE model = ? AND source_hash = ?", [visualEmbedder.modelId, sourceHash])
        vectors.forEach((vector, cropIndex) => {
          db.run(
            `INSERT OR IGNORE INTO shared_visual_embeddings
               (reference_id, embedding, dimensions, model, source_hash, crop_index, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [reference.id, vectorToBuffer(vector), vector.length, visualEmbedder.modelId, sourceHash, cropIndex, now],
          )
        })
      })
      db.run("DELETE FROM shared_visual_references WHERE id NOT IN (SELECT DISTINCT reference_id FROM shared_visual_embeddings)")
    } catch (error) {
      // Modèle visuel absent : la collecte et la confirmation restent valides.
      if (!(error instanceof VisualModelUnavailableError)) {
        console.error("Indexation visuelle partagée impossible", error instanceof Error ? error.message : error)
      }
    }
  }

  router.get("/catalog/visual-search/status", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    let available = true
    if (visualEmbedder.checkAvailability) {
      try {
        await visualEmbedder.checkAvailability()
      } catch {
        available = false
      }
    }
    const threshold = readVisualThreshold()
    const indexed = db.get(
      `SELECT
         (SELECT count(DISTINCT ve.media_asset_id) FROM visual_embeddings ve
          WHERE ve.user_id = ? AND ve.model = ? AND ve.dimensions = ? AND ve.media_asset_id IS NOT NULL) AS indexedPhotos,
         (SELECT count(DISTINCT w.id) FROM visual_embeddings ve
          JOIN wines w ON w.user_id = ve.user_id AND w.archived_at IS NULL
            AND (w.id = ve.wine_id OR (ve.wine_id IS NULL AND w.label_asset_id = ve.media_asset_id))
          WHERE ve.user_id = ? AND ve.model = ? AND ve.dimensions = ?) AS indexedWines,
         (SELECT count(*) FROM media_assets ma
          WHERE ma.user_id = ? AND NOT EXISTS (
            SELECT 1 FROM visual_embeddings ve
            WHERE ve.user_id = ma.user_id AND ve.media_asset_id = ma.id AND ve.model = ?
          )) AS pendingPhotos,
         (SELECT count(*) FROM shared_visual_references) AS sharedReferences`,
      [
        user.id, visualEmbedder.modelId, visualEmbedder.dimensions,
        user.id, visualEmbedder.modelId, visualEmbedder.dimensions,
        user.id, visualEmbedder.modelId,
      ],
    ) as { indexedPhotos: number; indexedWines: number; pendingPhotos: number; sharedReferences: number }
    res.json({
      available,
      model: visualEmbedder.modelId,
      threshold,
      indexedPhotos: Number(indexed.indexedPhotos),
      indexedWines: Number(indexed.indexedWines),
      pendingPhotos: Number(indexed.pendingPhotos),
      sharedReferences: Number(indexed.sharedReferences),
    })
  }))

  router.post("/catalog/visual-search", visualSearchLimit, asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const original = await readSingleImage(req)
    await ensureValidImage(original)
    const threshold = readVisualThreshold()
    const startedAt = performance.now()
    let queryVectors: Float32Array[]
    try {
      const crops = await extractVisualEmbeddingCrops(original)
      queryVectors = []
      for (const crop of crops) queryVectors.push(normalizeVector(await visualEmbedder.embed(crop)))
    } catch (error) {
      if (error instanceof VisualModelUnavailableError) {
        res.json({ available: false, matched: false, threshold, candidates: [] })
        return
      }
      console.error("Échec de l’empreinte visuelle", error instanceof Error ? error.message : error)
      throw new ApiError(400, "Impossible d’analyser cette image.", "invalid_image")
    }
    const rows = db.all(
      `SELECT ve.wine_id AS linkWineId, ve.media_asset_id AS linkMediaAssetId,
              ve.embedding, ve.dimensions,
              w.id AS wineId, w.name, w.domaine, w.producer, w.appellation, w.region, w.country,
              w.color, w.wine_type AS wineType, w.vintage_year AS vintageYear, w.barcode_ean AS barcodeEan,
              w.drink_from_year AS drinkFromYear, w.drink_to_year AS drinkToYear,
              w.label_asset_id AS labelAssetId,
              COALESCE((SELECT sum(sp.quantity_on_hand) FROM stock_positions sp WHERE sp.wine_id = w.id AND sp.user_id = w.user_id), 0) AS quantityAvailable
       FROM visual_embeddings ve
       JOIN wines w ON w.user_id = ve.user_id AND w.archived_at IS NULL
         AND (w.id = ve.wine_id OR (ve.wine_id IS NULL AND w.label_asset_id = ve.media_asset_id))
       WHERE ve.user_id = ? AND ve.model = ? AND ve.dimensions = ?`,
      [user.id, visualEmbedder.modelId, queryVectors[0]!.length],
    ) as Array<{
      linkWineId: number | null; linkMediaAssetId: number | null; embedding: Uint8Array; dimensions: number;
      wineId: number; name: string; domaine: string | null; producer: string | null; appellation: string | null;
      region: string | null; country: string | null; color: string; wineType: string; vintageYear: number | null;
      barcodeEan: string | null; drinkFromYear: number; drinkToYear: number; labelAssetId: number | null;
      quantityAvailable: number;
    }>
    const ranked = rankVisualEmbeddingsWithQueries(queryVectors, rows).slice(0, 3)
    const candidates: Array<Record<string, unknown>> = ranked.map(({ row, score }) => ({
      wineId: row.wineId,
      source: "personal",
      sharedReferenceId: null,
      name: row.name,
      domaine: row.domaine,
      producer: row.producer,
      appellation: row.appellation,
      region: row.region,
      country: row.country,
      color: row.color,
      wineType: row.wineType,
      vintageYear: row.vintageYear,
      barcodeEan: row.barcodeEan,
      drinkFromYear: row.drinkFromYear,
      drinkToYear: row.drinkToYear,
      labelAssetId: row.labelAssetId,
      quantityAvailable: row.quantityAvailable,
      score: Math.round(score * 10_000) / 10_000,
    }))
    // L'index personnel est prioritaire : on ne consulte le catalogue partagé
    // que si aucune bouteille de la cave ne dépasse le seuil.
    const personalMatched = Boolean(candidates[0] && Number(candidates[0].score) >= threshold)
    if (!personalMatched) {
      const sharedRows = db.all(
        `SELECT se.reference_id AS wineId, se.embedding, se.dimensions,
                sr.id AS sharedReferenceId, sr.name, sr.winery, sr.appellation, sr.vintage, sr.color AS wineColor
         FROM shared_visual_embeddings se
         JOIN shared_visual_references sr ON sr.id = se.reference_id
         WHERE se.model = ? AND se.dimensions = ?`,
        [visualEmbedder.modelId, queryVectors[0]!.length],
      ) as Array<{
        wineId: number; embedding: Uint8Array; dimensions: number; sharedReferenceId: number;
        name: string; winery: string; appellation: string; vintage: number | null; wineColor: string | null;
      }>
      const sharedRanked = rankVisualEmbeddingsWithQueries(queryVectors, sharedRows).slice(0, 3)
      for (const { row, score } of sharedRanked) {
        const legacy = sharedWineColorToLegacy(row.wineColor)
        candidates.push({
          wineId: null,
          source: "shared",
          sharedReferenceId: row.sharedReferenceId,
          name: row.name,
          domaine: row.winery || null,
          producer: row.winery || null,
          appellation: row.appellation || null,
          region: null,
          country: null,
          color: legacy.color,
          wineType: legacy.wineType,
          vintageYear: row.vintage,
          barcodeEan: null,
          drinkFromYear: null,
          drinkToYear: null,
          labelAssetId: null,
          quantityAvailable: 0,
          score: Math.round(score * 10_000) / 10_000,
        })
      }
      candidates.sort((left, right) => (
        Number(right.score) - Number(left.score)
        || (left.source === "personal" ? -1 : 1)
      ))
    }
    res.json({
      available: true,
      matched: Boolean(candidates[0] && Number(candidates[0].score) >= threshold),
      threshold,
      candidates: candidates.slice(0, 6),
      elapsedMs: Math.round(performance.now() - startedAt),
    })
  }))

  router.post("/catalog/visual-search/confirm", visualSearchLimit, asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const query = parse(z.object({ wineId: z.coerce.number().int().positive() }).strict(), req.query)
    if (!db.get("SELECT id FROM wines WHERE id = ? AND user_id = ? AND archived_at IS NULL", [query.wineId, user.id])) {
      throw new ApiError(404, "Bouteille introuvable.", "not_found")
    }
    const original = await readSingleImage(req)
    await ensureValidImage(original)
    let vectors: Float32Array[]
    try {
      const crops = await extractVisualEmbeddingCrops(original)
      vectors = []
      for (const crop of crops) vectors.push(normalizeVector(await visualEmbedder.embed(crop)))
    } catch (error) {
      if (error instanceof VisualModelUnavailableError) {
        throw new ApiError(503, "La recherche visuelle n’est pas disponible sur ce serveur.", "visual_search_unavailable")
      }
      throw new ApiError(400, "Impossible d’analyser cette image.", "invalid_image")
    }
    if (vectors.some((vector) => vector.length !== visualEmbedder.dimensions)) {
      throw new ApiError(500, "Empreinte visuelle invalide.", "visual_embedding_invalid")
    }
    const now = new Date().toISOString()
    for (const vector of vectors) {
      db.run(
        `INSERT INTO visual_embeddings (user_id, wine_id, embedding, dimensions, model, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [user.id, query.wineId, vectorToBuffer(vector), vector.length, visualEmbedder.modelId, now],
      )
    }
    res.status(201).json({ indexed: true, wineId: query.wineId, embeddings: vectors.length })
  }))

  const mediaUploadLimit = rateLimit({
    windowMs: 15 * 60_000,
    // Une session de courses peut photographier plusieurs dizaines de bouteilles.
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Trop d’envois d’images.", code: "rate_limited" }),
  })

  router.post("/media", mediaUploadLimit, asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const original = await readSingleImage(req)
    let metadata: Metadata
    try {
      metadata = await sharp(original, { failOn: "error", limitInputPixels: 40_000_000 }).metadata()
    } catch {
      throw new ApiError(400, "Le fichier envoyé n’est pas une image valide.", "invalid_image")
    }
    if (!metadata.format || !["jpeg", "png", "webp"].includes(metadata.format) || !metadata.width || !metadata.height || metadata.width > 12000 || metadata.height > 12000) {
      throw new ApiError(400, "Format ou dimensions d’image non pris en charge.", "invalid_image")
    }

    let converted: { data: Buffer; info: OutputInfo }
    try {
      converted = await sharp(original, { failOn: "error", limitInputPixels: 40_000_000 })
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer({ resolveWithObject: true })
    } catch {
      throw new ApiError(400, "Impossible de traiter cette image.", "invalid_image")
    }
    if (converted.data.length > 8_000_000) throw new ApiError(413, "L’image convertie dépasse la taille maximale.", "image_too_large")

    await mkdir(mediaDirectory, { recursive: true })
    const storageKey = `${randomUUID()}.webp`
    const temporaryPath = join(mediaDirectory, `.${storageKey}.tmp`)
    const finalPath = join(mediaDirectory, storageKey)
    let finalStored = false
    try {
      await writeFile(temporaryPath, converted.data, { flag: "wx", mode: 0o600 })
      await rename(temporaryPath, finalPath)
      finalStored = true
      const now = new Date().toISOString()
      const id = withTransaction(db, () => db.run(
        `INSERT INTO media_assets (user_id, storage_key, mime_type, size_bytes, width, height, sha256, created_at)
         VALUES (?, ?, 'image/webp', ?, ?, ?, ?, ?)`,
        [user.id, storageKey, converted.data.length, converted.info.width, converted.info.height,
          createHash("sha256").update(converted.data).digest("hex"), now],
      ).lastInsertRowid)
      let visualIndexed = false
      let visualEmbeddingsCount = 0
      try {
        const crops = await extractVisualEmbeddingCrops(converted.data)
        const vectors: Float32Array[] = []
        for (const crop of crops) {
          const vector = normalizeVector(await visualEmbedder.embed(crop))
          if (vector.length === visualEmbedder.dimensions) vectors.push(vector)
        }
        if (vectors.length > 0) {
          withTransaction(db, () => {
            for (const vector of vectors) {
              db.run(
                `INSERT INTO visual_embeddings (user_id, media_asset_id, embedding, dimensions, model, created_at)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [user.id, id, vectorToBuffer(vector), vector.length, visualEmbedder.modelId, now],
              )
            }
          })
          visualIndexed = true
          visualEmbeddingsCount = vectors.length
        }
      } catch (error) {
        // L'upload de la photo reste valide même si le modèle visuel est absent.
        if (!(error instanceof VisualModelUnavailableError)) {
          console.error("Indexation visuelle de la photo impossible", error instanceof Error ? error.message : error)
        }
      }
      res.status(201).json({ asset: { id, mimeType: "image/webp", sizeBytes: converted.data.length, width: converted.info.width, height: converted.info.height }, visualIndexed, visualEmbeddingsCount })
    } catch (error) {
      await unlink(temporaryPath).catch(() => {})
      if (finalStored) await unlink(finalPath).catch(() => {})
      throw error
    }
  }))

  router.get("/media/:id", asyncRoute(async (req, res, next) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    const asset = db.get(
      "SELECT storage_key, mime_type, size_bytes FROM media_assets WHERE id = ? AND user_id = ?",
      [id, user.id],
    ) as { storage_key: string; mime_type: string; size_bytes: number } | undefined
    if (!asset || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/.test(asset.storage_key)) throw new ApiError(404, "Image introuvable.", "not_found")
    const path = join(mediaDirectory, asset.storage_key)
    try {
      const info = await stat(path)
      if (!info.isFile() || info.size !== asset.size_bytes) throw new Error("asset mismatch")
    } catch {
      throw new ApiError(404, "Image introuvable.", "not_found")
    }
    res.setHeader("Content-Type", asset.mime_type)
    res.setHeader("Content-Length", String(asset.size_bytes))
    res.setHeader("Cache-Control", "private, max-age=3600")
    res.setHeader("X-Content-Type-Options", "nosniff")
    createReadStream(path).on("error", next).pipe(res)
  }))

  // -------------------------------------------------------------------------
  // Mode « collecte dataset » : rien n'écrit dans la cave de l'utilisateur.
  // -------------------------------------------------------------------------
  const datasetLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 180,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Trop de requêtes de collecte dataset.", code: "rate_limited" }),
  })
  const datasetUploadLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Trop d’échantillons envoyés.", code: "rate_limited" }),
  })
  const datasetExportLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 12,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Trop d’exports de dataset.", code: "rate_limited" }),
  })
  router.use("/dataset", datasetLimit)

  const getDatasetSession = (userId: number, sessionId: number) => {
    const row = db.get(
      `SELECT ds.*, (SELECT count(*) FROM dataset_samples s WHERE s.session_id = ds.id AND s.user_id = ds.user_id) AS sample_count
       FROM dataset_sessions ds WHERE ds.id = ? AND ds.user_id = ?`,
      [sessionId, userId],
    ) as Record<string, unknown> | undefined
    return row ? rowToDatasetSession(row) : null
  }

  router.post("/dataset/sessions", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(datasetSessionSchema, req.body)
    const keyHeader = req.get("idempotency-key")
    const key = keyHeader ? requireIdempotencyKey(keyHeader) : null
    const requestHash = key ? createHash("sha256").update(JSON.stringify(input)).digest("hex") : null
    if (key && requestHash) {
      const previous = readIdempotencyResponse(db, user.id, key, requestHash)
      if (previous) return res.status(200).json(previous)
    }
    const now = new Date().toISOString()
    const body = withTransaction(db, () => {
      const id = db.run(
        "INSERT INTO dataset_sessions (user_id, store_label, started_at, notes) VALUES (?, ?, ?, ?)",
        [user.id, cleanDatasetField(input.storeLabel, 180), now, cleanDatasetField(input.notes, 2000)],
      ).lastInsertRowid
      const responseBody = { session: getDatasetSession(user.id, id) }
      if (key && requestHash) storeIdempotencyResponse(db, user.id, key, requestHash, responseBody, now)
      return responseBody
    })
    res.status(201).json(body)
  }))

  router.get("/dataset/sessions", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const limit = parseLimit(req.query.limit)
    const rows = db.all(
      `SELECT ds.*, (SELECT count(*) FROM dataset_samples s WHERE s.session_id = ds.id AND s.user_id = ds.user_id) AS sample_count
       FROM dataset_sessions ds WHERE ds.user_id = ?
       ORDER BY ds.started_at DESC, ds.id DESC LIMIT ?`,
      [user.id, limit],
    ) as Record<string, unknown>[]
    res.json({ data: rows.map((row) => rowToDatasetSession(row)) })
  }))

  router.patch("/dataset/sessions/:id/close", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    if (!db.get("SELECT id FROM dataset_sessions WHERE id = ? AND user_id = ?", [id, user.id])) {
      throw new ApiError(404, "Session de collecte introuvable.", "not_found")
    }
    const now = new Date().toISOString()
    db.run(
      "UPDATE dataset_sessions SET ended_at = COALESCE(ended_at, ?) WHERE id = ? AND user_id = ?",
      [now, id, user.id],
    )
    res.json({ session: getDatasetSession(user.id, id) })
  }))

  router.get("/dataset/samples", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const query = parse(z.object({
      sessionId: z.coerce.number().int().positive().optional(),
      status: z.enum(["unlabeled", "auto", "confirmed"]).optional(),
      kind: z.enum(datasetKinds).optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
    }).strict(), req.query)
    const conditions = ["s.user_id = ?"]
    const params: unknown[] = [user.id]
    if (query.sessionId != null) {
      if (!db.get("SELECT id FROM dataset_sessions WHERE id = ? AND user_id = ?", [query.sessionId, user.id])) {
        throw new ApiError(404, "Session de collecte introuvable.", "not_found")
      }
      conditions.push("s.session_id = ?")
      params.push(query.sessionId)
    }
    if (query.status) { conditions.push("s.label_status = ?"); params.push(query.status) }
    if (query.kind) { conditions.push("s.kind = ?"); params.push(query.kind) }
    const rows = db.all(
      `SELECT s.* FROM dataset_samples s WHERE ${conditions.join(" AND ")}
       ORDER BY s.created_at DESC, s.id DESC LIMIT ?`,
      [...params, query.limit ?? 100],
    ) as Record<string, unknown>[]
    res.json({ data: rows.map((row) => rowToDatasetSample(row)) })
  }))

  router.post("/dataset/sessions/:sessionId/samples", datasetUploadLimit, asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const sessionId = parseId(req.params.sessionId)
    if (!db.get("SELECT id FROM dataset_sessions WHERE id = ? AND user_id = ?", [sessionId, user.id])) {
      throw new ApiError(404, "Session de collecte introuvable.", "not_found")
    }
    const upload = await readDatasetMultipart(req)
    if (!upload.image) throw new ApiError(400, "Aucun fichier photo reçu.", "missing_file")
    const fields = parseDatasetUploadFields(upload.fields)
    await ensureValidImage(upload.image)

    const keyHeader = req.get("idempotency-key")
    const key = keyHeader ? requireIdempotencyKey(keyHeader) : null
    const requestHash = key
      ? createHash("sha256").update(JSON.stringify({
          sessionId,
          fields,
          imageSha256: createHash("sha256").update(upload.image).digest("hex"),
        })).digest("hex")
      : null
    if (key && requestHash) {
      const previous = readIdempotencyResponse(db, user.id, key, requestHash)
      if (previous) return res.status(200).json(previous)
    }

    let converted: { data: Buffer; info: OutputInfo }
    try {
      converted = await sharp(upload.image, { failOn: "error", limitInputPixels: 40_000_000 })
        .rotate()
        .flatten({ background: "#ffffff" })
        .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 86 })
        .toBuffer({ resolveWithObject: true })
    } catch {
      throw new ApiError(400, "Impossible de traiter cette image.", "invalid_image")
    }
    if (converted.data.length > 8_000_000) {
      throw new ApiError(413, "L’image convertie dépasse la taille maximale.", "image_too_large")
    }

    let eanValue = fields.ean
    let winery = fields.winery
    let name = fields.name
    let appellation = fields.appellation
    let vintage = fields.vintage
    let color = fields.color
    let autoLabeled = false
    if (fields.autoLabel) {
      try {
        const extraction = await identifyWine({
          db,
          userId: user.id,
          input: {
            barcode: fields.ean ?? undefined,
            winery: fields.winery,
            name: fields.name,
            appellation: fields.appellation,
            vintage: fields.vintage,
            color: fields.color,
            extractOnly: true,
          },
          currentYear: currentYearForUser(db, user.id),
          cellarTempC: readUserSettings(db, user.id).cellarTempC,
          image: converted.data,
          imageMimeType: "image/webp",
          lookupBarcode,
          readLabel,
          extractLabel,
          enrichWine,
        })
        const identified = extraction.identification
        const hasText = Boolean(
          cleanDatasetField(identified.winery, 180)
          || cleanDatasetField(identified.name, 180)
          || cleanDatasetField(identified.appellation, 180)
          || identified.vintage != null,
        )
        winery = winery ?? cleanDatasetField(identified.winery, 180)
        name = name ?? cleanDatasetField(identified.name, 180)
        appellation = appellation ?? cleanDatasetField(identified.appellation, 180)
        vintage = vintage ?? (identified.vintage ?? null)
        if (color == null && hasText) color = datasetColorFromWineColor(identified.color)
        autoLabeled = hasText || Boolean(winery || name || appellation || vintage || color)
      } catch {
        // Le pré-label automatique est best-effort : l'échantillon reste créé.
      }
    }

    const hasLabel = Boolean(eanValue || winery || name || appellation || vintage != null || color)
    const labelStatus = hasLabel ? "auto" : "unlabeled"
    const now = new Date().toISOString()
    let written: { storageKey: string; finalPath: string; temporaryPath: string }
    try {
      written = await writeMediaFile(mediaDirectory, converted.data)
    } catch {
      throw new ApiError(500, "Impossible d’enregistrer la photo.", "media_write_failed")
    }
    try {
      const body = withTransaction(db, () => {
        const mediaAssetId = db.run(
          `INSERT INTO media_assets (user_id, storage_key, mime_type, size_bytes, width, height, sha256, created_at)
           VALUES (?, ?, 'image/webp', ?, ?, ?, ?, ?)`,
          [user.id, written.storageKey, converted.data.length, converted.info.width, converted.info.height,
            createHash("sha256").update(converted.data).digest("hex"), now],
        ).lastInsertRowid
        const sampleId = db.run(
          `INSERT INTO dataset_samples
             (session_id, user_id, media_asset_id, kind, ean, winery, name, appellation, vintage, color,
              boxes_json, label_status, quality_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [sessionId, user.id, mediaAssetId, fields.kind, eanValue, winery, name, appellation, vintage, color,
            JSON.stringify(fields.boxes), labelStatus, fields.quality == null ? null : JSON.stringify(fields.quality), now],
        ).lastInsertRowid
        const row = db.get("SELECT * FROM dataset_samples WHERE id = ? AND user_id = ?", [sampleId, user.id]) as Record<string, unknown>
        const responseBody = { sample: rowToDatasetSample(row), autoLabeled }
        if (key && requestHash) storeIdempotencyResponse(db, user.id, key, requestHash, responseBody, now)
        return responseBody
      })
      res.status(201).json(body)
    } catch (error) {
      await unlink(written.temporaryPath).catch(() => {})
      await unlink(written.finalPath).catch(() => {})
      throw error
    }
  }))

  router.patch("/dataset/samples/:id", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    const existing = db.get("SELECT * FROM dataset_samples WHERE id = ? AND user_id = ?", [id, user.id]) as Record<string, unknown> | undefined
    if (!existing) throw new ApiError(404, "Échantillon introuvable.", "not_found")
    const input = parse(datasetPatchSchema, req.body)
    const sets: string[] = []
    const params: unknown[] = []
    const assign = (column: string, value: unknown) => {
      sets.push(`${column} = ?`)
      params.push(value)
    }
    if (input.kind !== undefined) assign("kind", input.kind)
    if (input.ean !== undefined) assign("ean", input.ean ?? null)
    if (input.winery !== undefined) assign("winery", cleanDatasetField(input.winery, 180))
    if (input.name !== undefined) assign("name", cleanDatasetField(input.name, 180))
    if (input.appellation !== undefined) assign("appellation", cleanDatasetField(input.appellation, 180))
    if (input.vintage !== undefined) assign("vintage", input.vintage ?? null)
    if (input.color !== undefined) assign("color", input.color ?? null)
    if (input.boxes !== undefined) assign("boxes_json", JSON.stringify(input.boxes))
    if (input.quality !== undefined) assign("quality_json", input.quality == null ? null : JSON.stringify(input.quality))
    const identityChanged = ["ean", "winery", "name", "appellation", "vintage", "color"].some((field) => (
      (input as Record<string, unknown>)[field] !== undefined
    ))
    let nextStatus = input.labelStatus ?? String(existing.label_status)
    if (input.labelStatus === undefined && identityChanged && existing.label_status === "unlabeled") nextStatus = "auto"
    if (input.labelStatus !== undefined || nextStatus !== existing.label_status) assign("label_status", nextStatus)
    if (sets.length > 0) {
      db.run(`UPDATE dataset_samples SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`, [...params, id, user.id])
    }
    if (nextStatus === "confirmed" || existing.label_status === "confirmed") {
      await syncSharedVisualSample(user.id, id)
    }
    const row = db.get("SELECT * FROM dataset_samples WHERE id = ? AND user_id = ?", [id, user.id]) as Record<string, unknown>
    res.json({ sample: rowToDatasetSample(row) })
  }))

  router.post("/dataset/samples/:id/confirm", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    if (!db.get("SELECT id FROM dataset_samples WHERE id = ? AND user_id = ?", [id, user.id])) {
      throw new ApiError(404, "Échantillon introuvable.", "not_found")
    }
    db.run("UPDATE dataset_samples SET label_status = 'confirmed' WHERE id = ? AND user_id = ?", [id, user.id])
    await syncSharedVisualSample(user.id, id)
    const row = db.get("SELECT * FROM dataset_samples WHERE id = ? AND user_id = ?", [id, user.id]) as Record<string, unknown>
    res.json({ sample: rowToDatasetSample(row) })
  }))

  router.delete("/dataset/samples/:id", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    const sample = db.get(
      `SELECT s.id, s.media_asset_id, ma.storage_key, ma.sha256
       FROM dataset_samples s
       JOIN media_assets ma ON ma.id = s.media_asset_id AND ma.user_id = s.user_id
       WHERE s.id = ? AND s.user_id = ?`,
      [id, user.id],
    ) as { id: number; media_asset_id: number; storage_key: string; sha256: string } | undefined
    if (!sample) throw new ApiError(404, "Échantillon introuvable.", "not_found")
    let removeAsset = false
    withTransaction(db, () => {
      db.run("DELETE FROM dataset_samples WHERE id = ? AND user_id = ?", [id, user.id])
      const stillUsed = db.get(
        `SELECT 1 AS found FROM dataset_samples WHERE media_asset_id = ? AND user_id = ?
         UNION ALL
         SELECT 1 FROM visual_embeddings WHERE media_asset_id = ? AND user_id = ?
         UNION ALL
         SELECT 1 FROM wines WHERE label_asset_id = ? AND user_id = ?
         LIMIT 1`,
        [sample.media_asset_id, user.id, sample.media_asset_id, user.id, sample.media_asset_id, user.id],
      )
      if (!stillUsed) {
        db.run("DELETE FROM media_assets WHERE id = ? AND user_id = ?", [sample.media_asset_id, user.id])
        removeAsset = true
      }
    })
    if (/^[0-9a-f]{64}$/.test(sample.sha256)) await removeSharedEmbeddingsForHash(sample.sha256)
    if (removeAsset && /^[0-9a-f-]{36}\.webp$/.test(sample.storage_key)) {
      await unlink(join(mediaDirectory, sample.storage_key)).catch(() => {})
    }
    res.status(204).end()
  }))

  router.get("/dataset/export", datasetExportLimit, asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const query = parse(datasetExportQuerySchema, req.query)
    const conditions = ["s.user_id = ?"]
    const params: unknown[] = [user.id]
    if (query.sessionId != null) {
      if (!db.get("SELECT id FROM dataset_sessions WHERE id = ? AND user_id = ?", [query.sessionId, user.id])) {
        throw new ApiError(404, "Session de collecte introuvable.", "not_found")
      }
      conditions.push("s.session_id = ?")
      params.push(query.sessionId)
    }
    if (query.status !== "all") {
      conditions.push("s.label_status = ?")
      params.push(query.status)
    }
    const rows = db.all(
      `SELECT s.*, ma.storage_key, ma.width AS asset_width, ma.height AS asset_height
       FROM dataset_samples s
       JOIN media_assets ma ON ma.id = s.media_asset_id AND ma.user_id = s.user_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY s.id ASC`,
      params,
    ) as Record<string, unknown>[]
    const valid: Array<{ sample: ExportableSample; data: Buffer; width: number; height: number }> = []
    for (const row of rows) {
      const storageKey = String(row.storage_key ?? "")
      if (!/^[0-9a-f-]{36}\.webp$/.test(storageKey)) continue
      try {
        const data = await readFile(join(mediaDirectory, storageKey))
        const sample = rowToDatasetSample(row)
        valid.push({ sample, data, width: Number(row.asset_width), height: Number(row.asset_height) })
      } catch {
        // Photo absente du disque : on n'exporte pas une entrée sans image.
      }
    }
    const samples = valid.map((entry) => entry.sample)
    const manifest = buildManifestEntries(samples, query.split)
    const imageInfo = new Map<number, ExportImageInfo>()
    const zipEntries: ZipEntry[] = [{
      name: "manifest.jsonl",
      data: buildManifestJsonl(manifest.map((entry) => entry.entry)),
    }]
    valid.forEach((entry, index) => {
      const imagePath = manifest[index]!.imagePath
      imageInfo.set(entry.sample.id, {
        width: entry.width,
        height: entry.height,
        fileName: imagePath,
        data: entry.data,
      })
      zipEntries.push({ name: imagePath, data: entry.data })
    })
    if (query.annotations === "coco") {
      zipEntries.push({
        name: "annotations/coco.json",
        data: JSON.stringify(buildCocoJson(samples, manifest, imageInfo), null, 2),
      })
    } else {
      for (const file of buildYoloFiles(samples, manifest).files) {
        zipEntries.push({ name: file.name, data: file.content })
      }
    }
    const archive = createZip(zipEntries)
    res.setHeader("Content-Type", "application/zip")
    res.setHeader("Content-Disposition", `attachment; filename="vinora-dataset-${new Date().toISOString().slice(0, 10)}.zip"`)
    res.setHeader("Cache-Control", "no-store")
    res.setHeader("Content-Length", String(archive.length))
    res.send(archive)
  }))

  router.get("/bottles", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const querySchema = z.object({
      q: z.string().trim().max(120).optional(),
      color: z.enum(["red", "white", "rose", "orange", "other"]).optional(),
      family: z.enum(["red", "white", "sparkling", "rose", "orange", "other"]).optional(),
      region: z.string().trim().max(120).optional(),
      badge: z.string().trim().max(60).optional(),
      vintage: z.coerce.number().int().min(1800).max(2200).optional(),
      in_stock: z.enum(["true", "false"]).optional(),
      location_id: z.coerce.number().int().positive().optional(),
      drink_status: z.enum(["too_young", "mature", "soon", "overdue"]).optional(),
      sort: z.enum(["newest", "name", "vintage", "urgency"]).default("newest"),
      cursor: z.string().max(500).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    }).strict()
    const query = parse(querySchema, req.query)
    const settings = db.get("SELECT warning_years FROM user_settings WHERE user_id = ?", [user.id]) as { warning_years: number } | undefined
    const warningYears = settings?.warning_years ?? 2
    const currentYear = currentYearForUser(db, user.id)
    const cursor = decodeBottleCursor(query.cursor, query.sort)
    const conditions = ["w.user_id = ?", "w.archived_at IS NULL"]
    const params: unknown[] = [user.id]

    if (query.q) {
      const q = `%${query.q.replace(/[\\%_]/g, "\\$&")}%`
      conditions.push("(w.name LIKE ? ESCAPE '\\' COLLATE NOCASE OR COALESCE(w.domaine, '') LIKE ? ESCAPE '\\' COLLATE NOCASE OR COALESCE(w.appellation, '') LIKE ? ESCAPE '\\' COLLATE NOCASE)")
      params.push(q, q, q)
    }
    if (query.color) { conditions.push("w.color = ?"); params.push(query.color) }
    if (query.family) { conditions.push(`${WINE_FAMILY_SQL} = ?`); params.push(query.family) }
    if (query.region) { conditions.push("w.region = ? COLLATE NOCASE"); params.push(query.region) }
    if (query.badge) {
      const region = WINE_REGIONS.find((item) => item.id === query.badge)
      if (!region) throw new ApiError(400, "Badge de région inconnu.", "invalid_badge")
      const matchingIds = (db.all("SELECT id, region FROM wines WHERE user_id = ? AND archived_at IS NULL", [user.id]) as Array<{ id: number; region: string | null }>)
        .filter((row) => matchWineRegion(row.region)?.id === region.id)
        .map((row) => row.id)
      conditions.push(matchingIds.length > 0 ? `w.id IN (${matchingIds.map(() => "?").join(",")})` : "0 = 1")
      params.push(...matchingIds)
    }
    if (query.vintage) { conditions.push("w.vintage_year = ?"); params.push(query.vintage) }
    if (query.in_stock) {
      conditions.push(`${query.in_stock === "true" ? "" : "NOT "}EXISTS (
        SELECT 1 FROM stock_positions sp WHERE sp.user_id = w.user_id AND sp.wine_id = w.id AND sp.quantity_on_hand > 0
      )`)
    }
    if (query.location_id) {
      conditions.push("EXISTS (SELECT 1 FROM stock_positions sp WHERE sp.user_id = w.user_id AND sp.wine_id = w.id AND sp.location_id = ? AND sp.quantity_on_hand > 0)")
      params.push(query.location_id)
    }
    if (query.drink_status) {
      const filter = drinkStatusCondition(query.drink_status, currentYear, warningYears)
      conditions.push(filter.sql)
      params.push(...filter.params)
    }
    if (cursor) {
      const cursorCondition = query.sort === "name"
        ? "(w.name COLLATE NOCASE > ? OR (w.name COLLATE NOCASE = ? AND w.id > ?))"
        : query.sort === "vintage"
          ? "(COALESCE(w.vintage_year, 0) < ? OR (COALESCE(w.vintage_year, 0) = ? AND w.id < ?))"
          : query.sort === "urgency"
            ? `(${WINE_URGENCY_SQL} > ? OR (${WINE_URGENCY_SQL} = ? AND w.id > ?))`
          : "(w.created_at < ? OR (w.created_at = ? AND w.id < ?))"
      conditions.push(cursorCondition)
      params.push(cursor.value, cursor.value, cursor.id)
    }
    const orderBy = query.sort === "name"
      ? "w.name COLLATE NOCASE ASC, w.id ASC"
      : query.sort === "vintage"
        ? "COALESCE(w.vintage_year, 0) DESC, w.id DESC"
        : query.sort === "urgency"
          ? `${WINE_URGENCY_SQL} ASC, w.id ASC`
        : "w.created_at DESC, w.id DESC"
    const rows = db.all(
      `SELECT w.id, w.name, w.domaine, w.appellation, w.region, w.country, w.color, w.wine_type AS wineType,
              w.vintage_year AS vintageYear, w.drink_from_year AS drinkFromYear,
              w.drink_to_year AS drinkToYear, w.barcode_ean AS barcodeEan,
              COALESCE(w.peak_start_year, wc.peak_start_year) AS peakStartYear,
              COALESCE(w.peak_end_year, wc.peak_end_year) AS peakEndYear,
              COALESCE(w.serving_temp_c, wc.serving_temp_c) AS servingTempC,
              COALESCE(w.decanting_minutes, wc.decanting_minutes) AS decantingMinutes,
              w.catalog_id AS catalogId,
              w.created_at AS createdAt,
              COALESCE((SELECT sum(sp.quantity_on_hand) FROM stock_positions sp WHERE sp.user_id = w.user_id AND sp.wine_id = w.id), 0) AS quantityAvailable
       FROM wines w
       LEFT JOIN wine_catalog wc ON wc.id = w.catalog_id
       WHERE ${conditions.join(" AND ")} ORDER BY ${orderBy} LIMIT ?`,
      [...params, query.limit + 1],
    ) as Record<string, unknown>[]
    const hasMore = rows.length > query.limit
    const data = rows.slice(0, query.limit).map((row) => ({
      ...row,
      drinkStatus: classifyDrinkStatus(currentYear, Number(row.drinkFromYear), Number(row.drinkToYear), warningYears),
    }))
    const last = data.at(-1)
    res.json({
      data,
      page: {
        hasMore,
        nextCursor: hasMore && last ? encodeBottleCursor(query.sort, last) : null,
      },
    })
  }))

  router.get("/bottles-summary", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const settings = db.get("SELECT warning_years FROM user_settings WHERE user_id = ?", [user.id]) as { warning_years: number } | undefined
    const warningYears = settings?.warning_years ?? 2
    const currentYear = currentYearForUser(db, user.id)
    const rows = db.all(
      `SELECT w.color, ${WINE_FAMILY_SQL} AS family, w.drink_from_year AS drinkFromYear, w.drink_to_year AS drinkToYear,
              COALESCE((SELECT sum(sp.quantity_on_hand) FROM stock_positions sp WHERE sp.user_id = w.user_id AND sp.wine_id = w.id), 0) AS quantity
       FROM wines w WHERE w.user_id = ? AND w.archived_at IS NULL`,
      [user.id],
    ) as Array<{ color: string; family: string; drinkFromYear: number; drinkToYear: number; quantity: number }>
    const byColor: Record<string, { references: number; bottles: number }> = {}
    const byFamily: Record<string, { references: number; bottles: number }> = {}
    const byStatus: Record<DrinkStatus, { references: number; bottles: number }> = {
      too_young: { references: 0, bottles: 0 },
      mature: { references: 0, bottles: 0 },
      soon: { references: 0, bottles: 0 },
      overdue: { references: 0, bottles: 0 },
    }
    let bottles = 0
    for (const row of rows) {
      const quantity = Number(row.quantity)
      bottles += quantity
      const color = (byColor[row.color] ??= { references: 0, bottles: 0 })
      color.references += 1
      color.bottles += quantity
      const family = (byFamily[row.family] ??= { references: 0, bottles: 0 })
      family.references += 1
      family.bottles += quantity
      const status = byStatus[classifyDrinkStatus(currentYear, Number(row.drinkFromYear), Number(row.drinkToYear), warningYears)]
      status.references += 1
      status.bottles += quantity
    }
    res.json({ data: { currentYear, references: rows.length, bottles, byColor, byFamily, byStatus } })
  }))

  const readAtlas = (userId: number) => {
    const rows = db.all(
      `SELECT w.id, w.region, w.appellation,
              COALESCE(sum(sp.quantity_on_hand), 0) AS quantity
       FROM wines w
       LEFT JOIN stock_positions sp ON sp.user_id = w.user_id AND sp.wine_id = w.id
       WHERE w.user_id = ? AND w.archived_at IS NULL
       GROUP BY w.id`,
      [userId],
    ) as Array<{ id: number; region: string | null; appellation: string | null; quantity: number }>

    const byRegion = new Map<string, { bottles: number; references: number; appellations: Set<string> }>()
    const unmatched = { references: 0, bottles: 0 }
    for (const row of rows) {
      const bottles = Math.max(0, Number(row.quantity))
      const region = matchWineRegion(row.region)
      if (!region) {
        unmatched.references += 1
        unmatched.bottles += bottles
        continue
      }
      const entry = byRegion.get(region.id) ?? { bottles: 0, references: 0, appellations: new Set<string>() }
      entry.bottles += bottles
      entry.references += 1
      if (bottles > 0 && row.appellation?.trim()) entry.appellations.add(row.appellation.trim())
      byRegion.set(region.id, entry)
    }

    const regions = WINE_REGIONS.map((region, index) => {
      const entry = byRegion.get(region.id)
      const bottles = entry?.bottles ?? 0
      return {
        ...region,
        bottles,
        references: entry?.references ?? 0,
        tier: regionBadgeTier(bottles),
        unlocked: regionBadgeTier(bottles) > 0,
        appellations: [...(entry?.appellations ?? [])].sort((first, second) => first.localeCompare(second, "fr")).slice(0, 4),
        order: index,
      }
    })
      .sort((first, second) =>
        Number(second.unlocked) - Number(first.unlocked)
        || second.tier - first.tier
        || second.bottles - first.bottles
        || first.order - second.order)
      .map(({ order: _order, ...region }) => region)

    const unlockedCount = regions.filter((region) => region.unlocked).length
    const collections = COLLECTION_BADGES.map((badge) => ({
      ...badge,
      progress: Math.min(unlockedCount, badge.required),
      unlocked: unlockedCount >= badge.required,
    }))
    const tiers = {
      bronze: regions.filter((region) => region.tier === 1).length,
      silver: regions.filter((region) => region.tier === 2).length,
      gold: regions.filter((region) => region.tier === 3).length,
    }
    return { regions, unlockedCount, collections, tiers, unmatched, tierThresholds: BADGE_TIERS }
  }

  router.get("/badges", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    res.json({ data: readAtlas(user.id) })
  }))

  const readSeenBadges = (userId: number) => {
    const row = db.get("SELECT seen FROM user_badge_celebrations WHERE user_id = ?", [userId]) as { seen: string } | undefined
    return row ? JSON.parse(row.seen) as Record<string, number> : null
  }
  const writeSeenBadges = (userId: number, seen: Record<string, number>) => {
    const now = new Date().toISOString()
    db.run(
      `INSERT INTO user_badge_celebrations (user_id, seen, created_at, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET seen = excluded.seen, updated_at = excluded.updated_at`,
      [userId, JSON.stringify(seen), now, now],
    )
  }

  /** Badges obtenus mais pas encore fêtés à l'écran. */
  router.get("/badges/pending", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const pending = withTransaction(db, () => {
      const atlas = readAtlas(user.id)
      const unlocked = atlas.collections.filter((badge) => badge.unlocked)
      let seen = readSeenBadges(user.id)
      if (!seen) {
        // Premier passage : les badges déjà acquis ne sont pas annoncés en rafale.
        seen = Object.fromEntries([
          ...atlas.regions.filter((region) => region.unlocked).map((region) => [`region:${region.id}`, region.tier]),
          ...unlocked.map((badge) => [`collection:${badge.id}`, 1]),
        ]) as Record<string, number>
        writeSeenBadges(user.id, seen)
      }
      const known = seen
      return {
        unlockedCount: atlas.unlockedCount,
        regions: atlas.regions
          .map(({ id, label, tone, position, bottles, tier }) =>
            ({ id, label, tone, position, bottles, tier, previousTier: known[`region:${id}`] ?? 0 }))
          .filter((region) => region.tier > region.previousTier),
        collections: unlocked
          .filter((badge) => !known[`collection:${badge.id}`])
          .map(({ id, label, required }) => ({ id, label, required })),
      }
    })
    res.json({ data: pending })
  }))

  router.post("/badges/seen", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(badgesSeenSchema, req.body)
    withTransaction(db, () => {
      const seen = readSeenBadges(user.id) ?? {}
      for (const badge of input.badges) seen[badge.id] = Math.max(seen[badge.id] ?? 0, badge.tier)
      writeSeenBadges(user.id, seen)
    })
    res.status(204).end()
  }))

  router.get("/dashboard", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const currentYear = currentYearForUser(db, user.id)
    const settings = db.get("SELECT warning_years FROM user_settings WHERE user_id = ?", [user.id]) as { warning_years: number } | undefined
    const warningYears = settings?.warning_years ?? 2
    const summary = db.get(
      `WITH stock_per_wine AS (
         SELECT w.id, w.drink_from_year, w.drink_to_year,
                COALESCE(sum(sp.quantity_on_hand), 0) AS quantity,
                COALESCE(sum(sp.quantity_on_hand * COALESCE(pl.unit_price_cents, 0)), 0) AS value_cents
         FROM wines w
         LEFT JOIN purchase_lines pl ON pl.wine_id = w.id AND pl.user_id = w.user_id
         LEFT JOIN stock_positions sp ON sp.purchase_line_id = pl.id AND sp.user_id = pl.user_id
         WHERE w.user_id = ? AND w.archived_at IS NULL
         GROUP BY w.id
       )
       SELECT count(*) AS referenceCount,
              COALESCE(sum(quantity), 0) AS bottlesCount,
              COALESCE(sum(value_cents), 0) AS purchaseValueCents,
              COALESCE(sum(CASE WHEN quantity > 0 AND ? >= drink_from_year AND ? < drink_to_year - ? THEN quantity ELSE 0 END), 0) AS matureBottles,
              COALESCE(sum(CASE WHEN quantity > 0 AND ? >= drink_from_year AND ? < drink_to_year AND ? >= drink_to_year - ? THEN quantity ELSE 0 END), 0) AS soonBottles,
              COALESCE(sum(CASE WHEN quantity > 0 AND ? < drink_from_year THEN quantity ELSE 0 END), 0) AS youngBottles,
              COALESCE(sum(CASE WHEN quantity > 0 AND ? >= drink_to_year THEN quantity ELSE 0 END), 0) AS overdueBottles
       FROM stock_per_wine`,
      [user.id, currentYear, currentYear, warningYears, currentYear, currentYear, currentYear, warningYears, currentYear, currentYear],
    )
    const byColor = db.all(
      `SELECT w.color, COALESCE(sum(sp.quantity_on_hand), 0) AS bottles
       FROM wines w LEFT JOIN stock_positions sp ON sp.wine_id = w.id AND sp.user_id = w.user_id
       WHERE w.user_id = ? AND w.archived_at IS NULL GROUP BY w.color ORDER BY w.color`,
      [user.id],
    )
    const byFamily = db.all(
      `SELECT ${WINE_FAMILY_SQL} AS family, COALESCE(sum(sp.quantity_on_hand), 0) AS bottles
       FROM wines w LEFT JOIN stock_positions sp ON sp.wine_id = w.id AND sp.user_id = w.user_id
       WHERE w.user_id = ? AND w.archived_at IS NULL GROUP BY family ORDER BY family`,
      [user.id],
    )
    const drinkNow = bottlesByStatus(db, user.id, "mature", currentYear, warningYears, 5)
    const watch = bottlesByStatus(db, user.id, "soon", currentYear, warningYears, 5)
    const tooYoung = bottlesByStatus(db, user.id, "too_young", currentYear, warningYears, 5)
    const allBottles = allStockBottles(db, user.id, currentYear, warningYears)
    const recentAdditions = db.all(
      `SELECT w.id, w.name, w.domaine, w.vintage_year AS vintageYear, w.color, w.created_at AS createdAt,
              COALESCE(sum(sp.quantity_on_hand), 0) AS quantityAvailable
       FROM wines w LEFT JOIN stock_positions sp ON sp.wine_id = w.id AND sp.user_id = w.user_id
       WHERE w.user_id = ? AND w.archived_at IS NULL
       GROUP BY w.id ORDER BY w.created_at DESC, w.id DESC LIMIT 5`,
      [user.id],
    )
    const recentTastings = db.all(
      `SELECT t.id, t.wine_id AS wineId, w.name AS wineName, t.vintage_snapshot AS vintageYear,
              t.tasted_at AS tastedAt, t.rating_tenths AS ratingTenths, t.pairing
       FROM tastings t JOIN wines w ON w.id = t.wine_id AND w.user_id = t.user_id
       WHERE t.user_id = ? ORDER BY t.tasted_at DESC, t.id DESC LIMIT 5`,
      [user.id],
    )
    res.json({
      year: currentYear,
      summary,
      byColor,
      byFamily,
      priority: drinkNow[0] ?? watch[0] ?? null,
      drinkNow,
      watch,
      tooYoung,
      allBottles,
      recentAdditions,
      recentTastings,
    })
  }))

  router.post("/bottles", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(bottleSchema, req.body)
    const now = new Date().toISOString()
    const keyHeader = req.get("idempotency-key")
    const key = keyHeader ? requireIdempotencyKey(keyHeader) : null
    const requestHash = key ? createHash("sha256").update(JSON.stringify(input)).digest("hex") : null
    if (key && requestHash) {
      const previous = readIdempotencyResponse(db, user.id, key, requestHash)
      if (previous) return res.status(200).json(previous)
    }
    let created: number
    try {
      created = withTransaction(db, () => {
      const labelAssetId = input.labelAssetId ?? null
      if (labelAssetId != null && !db.get("SELECT id FROM media_assets WHERE id = ? AND user_id = ?", [labelAssetId, user.id])) {
        throw new ApiError(404, "Photo introuvable.", "not_found")
      }
      let catalog: WineCatalogRecord | null = null
      if (input.catalogId != null) {
        catalog = getWineCatalogById(db, input.catalogId)
        if (!catalog) throw new ApiError(404, "Fiche catalogue introuvable.", "not_found")
      }
      const peakStartYear = input.peakStartYear ?? catalog?.peakStartYear ?? null
      const peakEndYear = input.peakEndYear ?? catalog?.peakEndYear ?? null
      const servingTempC = input.servingTempC ?? catalog?.servingTempC ?? null
      const decantingMinutes = input.decantingMinutes ?? catalog?.decantingMinutes ?? null
      const foodPairings = input.foodPairings ?? catalog?.foodPairings ?? []
      const sommelierNote = input.sommelierNote ?? catalog?.sommelierNote ?? null
      const alcoholByVolume = input.alcoholByVolume ?? catalog?.alcoholByVolume ?? null
      const result = db.run(
        `INSERT INTO wines
          (user_id, name, domaine, producer, appellation, region, country, color, wine_type, vintage_year,
           barcode_ean, drink_from_year, drink_to_year, personal_notes, label_asset_id,
           catalog_id, peak_start_year, peak_end_year, serving_temp_c, decanting_minutes,
           food_pairings_json, sommelier_note, alcohol_by_volume, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [user.id, input.name, input.domaine ?? null, input.producer ?? null, input.appellation ?? null,
          input.region ?? null, input.country ?? null, input.color, input.wineType, input.vintageYear ?? null,
          input.barcodeEan ?? null, input.drinkFromYear, input.drinkToYear, input.personalNotes ?? null,
          labelAssetId, catalog?.id ?? null, peakStartYear, peakEndYear, servingTempC, decantingMinutes,
          foodPairings.length > 0 ? JSON.stringify(foodPairings) : null, sommelierNote, alcoholByVolume,
          now, now],
      )
      const wineId = result.lastInsertRowid
      for (const grape of [...new Set(input.grapes)]) {
        db.run("INSERT INTO wine_grapes (wine_id, user_id, grape_name) VALUES (?, ?, ?)", [wineId, user.id, grape])
      }
      if (input.openingPurchase) {
        createPurchaseInTransaction(db, user.id, {
          purchasedOn: input.openingPurchase.purchasedOn,
          supplier: input.openingPurchase.supplier ?? null,
          notes: null,
          lines: [{
            wineId,
            quantity: input.openingPurchase.quantity,
            unitPriceCents: input.openingPurchase.unitPriceCents ?? null,
            locationId: input.openingPurchase.locationId,
          }],
        }, now)
      }
      return wineId
      })
    } catch (error) {
      if (error instanceof Error && /UNIQUE constraint failed: wines\.user_id, wines\.barcode_ean/i.test(error.message)) {
        throw new ApiError(409, "Cet EAN est déjà référencé dans ta cave.", "duplicate_ean")
      }
      throw error
    }
    const body = await getBottle(db, user.id, created)
    if (key && requestHash) storeIdempotencyResponse(db, user.id, key, requestHash, body, now)
    res.status(201).json(body)
  }))

  // Utilisé par le mode courses : un EAN déjà référencé ne doit pas être
  // créé une seconde fois (contrainte UNIQUE sur user_id + barcode_ean).
  router.get("/bottles/by-ean/:ean", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const param = req.params.ean
    const value = Array.isArray(param) ? param[0] : param
    if (!value || !/^(?:\d{8}|\d{13,14})$/.test(value) || !isValidEan(value)) {
      throw new ApiError(400, "EAN invalide.", "invalid_ean")
    }
    const wine = db.get(
      `SELECT w.id, w.name, w.archived_at IS NOT NULL AS archived,
              COALESCE(SUM(sp.quantity_on_hand), 0) AS quantityAvailable
       FROM wines w
       LEFT JOIN purchase_lines pl ON pl.wine_id = w.id AND pl.user_id = w.user_id
       LEFT JOIN stock_positions sp ON sp.purchase_line_id = pl.id AND sp.user_id = w.user_id
       WHERE w.user_id = ? AND w.barcode_ean = ?
       GROUP BY w.id
       ORDER BY (w.archived_at IS NOT NULL) ASC, w.id DESC
       LIMIT 1`,
      [user.id, value],
    ) as { id: number; name: string; archived: number; quantityAvailable: number } | undefined
    res.json({ found: wine != null, wine: wine ? { ...wine, archived: Boolean(wine.archived) } : null })
  }))

  router.get("/bottles/:id", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    res.json(await getBottle(db, user.id, parseId(req.params.id)))
  }))

  router.put("/bottles/:id", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    const input = parse(bottlePatchSchema, req.body)
    const { grapes, unitPriceCents, foodPairings, ...fields } = input
    const columnMap: Record<string, string> = {
      name: "name", domaine: "domaine", producer: "producer", appellation: "appellation",
      region: "region", country: "country", color: "color", wineType: "wine_type",
      vintageYear: "vintage_year", barcodeEan: "barcode_ean", drinkFromYear: "drink_from_year",
      drinkToYear: "drink_to_year", personalNotes: "personal_notes", labelAssetId: "label_asset_id",
      catalogId: "catalog_id", peakStartYear: "peak_start_year", peakEndYear: "peak_end_year",
      servingTempC: "serving_temp_c", decantingMinutes: "decanting_minutes",
      sommelierNote: "sommelier_note", alcoholByVolume: "alcohol_by_volume",
    }
    withTransaction(db, () => {
      if (!db.get("SELECT id FROM wines WHERE id = ? AND user_id = ? AND archived_at IS NULL", [id, user.id])) {
        throw new ApiError(404, "Bouteille introuvable.", "not_found")
      }
      if (fields.labelAssetId != null && !db.get("SELECT id FROM media_assets WHERE id = ? AND user_id = ?", [fields.labelAssetId, user.id])) {
        throw new ApiError(404, "Photo introuvable.", "not_found")
      }
      if (fields.catalogId != null && !getWineCatalogById(db, fields.catalogId)) {
        throw new ApiError(404, "Fiche catalogue introuvable.", "not_found")
      }
      const entries = Object.entries(fields).filter(([key]) => key in columnMap)
      if (entries.length > 0) {
        const setters = entries.map(([key]) => `${columnMap[key]} = ?`)
        const values = entries.map(([, value]) => value ?? null)
        db.run(`UPDATE wines SET ${setters.join(", ")}, updated_at = ? WHERE id = ? AND user_id = ?`, [...values, new Date().toISOString(), id, user.id])
      }
      if (foodPairings !== undefined) {
        db.run(
          "UPDATE wines SET food_pairings_json = ?, updated_at = ? WHERE id = ? AND user_id = ?",
          [foodPairings.length > 0 ? JSON.stringify(foodPairings) : null, new Date().toISOString(), id, user.id],
        )
      }
      if (grapes !== undefined) {
        db.run("DELETE FROM wine_grapes WHERE wine_id = ? AND user_id = ?", [id, user.id])
        for (const grape of [...new Set(grapes)]) db.run("INSERT INTO wine_grapes (wine_id, user_id, grape_name) VALUES (?, ?, ?)", [id, user.id, grape])
      }
      if (unitPriceCents !== undefined) {
        const latestLine = db.get(
          `SELECT pl.id
           FROM purchase_lines pl
           JOIN purchases p ON p.id = pl.purchase_id AND p.user_id = pl.user_id
           WHERE pl.wine_id = ? AND pl.user_id = ?
           ORDER BY p.purchased_on DESC, pl.id DESC LIMIT 1`,
          [id, user.id],
        ) as { id: number } | undefined
        if (!latestLine) {
          if (unitPriceCents != null) throw new ApiError(409, "Ajoute d’abord un achat pour renseigner un prix.", "no_purchase")
        } else {
          db.run("UPDATE purchase_lines SET unit_price_cents = ? WHERE id = ? AND user_id = ?", [unitPriceCents, latestLine.id, user.id])
        }
      }
    })
    res.json(await getBottle(db, user.id, id))
  }))

  router.post("/bottles/:id/exit", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    const input = parse(bottleExitSchema, req.body)
    const key = requireIdempotencyKey(req.get("idempotency-key"))
    const requestHash = createHash("sha256").update(JSON.stringify(input)).digest("hex")
    const previous = readIdempotencyResponse(db, user.id, key, requestHash)
    if (previous) return res.status(200).json(previous)

    const result = withTransaction(db, () => {
      if (!db.get("SELECT id FROM wines WHERE id = ? AND user_id = ? AND archived_at IS NULL", [id, user.id])) {
        throw new ApiError(404, "Bouteille introuvable.", "not_found")
      }
      const positions = db.all(
        `SELECT id, quantity_on_hand FROM stock_positions
         WHERE wine_id = ? AND user_id = ? AND quantity_on_hand > 0 ORDER BY id`,
        [id, user.id],
      ) as Array<{ id: number; quantity_on_hand: number }>
      const available = positions.reduce((total, position) => total + position.quantity_on_hand, 0)
      if (available < input.quantity) {
        throw new ApiError(409, `Il ne reste que ${available} bouteille${available === 1 ? "" : "s"} en cave.`, "insufficient_stock")
      }

      const now = new Date().toISOString()
      const reason = `Sortie de cave · ${bottleExitReasons[input.reason]}${input.note ? ` — ${input.note}` : ""}`.slice(0, 500)
      let remaining = input.quantity
      for (const position of positions) {
        if (remaining === 0) break
        const taken = Math.min(remaining, position.quantity_on_hand)
        const updated = db.run(
          `UPDATE stock_positions SET quantity_on_hand = quantity_on_hand - ?, updated_at = ?
           WHERE id = ? AND user_id = ? AND quantity_on_hand >= ?`,
          [taken, now, position.id, user.id, taken],
        )
        if (updated.changes !== 1) throw new ApiError(409, "Le stock a changé ; rechargez la fiche.", "stock_conflict")
        db.run(
          `INSERT INTO stock_movements (user_id, wine_id, stock_position_id, movement_type, quantity_delta, reason, created_at)
           VALUES (?, ?, ?, 'adjustment', ?, ?, ?)`,
          [user.id, id, position.id, -taken, reason, now],
        )
        remaining -= taken
      }
      const body = { quantityRemoved: input.quantity, quantityAvailable: available - input.quantity }
      storeIdempotencyResponse(db, user.id, key, requestHash, body, now)
      return body
    })
    res.status(201).json(result)
  }))

  router.delete("/bottles/:id", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    withTransaction(db, () => {
      const bottle = db.get("SELECT id FROM wines WHERE id = ? AND user_id = ? AND archived_at IS NULL", [id, user.id])
      if (!bottle) throw new ApiError(404, "Bouteille introuvable.", "not_found")
      const now = new Date().toISOString()
      const positions = db.all(
        "SELECT id, quantity_on_hand FROM stock_positions WHERE wine_id = ? AND user_id = ? AND quantity_on_hand > 0",
        [id, user.id],
      ) as Array<{ id: number; quantity_on_hand: number }>
      for (const position of positions) {
        db.run("UPDATE stock_positions SET quantity_on_hand = 0, updated_at = ? WHERE id = ? AND user_id = ?", [now, position.id, user.id])
        db.run(
          `INSERT INTO stock_movements (user_id, wine_id, stock_position_id, movement_type, quantity_delta, reason, created_at)
           VALUES (?, ?, ?, 'adjustment', ?, ?, ?)`,
          [user.id, id, position.id, -position.quantity_on_hand, "Archivage de la référence", now],
        )
      }
      db.run("UPDATE wines SET archived_at = ?, updated_at = ? WHERE id = ? AND user_id = ?", [now, now, id, user.id])
    })
    res.status(204).end()
  }))

  router.get("/purchases", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const limit = parseLimit(req.query.limit)
    const rows = db.all(
      `SELECT p.id, p.purchased_on AS purchasedOn, p.supplier, p.notes, p.created_at AS createdAt,
              pl.id AS lineId, pl.wine_id AS wineId, w.name AS wineName, w.vintage_year AS vintageYear,
              pl.quantity_received AS quantityReceived, pl.unit_price_cents AS unitPriceCents,
              pl.currency_code AS currencyCode,
              (SELECT COALESCE(sum(sp.quantity_on_hand), 0) FROM stock_positions sp WHERE sp.purchase_line_id = pl.id AND sp.user_id = p.user_id) AS quantityAvailable
       FROM purchases p JOIN purchase_lines pl ON pl.purchase_id = p.id AND pl.user_id = p.user_id
       JOIN wines w ON w.id = pl.wine_id AND w.user_id = pl.user_id
       WHERE p.user_id = ? ORDER BY p.purchased_on DESC, p.id DESC, pl.id LIMIT ?`,
      [user.id, limit],
    )
    res.json({ data: rows })
  }))

  router.post("/purchases", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(purchaseSchema, req.body)
    const key = requireIdempotencyKey(req.get("idempotency-key"))
    const requestHash = createHash("sha256").update(JSON.stringify(input)).digest("hex")
    const previous = db.get("SELECT request_sha256, response_json FROM idempotency_keys WHERE user_id = ? AND idempotency_key = ?", [user.id, key]) as { request_sha256: string; response_json: string } | undefined
    if (previous) {
      if (previous.request_sha256 !== requestHash) throw new ApiError(409, "Cette clé a déjà servi pour une autre requête.", "idempotency_conflict")
      return res.status(200).json(JSON.parse(previous.response_json))
    }
    const body = withTransaction(db, () => {
      const id = createPurchaseInTransaction(db, user.id, input, new Date().toISOString())
      const responseBody = { purchase: getPurchase(db, user.id, id) }
      db.run(
        `INSERT INTO idempotency_keys (user_id, idempotency_key, request_sha256, response_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [user.id, key, requestHash, JSON.stringify(responseBody), new Date().toISOString()],
      )
      return responseBody
    })
    res.status(201).json(body)
  }))

  router.get("/tastings", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const limit = parseLimit(req.query.limit)
    res.json({ data: db.all(
      `SELECT t.id, t.wine_id AS wineId, w.name AS wineName, t.tasted_at AS tastedAt,
              t.vintage_snapshot AS vintageYear, t.quantity_consumed AS quantityConsumed,
              t.rating_tenths AS ratingTenths, t.comment, t.pairing, t.notes_json AS notesJson
       FROM tastings t JOIN wines w ON w.id = t.wine_id AND w.user_id = t.user_id
       WHERE t.user_id = ? ORDER BY t.tasted_at DESC, t.id DESC LIMIT ?`,
      [user.id, limit],
    ).map((row: Record<string, unknown>) => withTastingNotes(row)) })
  }))

  router.post("/tastings", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(tastingSchema, req.body)
    const key = requireIdempotencyKey(req.get("idempotency-key"))
    const requestHash = createHash("sha256").update(JSON.stringify(input)).digest("hex")
    const previous = db.get("SELECT request_sha256, response_json FROM idempotency_keys WHERE user_id = ? AND idempotency_key = ?", [user.id, key]) as { request_sha256: string; response_json: string } | undefined
    if (previous) {
      if (previous.request_sha256 !== requestHash) throw new ApiError(409, "Cette clé a déjà servi pour une autre requête.", "idempotency_conflict")
      return res.status(200).json(JSON.parse(previous.response_json))
    }

    const result = withTransaction(db, () => {
      const position = db.get(
        `SELECT sp.id, sp.quantity_on_hand, sp.wine_id, w.vintage_year
         FROM stock_positions sp JOIN wines w ON w.id = sp.wine_id AND w.user_id = sp.user_id
         WHERE sp.id = ? AND sp.user_id = ? AND sp.wine_id = ? AND w.archived_at IS NULL`,
        [input.stockPositionId, user.id, input.wineId],
      ) as { id: number; quantity_on_hand: number; wine_id: number; vintage_year: number | null } | undefined
      if (!position) throw new ApiError(404, "Position de stock introuvable.", "not_found")
      if (position.quantity_on_hand < input.quantityConsumed) throw new ApiError(409, "Stock insuffisant.", "insufficient_stock")
      const now = new Date().toISOString()
      const tastingId = db.run(
        `INSERT INTO tastings
          (user_id, wine_id, stock_position_id, quantity_consumed, tasted_at, vintage_snapshot, rating_tenths, comment, pairing, notes_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [user.id, input.wineId, input.stockPositionId, input.quantityConsumed, input.tastedAt ?? now,
          position.vintage_year, input.ratingTenths ?? null, input.comment ?? null, input.pairing ?? null,
          input.notes && (input.notes.nose.length || input.notes.palate.length || input.notes.finish.length) ? JSON.stringify(input.notes) : null, now],
      ).lastInsertRowid
      const updated = db.run(
        "UPDATE stock_positions SET quantity_on_hand = quantity_on_hand - ?, updated_at = ? WHERE id = ? AND user_id = ? AND quantity_on_hand >= ?",
        [input.quantityConsumed, now, input.stockPositionId, user.id, input.quantityConsumed],
      )
      if (updated.changes !== 1) throw new ApiError(409, "Le stock a changé ; rechargez la fiche.", "stock_conflict")
      db.run(
        `INSERT INTO stock_movements (user_id, wine_id, stock_position_id, movement_type, quantity_delta, reason, tasting_id, created_at)
         VALUES (?, ?, ?, 'consume', ?, 'Dégustation', ?, ?)`,
        [user.id, input.wineId, input.stockPositionId, -input.quantityConsumed, tastingId, now],
      )
      const body = {
        tasting: withTastingNotes(db.get(
          `SELECT t.id, t.wine_id AS wineId, w.name AS wineName, t.tasted_at AS tastedAt,
                  t.vintage_snapshot AS vintageYear, t.quantity_consumed AS quantityConsumed,
                  t.rating_tenths AS ratingTenths, t.comment, t.pairing, t.notes_json AS notesJson
           FROM tastings t JOIN wines w ON w.id = t.wine_id AND w.user_id = t.user_id
           WHERE t.id = ? AND t.user_id = ?`,
          [tastingId, user.id],
        ) as Record<string, unknown> | undefined),
        stockRemaining: position.quantity_on_hand - input.quantityConsumed,
      }
      db.run(
        `INSERT INTO idempotency_keys (user_id, idempotency_key, request_sha256, response_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [user.id, key, requestHash, JSON.stringify(body), now],
      )
      return body
    })
    res.status(201).json(result)
  }))

  router.get("/tastings/:id", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    const row = db.get(
      `SELECT t.id, t.wine_id AS wineId, w.name AS wineName, t.tasted_at AS tastedAt,
              t.vintage_snapshot AS vintageYear, t.quantity_consumed AS quantityConsumed,
              t.rating_tenths AS ratingTenths, t.comment, t.pairing, t.notes_json AS notesJson
       FROM tastings t JOIN wines w ON w.id = t.wine_id AND w.user_id = t.user_id
       WHERE t.id = ? AND t.user_id = ?`,
      [id, user.id],
    ) as Record<string, unknown> | undefined
    if (!row) throw new ApiError(404, "Dégustation introuvable.", "not_found")
    res.json({ tasting: withTastingNotes(row) })
  }))

  router.get("/spirits", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const querySchema = z.object({
      q: z.string().trim().max(120).optional(),
      category: spiritCategory.optional(),
      gift: z.enum(["true", "false"]).optional(),
      sort: z.enum(["newest", "name"]).default("newest"),
      cursor: z.string().max(500).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    }).strict()
    const query = parse(querySchema, req.query)
    const cursor = decodeBottleCursor(query.cursor, query.sort)
    const conditions = ["s.user_id = ?", "s.archived_at IS NULL"]
    const params: unknown[] = [user.id]

    if (query.q) {
      const q = `%${query.q.replace(/[\\%_]/g, "\\$&")}%`
      conditions.push(`(s.name LIKE ? ESCAPE '\\' COLLATE NOCASE OR COALESCE(s.producer, '') LIKE ? ESCAPE '\\' COLLATE NOCASE OR COALESCE(s.region, '') LIKE ? ESCAPE '\\' COLLATE NOCASE OR COALESCE(s.spirit_type, '') LIKE ? ESCAPE '\\' COLLATE NOCASE)`)
      params.push(q, q, q, q)
    }
    if (query.category) { conditions.push("s.category = ?"); params.push(query.category) }
    if (query.gift) { conditions.push("s.is_gift = ?"); params.push(query.gift === "true" ? 1 : 0) }
    if (cursor) {
      const cursorCondition = query.sort === "name"
        ? "(s.name COLLATE NOCASE > ? OR (s.name COLLATE NOCASE = ? AND s.id > ?))"
        : "(s.created_at < ? OR (s.created_at = ? AND s.id < ?))"
      conditions.push(cursorCondition)
      params.push(cursor.value, cursor.value, cursor.id)
    }
    const orderBy = query.sort === "name" ? "s.name COLLATE NOCASE ASC, s.id ASC" : "s.created_at DESC, s.id DESC"
    const rows = db.all(
      `SELECT s.id, s.name, s.category, s.spirit_type AS spiritType, s.producer, s.region,
              s.age_label AS ageLabel, s.abv_tenths AS abvTenths, s.volume_cl AS volumeCl,
              s.cask, s.bottled_year AS bottledYear, s.location_label AS locationLabel,
              s.price_cents AS priceCents, s.aromas_json AS aromasJson, s.personal_notes AS personalNotes,
              s.is_gift AS isGift, s.gift_from AS giftFrom, s.gift_occasion AS giftOccasion,
              s.created_at AS createdAt, s.updated_at AS updatedAt,
              COALESCE(st.sealed_quantity, 0) AS sealedQuantity
       FROM spirits s
       LEFT JOIN spirit_stock st ON st.spirit_id = s.id AND st.user_id = s.user_id
       WHERE ${conditions.join(" AND ")} ORDER BY ${orderBy} LIMIT ?`,
      [...params, query.limit + 1],
    ) as Record<string, unknown>[]
    const hasMore = rows.length > query.limit
    const pageRows = rows.slice(0, query.limit)
    const ids = pageRows.map((row) => Number(row.id))
    const openRows = ids.length
      ? db.all(
          `SELECT id, spirit_id AS spiritId, fill_percent AS fillPercent, opened_at AS openedAt
           FROM spirit_open_bottles
           WHERE user_id = ? AND finished_at IS NULL AND spirit_id IN (${ids.map(() => "?").join(",")})
           ORDER BY id DESC`,
          [user.id, ...ids],
        ) as Array<{ id: number; spiritId: number; fillPercent: number; openedAt: string }>
      : []
    const data = pageRows.map((row) => {
      const { aromasJson, ...rest } = row
      const sealedQuantity = Number(row.sealedQuantity)
      const openBottles = openRows
        .filter((bottle) => Number(bottle.spiritId) === Number(row.id))
        .map(({ spiritId: _spiritId, ...bottle }) => bottle)
      return {
        ...rest,
        isGift: Number(row.isGift) === 1,
        giftFrom: row.giftFrom ?? null,
        giftOccasion: row.giftOccasion ?? null,
        sealedQuantity,
        openBottles,
        totalQuantity: sealedQuantity + openBottles.length,
        aromas: parseSpiritAromas(aromasJson),
      }
    })
    const last = data.at(-1)
    res.json({
      data,
      page: {
        hasMore,
        nextCursor: hasMore && last ? encodeBottleCursor(query.sort, last) : null,
      },
    })
  }))

  router.get("/spirits-summary", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const rows = db.all(
      `SELECT s.id, s.category, s.price_cents AS priceCents, s.is_gift AS isGift,
              COALESCE(st.sealed_quantity, 0) AS sealedQuantity,
              (SELECT count(*) FROM spirit_open_bottles ob WHERE ob.user_id = s.user_id AND ob.spirit_id = s.id AND ob.finished_at IS NULL) AS openCount
       FROM spirits s
       LEFT JOIN spirit_stock st ON st.spirit_id = s.id AND st.user_id = s.user_id
       WHERE s.user_id = ? AND s.archived_at IS NULL`,
      [user.id],
    ) as Array<{ id: number; category: string; priceCents: number | null; isGift: number; sealedQuantity: number; openCount: number }>
    const byCategory: Record<string, { references: number; bottles: number; sealed: number; open: number }> = {}
    let bottles = 0, sealed = 0, open = 0, gifts = 0, valueCents = 0
    for (const row of rows) {
      const sealedQuantity = Number(row.sealedQuantity)
      const openCount = Number(row.openCount)
      const total = sealedQuantity + openCount
      bottles += total
      sealed += sealedQuantity
      open += openCount
      if (Number(row.isGift) === 1) gifts += 1
      valueCents += total * Number(row.priceCents ?? 0)
      const entry = (byCategory[row.category] ??= { references: 0, bottles: 0, sealed: 0, open: 0 })
      entry.references += 1
      entry.bottles += total
      entry.sealed += sealedQuantity
      entry.open += openCount
    }
    res.json({ data: { references: rows.length, bottles, sealed, open, gifts, valueCents, byCategory } })
  }))

  router.post("/spirits", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(spiritCreateSchema, req.body)
    const now = new Date().toISOString()
    const keyHeader = req.get("idempotency-key")
    const key = keyHeader ? requireIdempotencyKey(keyHeader) : null
    const requestHash = key ? createHash("sha256").update(JSON.stringify(input)).digest("hex") : null
    if (key && requestHash) {
      const previous = readIdempotencyResponse(db, user.id, key, requestHash)
      if (previous) return res.status(200).json(previous)
    }
    const created = withTransaction(db, () => {
      const id = db.run(
        `INSERT INTO spirits
          (user_id, name, category, spirit_type, producer, region, age_label, abv_tenths, volume_cl,
           cask, bottled_year, location_label, price_cents, aromas_json, personal_notes,
           is_gift, gift_from, gift_occasion, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [user.id, input.name, input.category, input.spiritType ?? null, input.producer ?? null, input.region ?? null,
          input.ageLabel ?? null, input.abvTenths ?? null, input.volumeCl ?? 70, input.cask ?? null,
          input.bottledYear ?? null, input.locationLabel ?? null, input.priceCents ?? null,
          input.aromas && input.aromas.length > 0 ? JSON.stringify(input.aromas) : null,
          input.personalNotes ?? null,
          input.isGift ? 1 : 0,
          input.isGift ? input.giftFrom ?? null : null,
          input.isGift ? input.giftOccasion ?? null : null,
          now, now],
      ).lastInsertRowid
      db.run(
        "INSERT INTO spirit_stock (spirit_id, user_id, sealed_quantity, updated_at) VALUES (?, ?, ?, ?)",
        [id, user.id, input.initialSealedQuantity, now],
      )
      return id
    })
    const body = getSpirit(db, user.id, created)
    if (key && requestHash) storeIdempotencyResponse(db, user.id, key, requestHash, body, now)
    res.status(201).json(body)
  }))

  router.get("/spirits/:id", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    res.json(getSpirit(db, user.id, parseId(req.params.id)))
  }))

  router.put("/spirits/:id", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    const input = parse(spiritUpdateSchema, req.body)
    const { aromas, isGift, giftFrom, giftOccasion, ...fields } = input
    const columnMap: Record<string, string> = {
      name: "name", category: "category", spiritType: "spirit_type", producer: "producer", region: "region",
      ageLabel: "age_label", abvTenths: "abv_tenths", volumeCl: "volume_cl", cask: "cask",
      bottledYear: "bottled_year", locationLabel: "location_label", priceCents: "price_cents",
      personalNotes: "personal_notes",
    }
    withTransaction(db, () => {
      const existing = db.get(
        "SELECT id, is_gift FROM spirits WHERE id = ? AND user_id = ? AND archived_at IS NULL",
        [id, user.id],
      ) as { id: number; is_gift: number } | undefined
      if (!existing) throw new ApiError(404, "Spiritueux introuvable.", "not_found")
      const entries = Object.entries(fields).filter(([key, value]) => key in columnMap && value !== undefined)
      const setters = entries.map(([key]) => `${columnMap[key]} = ?`)
      const values = entries.map(([, value]) => value ?? null)
      if (aromas !== undefined) {
        setters.push("aromas_json = ?")
        values.push(aromas.length > 0 ? JSON.stringify(aromas) : null)
      }
      const nextGift = isGift !== undefined ? (isGift ? 1 : 0) : Number(existing.is_gift)
      if (isGift !== undefined) {
        setters.push("is_gift = ?")
        values.push(nextGift)
      }
      if (nextGift === 0) {
        setters.push("gift_from = NULL", "gift_occasion = NULL")
      } else {
        if (giftFrom !== undefined) {
          setters.push("gift_from = ?")
          values.push(giftFrom ?? null)
        }
        if (giftOccasion !== undefined) {
          setters.push("gift_occasion = ?")
          values.push(giftOccasion ?? null)
        }
      }
      db.run(
        `UPDATE spirits SET ${setters.join(", ")}, updated_at = ? WHERE id = ? AND user_id = ?`,
        [...values, new Date().toISOString(), id, user.id],
      )
    })
    res.json(getSpirit(db, user.id, id))
  }))

  router.delete("/spirits/:id", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    withTransaction(db, () => {
      if (!db.get("SELECT id FROM spirits WHERE id = ? AND user_id = ? AND archived_at IS NULL", [id, user.id])) {
        throw new ApiError(404, "Spiritueux introuvable.", "not_found")
      }
      const now = new Date().toISOString()
      db.run("UPDATE spirit_stock SET sealed_quantity = 0, updated_at = ? WHERE spirit_id = ? AND user_id = ?", [now, id, user.id])
      db.run(
        "UPDATE spirit_open_bottles SET fill_percent = 0, finished_at = ?, updated_at = ? WHERE spirit_id = ? AND user_id = ? AND finished_at IS NULL",
        [now, now, id, user.id],
      )
      db.run("UPDATE spirits SET archived_at = ?, updated_at = ? WHERE id = ? AND user_id = ?", [now, now, id, user.id])
    })
    res.status(204).end()
  }))

  router.post("/spirits/:id/open", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    const key = requireIdempotencyKey(req.get("idempotency-key"))
    const requestHash = createHash("sha256").update(JSON.stringify({ action: "open", spiritId: id })).digest("hex")
    const previous = readIdempotencyResponse(db, user.id, key, requestHash)
    if (previous) return res.status(200).json(previous)
    const result = withTransaction(db, () => {
      if (!db.get("SELECT id FROM spirits WHERE id = ? AND user_id = ? AND archived_at IS NULL", [id, user.id])) {
        throw new ApiError(404, "Spiritueux introuvable.", "not_found")
      }
      const now = new Date().toISOString()
      const updated = db.run(
        "UPDATE spirit_stock SET sealed_quantity = sealed_quantity - 1, updated_at = ? WHERE spirit_id = ? AND user_id = ? AND sealed_quantity >= 1",
        [now, id, user.id],
      )
      if (updated.changes !== 1) throw new ApiError(409, "Aucune bouteille scellée en stock.", "insufficient_stock")
      const openBottleId = db.run(
        `INSERT INTO spirit_open_bottles (user_id, spirit_id, fill_percent, opened_at, created_at, updated_at)
         VALUES (?, ?, 100, ?, ?, ?)`,
        [user.id, id, now, now, now],
      ).lastInsertRowid
      const body = { ...getSpiritStockState(db, user.id, id), openBottleId: Number(openBottleId) }
      storeIdempotencyResponse(db, user.id, key, requestHash, body, now)
      return body
    })
    res.status(201).json(result)
  }))

  router.post("/spirits/:id/stock", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    const input = parse(spiritStockSchema, req.body)
    const key = requireIdempotencyKey(req.get("idempotency-key"))
    const requestHash = createHash("sha256").update(JSON.stringify({ spiritId: id, input })).digest("hex")
    const previous = readIdempotencyResponse(db, user.id, key, requestHash)
    if (previous) return res.status(200).json(previous)
    const result = withTransaction(db, () => {
      if (!db.get("SELECT id FROM spirits WHERE id = ? AND user_id = ? AND archived_at IS NULL", [id, user.id])) {
        throw new ApiError(404, "Spiritueux introuvable.", "not_found")
      }
      const now = new Date().toISOString()
      db.run(
        `INSERT INTO spirit_stock (spirit_id, user_id, sealed_quantity, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(spirit_id, user_id) DO UPDATE SET
           sealed_quantity = spirit_stock.sealed_quantity + excluded.sealed_quantity,
           updated_at = excluded.updated_at`,
        [id, user.id, input.quantity, now],
      )
      if (input.unitPriceCents !== undefined) {
        db.run(
          "UPDATE spirits SET price_cents = ?, updated_at = ? WHERE id = ? AND user_id = ?",
          [input.unitPriceCents ?? null, now, id, user.id],
        )
      }
      const priceRow = db.get("SELECT price_cents FROM spirits WHERE id = ? AND user_id = ?", [id, user.id]) as { price_cents: number | null } | undefined
      const body = { ...getSpiritStockState(db, user.id, id), priceCents: priceRow?.price_cents ?? null }
      storeIdempotencyResponse(db, user.id, key, requestHash, body, now)
      return body
    })
    res.status(201).json(result)
  }))

  router.post("/spirits/:id/tastings", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    const input = parse(spiritTastingSchema, req.body)
    const key = requireIdempotencyKey(req.get("idempotency-key"))
    const requestHash = createHash("sha256").update(JSON.stringify({ spiritId: id, input })).digest("hex")
    const previous = readIdempotencyResponse(db, user.id, key, requestHash)
    if (previous) return res.status(200).json(previous)
    const result = withTransaction(db, () => {
      if (!db.get("SELECT id FROM spirits WHERE id = ? AND user_id = ? AND archived_at IS NULL", [id, user.id])) {
        throw new ApiError(404, "Spiritueux introuvable.", "not_found")
      }
      const now = new Date().toISOString()
      let openBottleId: number | null = null
      if (input.source === "open") {
        const bottle = db.get(
          `SELECT id, fill_percent FROM spirit_open_bottles
           WHERE id = ? AND spirit_id = ? AND user_id = ? AND finished_at IS NULL`,
          [input.openBottleId, id, user.id],
        ) as { id: number; fill_percent: number } | undefined
        if (!bottle) throw new ApiError(404, "Bouteille entamée introuvable.", "not_found")
        if (input.remainingPercent > bottle.fill_percent) {
          throw new ApiError(409, "Le niveau restant ne peut pas dépasser le niveau actuel de la bouteille.", "invalid_level")
        }
        const update = db.run(
          `UPDATE spirit_open_bottles
           SET fill_percent = ?, finished_at = ?, updated_at = ?
           WHERE id = ? AND user_id = ? AND spirit_id = ? AND finished_at IS NULL AND fill_percent = ?`,
          [input.remainingPercent, input.remainingPercent === 0 ? now : null, now, bottle.id, user.id, id, bottle.fill_percent],
        )
        if (update.changes !== 1) throw new ApiError(409, "La bouteille a changé ; rechargez la fiche.", "stock_conflict")
        openBottleId = Number(bottle.id)
      } else {
        const stockUpdate = db.run(
          "UPDATE spirit_stock SET sealed_quantity = sealed_quantity - 1, updated_at = ? WHERE spirit_id = ? AND user_id = ? AND sealed_quantity >= 1",
          [now, id, user.id],
        )
        if (stockUpdate.changes !== 1) throw new ApiError(409, "Aucune bouteille scellée en stock.", "insufficient_stock")
        if (input.remainingPercent > 0) {
          const inserted = db.run(
            `INSERT INTO spirit_open_bottles (user_id, spirit_id, fill_percent, opened_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [user.id, id, input.remainingPercent, now, now, now],
          ).lastInsertRowid
          openBottleId = Number(inserted)
        }
      }
      const tastingId = db.run(
        `INSERT INTO spirit_tastings (user_id, spirit_id, source, open_bottle_id, tasted_at, rating_tenths, moment, comment, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [user.id, id, input.source, openBottleId, input.tastedAt ?? now, input.ratingTenths ?? null, input.moment ?? null, input.comment ?? null, now],
      ).lastInsertRowid
      const tasting = db.get(
        `SELECT id, source, open_bottle_id AS openBottleId, tasted_at AS tastedAt, rating_tenths AS ratingTenths,
                moment, comment, created_at AS createdAt
         FROM spirit_tastings WHERE id = ? AND user_id = ?`,
        [tastingId, user.id],
      )
      const body = { tasting, ...getSpiritStockState(db, user.id, id) }
      storeIdempotencyResponse(db, user.id, key, requestHash, body, now)
      return body
    })
    res.status(201).json(result)
  }))

  router.post("/stock/adjustments", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(stockAdjustmentSchema, req.body)
    const key = requireIdempotencyKey(req.get("idempotency-key"))
    const requestHash = createHash("sha256").update(JSON.stringify(input)).digest("hex")
    const previous = readIdempotencyResponse(db, user.id, key, requestHash)
    if (previous) return res.status(200).json(previous)

    const result = withTransaction(db, () => {
      const position = db.get(
        "SELECT quantity_on_hand FROM stock_positions WHERE id = ? AND user_id = ?",
        [input.stockPositionId, user.id],
      ) as { quantity_on_hand: number } | undefined
      if (!position) throw new ApiError(404, "Position de stock introuvable.", "not_found")
      const nextQuantity = position.quantity_on_hand + input.delta
      if (nextQuantity < 0) throw new ApiError(409, "La correction dépasserait le stock disponible.", "insufficient_stock")
      const now = new Date().toISOString()
      const update = db.run(
        `UPDATE stock_positions SET quantity_on_hand = ?, updated_at = ?
         WHERE id = ? AND user_id = ? AND quantity_on_hand = ?`,
        [nextQuantity, now, input.stockPositionId, user.id, position.quantity_on_hand],
      )
      if (update.changes !== 1) throw new ApiError(409, "Le stock a changé ; rechargez la fiche.", "stock_conflict")
      db.run(
        `INSERT INTO stock_movements (user_id, wine_id, stock_position_id, movement_type, quantity_delta, reason, created_at)
         SELECT user_id, wine_id, id, 'adjustment', ?, ?, ? FROM stock_positions WHERE id = ? AND user_id = ?`,
        [input.delta, input.reason, now, input.stockPositionId, user.id],
      )
      const body = { stockPositionId: input.stockPositionId, quantityAvailable: nextQuantity }
      storeIdempotencyResponse(db, user.id, key, requestHash, body, now)
      return body
    })
    res.status(201).json(result)
  }))

  router.post("/stock/transfers", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(stockTransferSchema, req.body)
    const key = requireIdempotencyKey(req.get("idempotency-key"))
    const requestHash = createHash("sha256").update(JSON.stringify(input)).digest("hex")
    const previous = readIdempotencyResponse(db, user.id, key, requestHash)
    if (previous) return res.status(200).json(previous)

    const result = withTransaction(db, () => {
      const source = db.get(
        `SELECT id, user_id, purchase_line_id, wine_id, location_id, quantity_on_hand
         FROM stock_positions WHERE id = ? AND user_id = ?`,
        [input.sourcePositionId, user.id],
      ) as { id: number; user_id: number; purchase_line_id: number; wine_id: number; location_id: number; quantity_on_hand: number } | undefined
      if (!source) throw new ApiError(404, "Position de stock source introuvable.", "not_found")
      if (source.location_id === input.targetLocationId) throw new ApiError(400, "Choisis un autre emplacement de destination.", "same_location")
      if (!db.get("SELECT id FROM locations WHERE id = ? AND user_id = ? AND archived_at IS NULL", [input.targetLocationId, user.id])) {
        throw new ApiError(404, "Emplacement de destination introuvable.", "not_found")
      }
      if (source.quantity_on_hand < input.quantity) throw new ApiError(409, "Stock insuffisant pour ce déplacement.", "insufficient_stock")

      const now = new Date().toISOString()
      const decrement = db.run(
        `UPDATE stock_positions SET quantity_on_hand = quantity_on_hand - ?, updated_at = ?
         WHERE id = ? AND user_id = ? AND quantity_on_hand >= ?`,
        [input.quantity, now, source.id, user.id, input.quantity],
      )
      if (decrement.changes !== 1) throw new ApiError(409, "Le stock a changé ; rechargez la fiche.", "stock_conflict")

      const existingTarget = db.get(
        "SELECT id FROM stock_positions WHERE purchase_line_id = ? AND location_id = ? AND user_id = ?",
        [source.purchase_line_id, input.targetLocationId, user.id],
      ) as { id: number } | undefined
      let targetPositionId: number
      if (existingTarget) {
        db.run(
          "UPDATE stock_positions SET quantity_on_hand = quantity_on_hand + ?, updated_at = ? WHERE id = ? AND user_id = ?",
          [input.quantity, now, existingTarget.id, user.id],
        )
        targetPositionId = existingTarget.id
      } else {
        targetPositionId = db.run(
          `INSERT INTO stock_positions (user_id, purchase_line_id, wine_id, location_id, quantity_on_hand, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [user.id, source.purchase_line_id, source.wine_id, input.targetLocationId, input.quantity, now, now],
        ).lastInsertRowid
      }

      const transferId = randomUUID()
      db.run(
        `INSERT INTO stock_movements (user_id, wine_id, stock_position_id, movement_type, quantity_delta, transfer_id, created_at)
         VALUES (?, ?, ?, 'transfer_out', ?, ?, ?), (?, ?, ?, 'transfer_in', ?, ?, ?)`,
        [user.id, source.wine_id, source.id, -input.quantity, transferId, now,
          user.id, source.wine_id, targetPositionId, input.quantity, transferId, now],
      )
      const body = {
        transferId,
        sourcePositionId: source.id,
        targetPositionId,
        quantity: input.quantity,
      }
      storeIdempotencyResponse(db, user.id, key, requestHash, body, now)
      return body
    })
    res.status(201).json(result)
  }))

  router.get("/locations", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    res.json({ data: db.all(
      `SELECT l.id, l.parent_id AS parentId, l.name, l.kind, l.sort_order AS sortOrder,
              COALESCE(sum(sp.quantity_on_hand), 0) AS quantity
       FROM locations l LEFT JOIN stock_positions sp ON sp.location_id = l.id AND sp.user_id = l.user_id
       WHERE l.user_id = ? AND l.archived_at IS NULL
       GROUP BY l.id ORDER BY l.sort_order, l.name COLLATE NOCASE, l.id`,
      [user.id],
    ) })
  }))

  router.post("/locations", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(locationSchema, req.body)
    const now = new Date().toISOString()
    const id = withTransaction(db, () => {
      if (input.parentId != null && !db.get("SELECT id FROM locations WHERE id = ? AND user_id = ? AND archived_at IS NULL", [input.parentId, user.id])) {
        throw new ApiError(404, "Emplacement parent introuvable.", "not_found")
      }
      return db.run(
        "INSERT INTO locations (user_id, parent_id, name, kind, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [user.id, input.parentId ?? null, input.name, input.kind, input.sortOrder ?? 0, now, now],
      ).lastInsertRowid
    })
    res.status(201).json({ location: db.get("SELECT id, parent_id AS parentId, name, kind, sort_order AS sortOrder FROM locations WHERE id = ? AND user_id = ?", [id, user.id]) })
  }))

  router.put("/locations/:id", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    const input = parse(locationPatchSchema, req.body)
    const fields = Object.entries(input).filter(([, value]) => value !== undefined)
    if (fields.length === 0) throw new ApiError(400, "Aucun champ à modifier.", "empty_patch")
    withTransaction(db, () => {
      const location = db.get("SELECT id, parent_id FROM locations WHERE id = ? AND user_id = ? AND archived_at IS NULL", [id, user.id]) as { id: number; parent_id: number | null } | undefined
      if (!location) throw new ApiError(404, "Emplacement introuvable.", "not_found")
      const parentId = input.parentId === undefined ? location.parent_id : input.parentId
      if (parentId != null) {
        if (parentId === id) throw new ApiError(400, "Un emplacement ne peut pas être son propre parent.", "location_cycle")
        const parent = db.get("SELECT id FROM locations WHERE id = ? AND user_id = ? AND archived_at IS NULL", [parentId, user.id])
        if (!parent) throw new ApiError(404, "Emplacement parent introuvable.", "not_found")
        const cycle = db.get(
          `WITH RECURSIVE descendants(id) AS (
             SELECT id FROM locations WHERE parent_id = ? AND user_id = ?
             UNION ALL SELECT l.id FROM locations l JOIN descendants d ON l.parent_id = d.id WHERE l.user_id = ?
           ) SELECT id FROM descendants WHERE id = ? LIMIT 1`,
          [id, user.id, user.id, parentId],
        )
        if (cycle) throw new ApiError(400, "Ce déplacement créerait une boucle.", "location_cycle")
      }
      const map: Record<string, string> = { name: "name", kind: "kind", parentId: "parent_id", sortOrder: "sort_order" }
      const values = fields.map(([key, value]) => value === undefined ? null : value)
      const setters = fields.map(([key]) => `${map[key]} = ?`)
      db.run(`UPDATE locations SET ${setters.join(", ")}, updated_at = ? WHERE id = ? AND user_id = ?`, [...values, new Date().toISOString(), id, user.id])
    })
    res.json({ location: db.get("SELECT id, parent_id AS parentId, name, kind, sort_order AS sortOrder FROM locations WHERE id = ? AND user_id = ?", [id, user.id]) })
  }))

  router.delete("/locations/:id", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    withTransaction(db, () => {
      if (!db.get("SELECT id FROM locations WHERE id = ? AND user_id = ? AND archived_at IS NULL", [id, user.id])) {
        throw new ApiError(404, "Emplacement introuvable.", "not_found")
      }
      const stock = db.get("SELECT COALESCE(sum(quantity_on_hand), 0) AS quantity FROM stock_positions WHERE location_id = ? AND user_id = ?", [id, user.id]) as { quantity: number }
      const children = db.get("SELECT 1 AS found FROM locations WHERE parent_id = ? AND user_id = ? AND archived_at IS NULL LIMIT 1", [id, user.id])
      if (stock.quantity > 0 || children) throw new ApiError(409, "Déplacez d’abord le stock et les sous-emplacements.", "location_not_empty")
      const now = new Date().toISOString()
      db.run("UPDATE locations SET archived_at = ?, updated_at = ? WHERE id = ? AND user_id = ?", [now, now, id, user.id])
    })
    res.status(204).end()
  }))

  router.get("/alerts", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const settings = db.get("SELECT warning_years, timezone, reminders_enabled FROM user_settings WHERE user_id = ?", [user.id]) as { warning_years: number; timezone: string; reminders_enabled: number } | undefined
    const warningYears = settings?.warning_years ?? 2
    const currentYear = currentYearForUser(db, user.id)
    const rows = db.all(
      `SELECT w.id, w.name, w.vintage_year AS vintageYear, w.drink_from_year AS drinkFromYear,
              w.drink_to_year AS drinkToYear, w.color,
              sum(sp.quantity_on_hand) AS quantityAvailable
       FROM wines w JOIN stock_positions sp ON sp.wine_id = w.id AND sp.user_id = w.user_id
       WHERE w.user_id = ? AND w.archived_at IS NULL AND sp.quantity_on_hand > 0
       GROUP BY w.id HAVING quantityAvailable > 0 ORDER BY w.drink_to_year, w.name COLLATE NOCASE`,
      [user.id],
    ) as Record<string, unknown>[]
    res.json({
      year: currentYear,
      timezone: settings?.timezone ?? "Europe/Paris",
      warningYears,
      remindersEnabled: settings?.reminders_enabled !== 0,
      data: rows.map((row) => ({ ...row, drinkStatus: classifyDrinkStatus(currentYear, Number(row.drinkFromYear), Number(row.drinkToYear), warningYears) })),
    })
  }))

  router.get("/statistics", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const range = parse(z.object({ from: dateOnly.optional(), to: dateOnly.optional() }).strict(), req.query)
    if (range.from && range.to && range.from > range.to) throw new ApiError(400, "La date de début doit précéder la date de fin.", "invalid_date_range")
    const stock = db.get(
      `SELECT count(DISTINCT w.id) AS referencesCount,
              COALESCE(sum(sp.quantity_on_hand), 0) AS bottlesCount,
              COALESCE(sum(sp.quantity_on_hand * COALESCE(pl.unit_price_cents, 0)), 0) AS purchaseValueCents
       FROM wines w LEFT JOIN purchase_lines pl ON pl.wine_id = w.id AND pl.user_id = w.user_id
       LEFT JOIN stock_positions sp ON sp.purchase_line_id = pl.id AND sp.user_id = pl.user_id
       WHERE w.user_id = ? AND w.archived_at IS NULL`,
      [user.id],
    )
    const spendConditions = ["p.user_id = ?"]
    const spendParams: unknown[] = [user.id]
    if (range.from) { spendConditions.push("p.purchased_on >= ?"); spendParams.push(range.from) }
    if (range.to) { spendConditions.push("p.purchased_on <= ?"); spendParams.push(range.to) }
    const spend = db.get(
      `SELECT COALESCE(sum(pl.quantity_received * COALESCE(pl.unit_price_cents, 0)), 0) AS spendCents
       FROM purchases p JOIN purchase_lines pl ON pl.purchase_id = p.id AND pl.user_id = p.user_id
       WHERE ${spendConditions.join(" AND ")}`,
      spendParams,
    )
    const spendByYear = db.all(
      `SELECT substr(p.purchased_on, 1, 4) AS year,
              sum(pl.quantity_received * COALESCE(pl.unit_price_cents, 0)) AS spendCents,
              sum(pl.quantity_received) AS bottlesPurchased
       FROM purchases p JOIN purchase_lines pl ON pl.purchase_id = p.id AND pl.user_id = p.user_id
       WHERE ${spendConditions.join(" AND ")}
       GROUP BY substr(p.purchased_on, 1, 4) ORDER BY year DESC`,
      spendParams,
    )
    const tastingConditions = ["user_id = ?"]
    const tastingParams: unknown[] = [user.id]
    if (range.from) { tastingConditions.push("substr(tasted_at, 1, 10) >= ?"); tastingParams.push(range.from) }
    if (range.to) { tastingConditions.push("substr(tasted_at, 1, 10) <= ?"); tastingParams.push(range.to) }
    const tastingSummary = db.get(
      `SELECT COALESCE(sum(quantity_consumed), 0) AS bottlesConsumed,
              avg(rating_tenths) AS averageRatingTenths,
              count(*) AS tastingCount
       FROM tastings WHERE ${tastingConditions.join(" AND ")}`,
      tastingParams,
    )
    const byColor = db.all(
      `SELECT w.color, COALESCE(sum(sp.quantity_on_hand), 0) AS bottles
       FROM wines w LEFT JOIN stock_positions sp ON sp.wine_id = w.id AND sp.user_id = w.user_id
       WHERE w.user_id = ? AND w.archived_at IS NULL GROUP BY w.color`,
      [user.id],
    )
    const byRegion = db.all(
      `SELECT COALESCE(w.region, 'Non renseignée') AS region, sum(sp.quantity_on_hand) AS bottles
       FROM wines w JOIN stock_positions sp ON sp.wine_id = w.id AND sp.user_id = w.user_id
       WHERE w.user_id = ? AND w.archived_at IS NULL AND sp.quantity_on_hand > 0
       GROUP BY w.region ORDER BY bottles DESC, region COLLATE NOCASE LIMIT 20`,
      [user.id],
    )
    const byVintage = db.all(
      `SELECT COALESCE(CAST(w.vintage_year AS TEXT), 'Sans millésime') AS vintage,
              sum(sp.quantity_on_hand) AS bottles
       FROM wines w JOIN stock_positions sp ON sp.wine_id = w.id AND sp.user_id = w.user_id
       WHERE w.user_id = ? AND w.archived_at IS NULL AND sp.quantity_on_hand > 0
       GROUP BY w.vintage_year ORDER BY w.vintage_year DESC`,
      [user.id],
    )
    const topDomains = db.all(
      `SELECT COALESCE(w.domaine, w.producer, 'Non renseigné') AS domaine,
              sum(sp.quantity_on_hand) AS bottles
       FROM wines w JOIN stock_positions sp ON sp.wine_id = w.id AND sp.user_id = w.user_id
       WHERE w.user_id = ? AND w.archived_at IS NULL AND sp.quantity_on_hand > 0
       GROUP BY COALESCE(w.domaine, w.producer, 'Non renseigné')
       ORDER BY bottles DESC, domaine COLLATE NOCASE LIMIT 10`,
      [user.id],
    )
    res.json({ stock, spend, spendByYear, tastingSummary, byColor, byRegion, byVintage, topDomains })
  }))

  router.post("/recommendations", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(recommendationSchema, req.body)
    const currentYear = currentYearForUser(db, user.id)
    const settings = db.get("SELECT warning_years FROM user_settings WHERE user_id = ?", [user.id]) as { warning_years: number } | undefined
    const warningYears = settings?.warning_years ?? 2
    const candidates = db.all(
      `WITH stock AS (
         SELECT wine_id, user_id, sum(quantity_on_hand) AS quantity
         FROM stock_positions WHERE user_id = ? AND quantity_on_hand > 0 GROUP BY wine_id, user_id
       ), grape_list AS (
         SELECT wine_id, user_id, group_concat(grape_name, ' ') AS grapes
         FROM wine_grapes WHERE user_id = ? GROUP BY wine_id, user_id
       ), ratings AS (
         SELECT wine_id, user_id, avg(rating_tenths) AS rating_tenths
         FROM tastings WHERE user_id = ? AND rating_tenths IS NOT NULL GROUP BY wine_id, user_id
       )
       SELECT w.id, w.name, w.domaine, w.appellation, w.region, w.color, w.wine_type AS wineType,
              w.vintage_year AS vintageYear, w.drink_from_year AS drinkFromYear,
              w.drink_to_year AS drinkToYear, w.personal_notes AS personalNotes,
              stock.quantity AS quantityAvailable, grape_list.grapes, ratings.rating_tenths AS ratingTenths
       FROM wines w JOIN stock ON stock.wine_id = w.id AND stock.user_id = w.user_id
       LEFT JOIN grape_list ON grape_list.wine_id = w.id AND grape_list.user_id = w.user_id
       LEFT JOIN ratings ON ratings.wine_id = w.id AND ratings.user_id = w.user_id
       WHERE w.user_id = ? AND w.archived_at IS NULL`,
      [user.id, user.id, user.id, user.id],
    ) as RecommendationCandidate[]
    const wines = candidates.map((candidate) => ({
      ...candidate,
      drinkStatus: classifyDrinkStatus(currentYear, candidate.drinkFromYear, candidate.drinkToYear, warningYears),
    }))
    const ownedWines = db.all(
      `SELECT w.id, w.name, w.appellation, w.region, w.domaine,
              (SELECT group_concat(g.grape_name, ' ')
               FROM wine_grapes g WHERE g.wine_id = w.id AND g.user_id = w.user_id) AS grapes
       FROM wines w WHERE w.user_id = ? AND w.archived_at IS NULL`,
      [user.id],
    ) as Array<{ id: number; name: string; appellation: string | null; region: string | null; domaine: string | null; grapes: string | null }>
    const { profile } = findDishProfile(input.occasion)
    res.json({
      occasion: input.occasion,
      ideal: buildIdeal(input.occasion),
      discoveries: buildDiscoveries(profile, ownedWines),
      ranked: rankPairingWines(wines, profile),
    })
  }))

  // --- Jeux, calendrier et bilan -------------------------------------------
  router.get("/games/quiz", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    res.json({ questions: buildQuiz(db, user.id) })
  }))

  router.get("/games/bingo", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    res.json(buildBingo(db, user.id))
  }))

  router.get("/calendar", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const settings = readUserSettings(db, user.id)
    res.json(buildCalendar(db, user.id, currentYearForUser(db, user.id), settings.warningYears))
  }))

  router.get("/cellar-health", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    res.json(buildHealth(db, user.id, currentYearForUser(db, user.id)))
  }))

  // --- Partage de cave (lecture seule) ------------------------------------
  const shareJoinLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Trop de tentatives. Réessaie plus tard.", code: "rate_limited" }),
  })

  router.get("/friends", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const display = (row: Record<string, unknown>) => ({
      id: Number(row.id),
      friendId: Number(row.friendId),
      displayName: typeof row.displayName === "string" && row.displayName.trim() ? row.displayName : "Un ami",
      createdAt: String(row.createdAt),
    })
    const incoming = db.all(
      `SELECT s.id, s.owner_id AS friendId, s.created_at AS createdAt, u.display_name AS displayName
       FROM cellar_shares s JOIN aura_users u ON u.id = s.owner_id
       WHERE s.guest_id = ? ORDER BY s.created_at DESC`,
      [user.id],
    ) as Record<string, unknown>[]
    const outgoing = db.all(
      `SELECT s.id, s.guest_id AS friendId, s.created_at AS createdAt, u.display_name AS displayName
       FROM cellar_shares s JOIN aura_users u ON u.id = s.guest_id
       WHERE s.owner_id = ? ORDER BY s.created_at DESC`,
      [user.id],
    ) as Record<string, unknown>[]
    const invites = db.all(
      `SELECT id, code, label, created_at AS createdAt, revoked_at AS revokedAt
       FROM cellar_share_invites WHERE owner_id = ? ORDER BY created_at DESC`,
      [user.id],
    ) as Record<string, unknown>[]
    res.json({
      incoming: incoming.map(display),
      outgoing: outgoing.map(display),
      invites: invites.map((invite) => ({
        id: Number(invite.id),
        code: String(invite.code),
        label: invite.label == null ? null : String(invite.label),
        createdAt: String(invite.createdAt),
        revokedAt: invite.revokedAt == null ? null : String(invite.revokedAt),
      })),
    })
  }))

  router.post("/friends/invites", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(shareInviteSchema, req.body ?? {})
    const active = db.get(
      "SELECT count(*) AS count FROM cellar_share_invites WHERE owner_id = ? AND revoked_at IS NULL",
      [user.id],
    ) as { count: number }
    if (Number(active.count) >= 5) throw new ApiError(409, "Tu as déjà cinq codes actifs.", "invite_limit")
    const code = randomBytes(8).toString("hex").toUpperCase()
    const createdAt = new Date().toISOString()
    const id = db.run(
      "INSERT INTO cellar_share_invites (owner_id, code, label, created_at) VALUES (?, ?, ?, ?)",
      [user.id, code, input.label ?? null, createdAt],
    ).lastInsertRowid
    res.status(201).json({ id: Number(id), code, label: input.label ?? null, createdAt })
  }))

  router.delete("/friends/invites/:code", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const code = String(req.params.code).toUpperCase()
    const changes = db.run(
      "UPDATE cellar_share_invites SET revoked_at = ? WHERE code = ? AND owner_id = ? AND revoked_at IS NULL",
      [new Date().toISOString(), code, user.id],
    ).changes
    if (changes !== 1) throw new ApiError(404, "Code introuvable ou déjà révoqué.", "not_found")
    res.status(204).end()
  }))

  router.post("/friends/join", shareJoinLimit, asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const input = parse(shareJoinSchema, req.body)
    const invite = db.get(
      "SELECT id, owner_id AS ownerId, revoked_at AS revokedAt FROM cellar_share_invites WHERE code = ?",
      [input.code],
    ) as { id: number; ownerId: number; revokedAt: string | null } | undefined
    if (!invite || invite.revokedAt != null) throw new ApiError(404, "Ce code n’est plus valide.", "invalid_share_code")
    const ownerId = Number(invite.ownerId)
    if (ownerId === user.id) throw new ApiError(400, "Tu ne peux pas joindre ta propre cave.", "self_share")
    if (db.get("SELECT id FROM cellar_shares WHERE owner_id = ? AND guest_id = ?", [ownerId, user.id])) {
      throw new ApiError(409, "Cette cave est déjà partagée avec toi.", "already_shared")
    }
    const now = new Date().toISOString()
    const id = withTransaction(db, () => db.run(
      "INSERT INTO cellar_shares (owner_id, guest_id, created_at) VALUES (?, ?, ?)",
      [ownerId, user.id, now],
    ).lastInsertRowid)
    const owner = db.get("SELECT display_name AS displayName FROM aura_users WHERE id = ?", [ownerId]) as { displayName: string | null } | undefined
    res.status(201).json({ id: Number(id), ownerId, displayName: owner?.displayName ?? "Un ami", createdAt: now })
  }))

  router.get("/friends/:id/summary", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const share = requireShare(db, user.id, parseId(req.params.id))
    const owner = db.get("SELECT display_name AS displayName FROM aura_users WHERE id = ?", [share.ownerId]) as { displayName: string | null } | undefined
    const settings = readUserSettings(db, user.id)
    res.json(buildFriendSummary(
      db,
      share.ownerId,
      owner?.displayName ?? "Un ami",
      share.createdAt,
      currentYearForUser(db, user.id),
      settings.warningYears,
    ))
  }))

  router.get("/friends/:id/bottles/:bottleId", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const share = requireShare(db, user.id, parseId(req.params.id))
    res.json(await getBottle(db, share.ownerId, parseId(req.params.bottleId)))
  }))

  router.delete("/friends/:id", asyncRoute(async (req, res) => {
    const user = await requireUser(req, auth)
    const id = parseId(req.params.id)
    const share = db.get("SELECT owner_id AS ownerId, guest_id AS guestId FROM cellar_shares WHERE id = ?", [id]) as { ownerId: number; guestId: number } | undefined
    if (!share || (Number(share.ownerId) !== user.id && Number(share.guestId) !== user.id)) {
      throw new ApiError(404, "Partage introuvable.", "not_found")
    }
    db.run("DELETE FROM cellar_shares WHERE id = ?", [id])
    res.status(204).end()
  }))

  return router
}

function wineCatalogError(caught: unknown): ApiError {
  if (caught instanceof GrapeMindsError && caught.code === "unconfigured") {
    return new ApiError(503, "Le catalogue de vins n’est pas configuré sur ce serveur. Tu peux saisir la fiche manuellement.", "wine_catalog_unconfigured")
  }
  return new ApiError(502, "Le catalogue de vins est momentanément indisponible. Tu peux saisir la fiche manuellement.", "wine_catalog_unavailable")
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) {
    throw new ApiError(400, "Données invalides.", "validation_error")
  }
  return result.data
}

function parseId(value: string | string[]) {
  if (Array.isArray(value)) throw new ApiError(404, "Ressource introuvable.", "not_found")
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0) throw new ApiError(404, "Ressource introuvable.", "not_found")
  return id
}

function parseLimit(value: unknown) {
  if (value == null) return 50
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) throw new ApiError(400, "Limit doit être compris entre 1 et 100.", "invalid_limit")
  return parsed
}

function isProductionEnv() {
  return typeof process !== "undefined" && process.env.NODE_ENV === "production"
}

function requireIdempotencyKey(value: string | undefined) {
  if (!value || value.length < 16 || value.length > 128) {
    throw new ApiError(400, "Idempotency-Key requis (16 à 128 caractères).", "idempotency_key_required")
  }
  return value
}

function readIdempotencyResponse(db: Database, userId: number, key: string, requestHash: string) {
  const previous = db.get(
    "SELECT request_sha256, response_json FROM idempotency_keys WHERE user_id = ? AND idempotency_key = ?",
    [userId, key],
  ) as { request_sha256: string; response_json: string } | undefined
  if (!previous) return null
  if (previous.request_sha256 !== requestHash) {
    throw new ApiError(409, "Cette clé a déjà servi pour une autre requête.", "idempotency_conflict")
  }
  return JSON.parse(previous.response_json) as unknown
}

function storeIdempotencyResponse(db: Database, userId: number, key: string, requestHash: string, response: unknown, now: string) {
  db.run(
    `INSERT INTO idempotency_keys (user_id, idempotency_key, request_sha256, response_json, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [userId, key, requestHash, JSON.stringify(response), now],
  )
}

async function requireUser(req: Request, auth: AuthGateway) {
  const authorization = req.get("authorization")
  const token = authorization?.startsWith("Bearer ")
    ? authorization.slice(7).trim()
    : readCookie(req.headers.cookie, auth.config.cookieName)
  return auth.requireSession({ token: token ?? undefined })
}

/** Autorisation de lecture d'une cave partagée : seul l'invité peut la consulter. */
function requireShare(db: Database, viewerId: number, shareId: number) {
  const share = db.get(
    `SELECT id, owner_id AS ownerId, guest_id AS guestId, created_at AS createdAt
     FROM cellar_shares WHERE id = ? AND guest_id = ?`,
    [shareId, viewerId],
  ) as { id: number; ownerId: number; guestId: number; createdAt: string } | undefined
  if (!share) throw new ApiError(404, "Cave partagée introuvable.", "not_found")
  return share
}

function asyncRoute(handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res, next).catch(next)
  }
}

function withTransaction<T>(db: Database, operation: () => T): T {
  db.exec("BEGIN IMMEDIATE")
  try {
    const result = operation()
    db.exec("COMMIT")
    return result
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }
}

const MAX_LABEL_BYTES = 12_000_000

function readUserSettings(db: Database, userId: number) {
  const row = db.get(
    "SELECT cellar_temp_c, warning_years, timezone, reminders_enabled FROM user_settings WHERE user_id = ?",
    [userId],
  ) as { cellar_temp_c?: number; warning_years?: number; timezone?: string; reminders_enabled?: number } | undefined
  return {
    cellarTempC: Number(row?.cellar_temp_c ?? 12),
    warningYears: Number(row?.warning_years ?? 2),
    timezone: row?.timezone ?? "Europe/Paris",
    remindersEnabled: row?.reminders_enabled !== 0,
  }
}

function identifyFieldsToBody(fields: Record<string, string>): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  const textKeys = ["barcode", "query", "purchaseDate", "winery", "name", "appellation", "region", "country", "color", "grapes"] as const
  for (const key of textKeys) {
    const value = fields[key]
    if (value !== undefined) {
      if (key === "grapes") body.grapes = value.split(",").map((grape) => grape.trim()).filter(Boolean)
      else if (value.trim() !== "") body[key] = value.trim()
    }
  }
  if (fields.vintage !== undefined) {
    const text = fields.vintage.trim()
    body.vintage = text === "" ? null : Number(text)
  }
  if (fields.alcoholByVolume !== undefined) {
    const text = fields.alcoholByVolume.trim()
    body.alcoholByVolume = text === "" ? null : Number(text)
  }
  if (fields.extractOnly !== undefined) {
    body.extractOnly = fields.extractOnly === "true" || fields.extractOnly === "1"
  }
  return body
}

function readIdentifyMultipart(req: Request): Promise<{ image: Buffer | null; fields: Record<string, string> }> {
  if (!req.is("multipart/form-data")) {
    throw new ApiError(415, "Envoie une image au format multipart/form-data.", "invalid_upload")
  }
  const contentLength = Number(req.get("content-length") ?? 0)
  if (contentLength > MAX_LABEL_BYTES + 512_000) {
    throw new ApiError(413, "L’image dépasse la taille maximale.", "image_too_large")
  }
  return new Promise((resolveUpload, rejectUpload) => {
    let parser: ReturnType<typeof Busboy>
    try {
      parser = Busboy({
        headers: req.headers,
        limits: { fileSize: MAX_LABEL_BYTES, files: 1, fields: 12, parts: 16 },
      })
    } catch {
      rejectUpload(new ApiError(400, "Formulaire d’envoi invalide.", "invalid_upload"))
      return
    }
    let fileSeen = false
    let failure: ApiError | null = null
    const chunks: Buffer[] = []
    const fields: Record<string, string> = {}
    const rejectOnce = (error: ApiError) => { failure ??= error }

    parser.on("field", (name, value) => {
      if (Object.keys(fields).length >= 12 || value.length > 20_000_000) {
        rejectOnce(new ApiError(400, "Champ de formulaire invalide.", "invalid_upload"))
        return
      }
      fields[name] = value
    })
    parser.on("file", (fieldName, stream) => {
      if (fileSeen || (fieldName !== "photo" && fieldName !== "image")) {
        rejectOnce(new ApiError(400, "Un seul fichier nommé photo ou image est accepté.", "invalid_upload"))
        stream.resume()
        return
      }
      fileSeen = true
      stream.on("limit", () => rejectOnce(new ApiError(413, "L’image dépasse la taille maximale.", "image_too_large")))
      stream.on("data", (chunk: Buffer) => {
        if (!failure) chunks.push(Buffer.from(chunk))
      })
      stream.on("end", () => {
        if (stream.truncated) rejectOnce(new ApiError(413, "L’image dépasse la taille maximale.", "image_too_large"))
      })
    })
    parser.on("filesLimit", () => rejectOnce(new ApiError(400, "Un seul fichier image est accepté.", "invalid_upload")))
    parser.on("fieldsLimit", () => rejectOnce(new ApiError(400, "Trop de champs de formulaire.", "invalid_upload")))
    parser.on("partsLimit", () => rejectOnce(new ApiError(400, "Formulaire d’envoi invalide.", "invalid_upload")))
    parser.on("error", () => rejectOnce(new ApiError(400, "Formulaire d’envoi invalide.", "invalid_upload")))
    parser.on("close", () => {
      if (failure) return rejectUpload(failure)
      resolveUpload({ image: fileSeen ? Buffer.concat(chunks) : null, fields })
    })
    req.once("aborted", () => rejectOnce(new ApiError(400, "Envoi interrompu.", "upload_aborted")))
    req.pipe(parser)
  })
}

function decodeBase64Image(value: string): Buffer {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(value.trim())
  const raw = match ? match[2]! : value.trim()
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(raw)) {
    throw new ApiError(400, "L’image base64 est invalide.", "invalid_image")
  }
  const buffer = Buffer.from(raw, "base64")
  if (buffer.length === 0 || buffer.length > MAX_LABEL_BYTES) {
    throw new ApiError(413, "L’image dépasse la taille maximale ou est vide.", "image_too_large")
  }
  return buffer
}

async function prepareWineLabelImage(original: Buffer): Promise<{ buffer: Buffer; mimeType: string }> {
  let metadata: Metadata
  try {
    metadata = await sharp(original, { failOn: "error", limitInputPixels: 40_000_000 }).metadata()
  } catch {
    throw new ApiError(400, "Le fichier envoyé n’est pas une image valide.", "invalid_image")
  }
  if (
    !metadata.format
    || !["jpeg", "png", "webp"].includes(metadata.format)
    || !metadata.width
    || !metadata.height
    || metadata.width > 12000
    || metadata.height > 12000
  ) {
    throw new ApiError(400, "Format ou dimensions d’image non pris en charge.", "invalid_image")
  }
  try {
    const buffer = await sharp(original, { failOn: "error", limitInputPixels: 40_000_000 })
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize({ width: 1800, height: 1800, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 86 })
      .toBuffer()
    return { buffer, mimeType: "image/jpeg" }
  } catch {
    throw new ApiError(400, "Impossible de traiter cette image.", "invalid_image")
  }
}

function cleanDatasetField(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
  return clean || null
}

function parseDatasetColorInput(value: unknown): WineColor | null {
  if (typeof value !== "string" || !value.trim()) return null
  const folded = foldWineText(value)
  const aliases: Record<string, WineColor> = {
    red: "RED",
    rouge: "RED",
    white: "WHITE",
    blanc: "WHITE",
    rose: "ROSE",
    sparkling: "SPARKLING",
    effervescent: "SPARKLING",
    champagne: "SPARKLING",
    sweet: "SWEET",
    doux: "SWEET",
    moelleux: "SWEET",
  }
  const color = aliases[folded]
  if (!color) throw new ApiError(400, "Couleur de vin invalide.", "validation_error")
  return color
}

function datasetColorFromWineColor(value: unknown): WineColor | null {
  if (typeof value !== "string") return null
  return (WINE_COLORS as readonly string[]).includes(value) ? value as WineColor : null
}

function sharedWineColorToLegacy(color: string | null): {
  color: "red" | "white" | "rose" | "orange" | "other"
  wineType: "still" | "sparkling" | "champagne" | "fortified" | "sweet" | "other"
} {
  switch (color) {
    case "RED": return { color: "red", wineType: "still" }
    case "WHITE": return { color: "white", wineType: "still" }
    case "ROSE": return { color: "rose", wineType: "still" }
    case "SPARKLING": return { color: "white", wineType: "sparkling" }
    case "SWEET": return { color: "white", wineType: "sweet" }
    default: return { color: "other", wineType: "still" }
  }
}

function parseDatasetUploadFields(fields: Record<string, string>): {
  kind: typeof datasetKinds[number]
  ean: string | null
  winery: string | null
  name: string | null
  appellation: string | null
  vintage: number | null
  color: WineColor | null
  boxes: DatasetBox[]
  quality: DatasetQuality | null
  autoLabel: boolean
} {
  const kindResult = z.enum(datasetKinds).safeParse(fields.kind?.trim())
  if (!kindResult.success) throw new ApiError(400, "Type d’échantillon invalide.", "validation_error")
  let eanValue: string | null = null
  if (fields.ean?.trim()) {
    const eanResult = z.string().trim().regex(/^(?:\d{8}|\d{13,14})$/).refine(isValidEan, "EAN invalide.").safeParse(fields.ean.trim())
    if (!eanResult.success) throw new ApiError(400, "EAN invalide.", "validation_error")
    eanValue = eanResult.data
  }
  let vintage: number | null = null
  if (fields.vintage?.trim()) {
    const parsed = Number(fields.vintage.trim())
    if (!Number.isInteger(parsed) || parsed < 1800 || parsed > 2200) {
      throw new ApiError(400, "Millésime invalide.", "validation_error")
    }
    vintage = parsed
  }
  let boxes: DatasetBox[] = []
  if (fields.boxes?.trim()) {
    if (fields.boxes.length > 20_000) throw new ApiError(400, "Boîtes trop volumineuses.", "validation_error")
    let parsed: unknown
    try {
      parsed = JSON.parse(fields.boxes)
    } catch {
      throw new ApiError(400, "Boîtes invalides.", "validation_error")
    }
    boxes = parse(z.array(datasetBoxSchema).max(200), parsed) as DatasetBox[]
  }
  let quality: DatasetQuality | null = null
  if (fields.quality?.trim()) {
    if (fields.quality.length > 4000) throw new ApiError(400, "Métadonnées de qualité trop volumineuses.", "validation_error")
    let parsed: unknown
    try {
      parsed = JSON.parse(fields.quality)
    } catch {
      throw new ApiError(400, "Métadonnées de qualité invalides.", "validation_error")
    }
    quality = parse(datasetQualitySchema, parsed) as DatasetQuality
  }
  return {
    kind: kindResult.data,
    ean: eanValue,
    winery: cleanDatasetField(fields.winery, 180),
    name: cleanDatasetField(fields.name, 180),
    appellation: cleanDatasetField(fields.appellation, 180),
    vintage,
    color: parseDatasetColorInput(fields.color),
    boxes,
    quality,
    autoLabel: fields.autoLabel === "true" || fields.autoLabel === "1",
  }
}

function readDatasetMultipart(req: Request): Promise<{ image: Buffer | null; fields: Record<string, string> }> {
  if (!req.is("multipart/form-data")) {
    throw new ApiError(415, "Envoie une image au format multipart/form-data.", "invalid_upload")
  }
  const contentLength = Number(req.get("content-length") ?? 0)
  if (contentLength > MAX_LABEL_BYTES + 512_000) {
    throw new ApiError(413, "L’image dépasse la taille maximale.", "image_too_large")
  }
  return new Promise((resolveUpload, rejectUpload) => {
    let parser: ReturnType<typeof Busboy>
    try {
      parser = Busboy({
        headers: req.headers,
        limits: { fileSize: MAX_LABEL_BYTES, files: 1, fields: 20, parts: 24 },
      })
    } catch {
      rejectUpload(new ApiError(400, "Formulaire d’envoi invalide.", "invalid_upload"))
      return
    }
    let fileSeen = false
    let failure: ApiError | null = null
    const chunks: Buffer[] = []
    const fields: Record<string, string> = {}
    const rejectOnce = (error: ApiError) => { failure ??= error }
    parser.on("field", (name, value) => {
      if (Object.keys(fields).length >= 20 || value.length > 100_000) {
        rejectOnce(new ApiError(400, "Champ de formulaire invalide.", "invalid_upload"))
        return
      }
      if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(name)) {
        rejectOnce(new ApiError(400, "Champ de formulaire invalide.", "invalid_upload"))
        return
      }
      fields[name] = value
    })
    parser.on("file", (fieldName, stream) => {
      if (fileSeen || (fieldName !== "photo" && fieldName !== "image")) {
        rejectOnce(new ApiError(400, "Un seul fichier nommé photo est accepté.", "invalid_upload"))
        stream.resume()
        return
      }
      fileSeen = true
      stream.on("limit", () => rejectOnce(new ApiError(413, "L’image dépasse la taille maximale.", "image_too_large")))
      stream.on("data", (chunk: Buffer) => {
        if (!failure) chunks.push(Buffer.from(chunk))
      })
      stream.on("end", () => {
        if (stream.truncated) rejectOnce(new ApiError(413, "L’image dépasse la taille maximale.", "image_too_large"))
      })
    })
    parser.on("filesLimit", () => rejectOnce(new ApiError(400, "Un seul fichier image est accepté.", "invalid_upload")))
    parser.on("fieldsLimit", () => rejectOnce(new ApiError(400, "Trop de champs de formulaire.", "invalid_upload")))
    parser.on("partsLimit", () => rejectOnce(new ApiError(400, "Formulaire d’envoi invalide.", "invalid_upload")))
    parser.on("error", () => rejectOnce(new ApiError(400, "Formulaire d’envoi invalide.", "invalid_upload")))
    parser.on("close", () => {
      if (failure) return rejectUpload(failure)
      resolveUpload({ image: fileSeen ? Buffer.concat(chunks) : null, fields })
    })
    req.once("aborted", () => rejectOnce(new ApiError(400, "Envoi interrompu.", "upload_aborted")))
    req.pipe(parser)
  })
}

async function writeMediaFile(mediaDirectory: string, data: Buffer): Promise<{ storageKey: string; finalPath: string; temporaryPath: string }> {
  await mkdir(mediaDirectory, { recursive: true })
  const storageKey = `${randomUUID()}.webp`
  const temporaryPath = join(mediaDirectory, `.${storageKey}.tmp`)
  const finalPath = join(mediaDirectory, storageKey)
  try {
    await writeFile(temporaryPath, data, { flag: "wx", mode: 0o600 })
    await rename(temporaryPath, finalPath)
  } catch (error) {
    await unlink(temporaryPath).catch(() => {})
    throw error
  }
  return { storageKey, finalPath, temporaryPath }
}

function legacyServingTemp(color: string, wineType: string): number {
  if (wineType === "champagne" || wineType === "sparkling") return 8
  if (color === "red") return 16
  if (color === "white") return 10
  if (color === "rose") return 9
  return 10
}

function readSingleImage(req: Request): Promise<Buffer> {
  if (!req.is("multipart/form-data")) {
    throw new ApiError(415, "Envoie une image au format multipart/form-data.", "invalid_upload")
  }
  const contentLength = Number(req.get("content-length") ?? 0)
  if (contentLength > MAX_LABEL_BYTES + 512_000) {
    throw new ApiError(413, "L’image dépasse la taille maximale.", "image_too_large")
  }

  return new Promise((resolveUpload, rejectUpload) => {
    let parser: ReturnType<typeof Busboy>
    try {
      parser = Busboy({
        headers: req.headers,
        limits: { fileSize: MAX_LABEL_BYTES, files: 1, fields: 8, parts: 10 },
      })
    } catch {
      rejectUpload(new ApiError(400, "Formulaire d’envoi invalide.", "invalid_upload"))
      return
    }

    let fileSeen = false
    let failure: ApiError | null = null
    const chunks: Buffer[] = []
    const rejectOnce = (error: ApiError) => { failure ??= error }

    parser.on("file", (fieldName, stream) => {
      if (fileSeen || fieldName !== "photo") {
        rejectOnce(new ApiError(400, "Un seul fichier nommé photo est accepté.", "invalid_upload"))
        stream.resume()
        return
      }
      fileSeen = true
      stream.on("limit", () => rejectOnce(new ApiError(413, "L’image dépasse la taille maximale.", "image_too_large")))
      stream.on("data", (chunk: Buffer) => {
        if (!failure) chunks.push(Buffer.from(chunk))
      })
      stream.on("end", () => {
        if (stream.truncated) rejectOnce(new ApiError(413, "L’image dépasse la taille maximale.", "image_too_large"))
      })
    })
    parser.on("field", () => rejectOnce(new ApiError(400, "Aucun champ de formulaire n’est accepté avec l’image.", "invalid_upload")))
    parser.on("filesLimit", () => rejectOnce(new ApiError(400, "Un seul fichier image est accepté.", "invalid_upload")))
    parser.on("fieldsLimit", () => rejectOnce(new ApiError(400, "Les champs de formulaire ne sont pas acceptés.", "invalid_upload")))
    parser.on("partsLimit", () => rejectOnce(new ApiError(400, "Formulaire d’envoi invalide.", "invalid_upload")))
    parser.on("error", () => rejectOnce(new ApiError(400, "Formulaire d’envoi invalide.", "invalid_upload")))
    parser.on("close", () => {
      if (failure) return rejectUpload(failure)
      if (!fileSeen) return rejectUpload(new ApiError(400, "Aucun fichier photo reçu.", "missing_file"))
      resolveUpload(Buffer.concat(chunks))
    })
    req.once("aborted", () => rejectOnce(new ApiError(400, "Envoi interrompu.", "upload_aborted")))
    req.pipe(parser)
  })
}

function createPurchaseInTransaction(
  db: Database,
  userId: number,
  input: { purchasedOn: string; supplier?: string | null; notes?: string | null; lines: Array<{ wineId: number; quantity: number; unitPriceCents?: number | null; locationId: number }> },
  now: string,
) {
  const purchaseId = db.run(
    "INSERT INTO purchases (user_id, purchased_on, supplier, notes, created_at) VALUES (?, ?, ?, ?, ?)",
    [userId, input.purchasedOn, input.supplier ?? null, input.notes ?? null, now],
  ).lastInsertRowid
  for (const line of input.lines) {
    if (!db.get("SELECT id FROM wines WHERE id = ? AND user_id = ? AND archived_at IS NULL", [line.wineId, userId])) {
      throw new ApiError(404, "Référence de vin introuvable.", "not_found")
    }
    if (!db.get("SELECT id FROM locations WHERE id = ? AND user_id = ? AND archived_at IS NULL", [line.locationId, userId])) {
      throw new ApiError(404, "Emplacement introuvable.", "not_found")
    }
    const lineId = db.run(
      `INSERT INTO purchase_lines (user_id, purchase_id, wine_id, quantity_received, unit_price_cents, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [userId, purchaseId, line.wineId, line.quantity, line.unitPriceCents ?? null, now],
    ).lastInsertRowid
    const positionId = db.run(
      `INSERT INTO stock_positions (user_id, purchase_line_id, wine_id, location_id, quantity_on_hand, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [userId, lineId, line.wineId, line.locationId, line.quantity, now, now],
    ).lastInsertRowid
    db.run(
      `INSERT INTO stock_movements (user_id, wine_id, stock_position_id, movement_type, quantity_delta, created_at)
       VALUES (?, ?, ?, 'receipt', ?, ?)`,
      [userId, line.wineId, positionId, line.quantity, now],
    )
  }
  return purchaseId
}

function getPurchase(db: Database, userId: number, purchaseId: number) {
  const header = db.get(
    "SELECT id, purchased_on AS purchasedOn, supplier, notes, created_at AS createdAt FROM purchases WHERE id = ? AND user_id = ?",
    [purchaseId, userId],
  )
  if (!header) throw new ApiError(404, "Achat introuvable.", "not_found")
  const lines = db.all(
    `SELECT pl.id, pl.wine_id AS wineId, w.name AS wineName, w.vintage_year AS vintageYear,
            pl.quantity_received AS quantityReceived, pl.unit_price_cents AS unitPriceCents,
            pl.currency_code AS currencyCode, sp.location_id AS locationId, sp.quantity_on_hand AS quantityAvailable
     FROM purchase_lines pl JOIN wines w ON w.id = pl.wine_id AND w.user_id = pl.user_id
     JOIN stock_positions sp ON sp.purchase_line_id = pl.id AND sp.user_id = pl.user_id
     WHERE pl.purchase_id = ? AND pl.user_id = ? ORDER BY pl.id, sp.id`,
    [purchaseId, userId],
  )
  return { ...header, lines }
}

function parseSpiritAromas(value: unknown): string[] {
  if (typeof value !== "string" || value.trim() === "") return []
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string").slice(0, 16) : []
  } catch {
    return []
  }
}

function getSpiritOpenBottles(db: Database, userId: number, spiritId: number) {
  return db.all(
    `SELECT id, fill_percent AS fillPercent, opened_at AS openedAt
     FROM spirit_open_bottles
     WHERE spirit_id = ? AND user_id = ? AND finished_at IS NULL
     ORDER BY id DESC`,
    [spiritId, userId],
  ) as Array<{ id: number; fillPercent: number; openedAt: string }>
}

function getSpiritStockState(db: Database, userId: number, spiritId: number) {
  const stock = db.get(
    "SELECT sealed_quantity FROM spirit_stock WHERE spirit_id = ? AND user_id = ?",
    [spiritId, userId],
  ) as { sealed_quantity: number } | undefined
  const sealedQuantity = Number(stock?.sealed_quantity ?? 0)
  const openBottles = getSpiritOpenBottles(db, userId, spiritId)
  return {
    spiritId,
    sealedQuantity,
    openBottles,
    totalQuantity: sealedQuantity + openBottles.length,
  }
}

function getSpirit(db: Database, userId: number, id: number) {
  const row = db.get(
    `SELECT s.id, s.name, s.category, s.spirit_type AS spiritType, s.producer, s.region,
            s.age_label AS ageLabel, s.abv_tenths AS abvTenths, s.volume_cl AS volumeCl,
            s.cask, s.bottled_year AS bottledYear, s.location_label AS locationLabel,
            s.price_cents AS priceCents, s.aromas_json AS aromasJson,
            s.personal_notes AS personalNotes, s.is_gift AS isGift,
            s.gift_from AS giftFrom, s.gift_occasion AS giftOccasion,
            s.created_at AS createdAt, s.updated_at AS updatedAt,
            COALESCE(st.sealed_quantity, 0) AS sealedQuantity
     FROM spirits s
     LEFT JOIN spirit_stock st ON st.spirit_id = s.id AND st.user_id = s.user_id
     WHERE s.id = ? AND s.user_id = ? AND s.archived_at IS NULL`,
    [id, userId],
  ) as Record<string, unknown> | undefined
  if (!row) throw new ApiError(404, "Spiritueux introuvable.", "not_found")
  const openBottles = getSpiritOpenBottles(db, userId, id)
  const tastings = db.all(
    `SELECT id, source, open_bottle_id AS openBottleId, tasted_at AS tastedAt,
            rating_tenths AS ratingTenths, moment, comment, created_at AS createdAt
     FROM spirit_tastings
     WHERE spirit_id = ? AND user_id = ?
     ORDER BY tasted_at DESC, id DESC LIMIT 200`,
    [id, userId],
  )
  const { aromasJson, ...fields } = row
  const sealedQuantity = Number(row.sealedQuantity)
  return {
    ...fields,
    isGift: Number(row.isGift) === 1,
    giftFrom: row.giftFrom ?? null,
    giftOccasion: row.giftOccasion ?? null,
    sealedQuantity,
    totalQuantity: sealedQuantity + openBottles.length,
    openBottles,
    tastings,
    aromas: parseSpiritAromas(aromasJson),
  }
}

async function getBottle(db: Database, userId: number, id: number) {
  const bottle = db.get(
    `SELECT w.id, w.name, w.domaine, w.producer, w.appellation, w.region, w.country, w.color,
            w.wine_type AS wineType, w.vintage_year AS vintageYear, w.barcode_ean AS barcodeEan,
            w.drink_from_year AS drinkFromYear, w.drink_to_year AS drinkToYear,
            w.personal_notes AS personalNotes, w.label_asset_id AS labelAssetId,
            COALESCE(w.catalog_id, wc.id) AS catalogId,
            COALESCE(w.peak_start_year, wc.peak_start_year) AS peakStartYear,
            COALESCE(w.peak_end_year, wc.peak_end_year) AS peakEndYear,
            COALESCE(w.serving_temp_c, wc.serving_temp_c) AS servingTempC,
            COALESCE(w.decanting_minutes, wc.decanting_minutes) AS decantingMinutes,
            COALESCE(w.food_pairings_json, wc.food_pairings_json) AS foodPairingsJson,
            COALESCE(w.sommelier_note, wc.sommelier_note) AS sommelierNote,
            COALESCE(w.alcohol_by_volume, wc.alcohol_by_volume) AS alcoholByVolume,
            w.created_at AS createdAt, w.updated_at AS updatedAt,
            COALESCE((SELECT sum(sp.quantity_on_hand) FROM stock_positions sp WHERE sp.wine_id = w.id AND sp.user_id = w.user_id), 0) AS quantityAvailable
     FROM wines w
     LEFT JOIN wine_catalog wc ON wc.id = w.catalog_id
     WHERE w.id = ? AND w.user_id = ? AND w.archived_at IS NULL`,
    [id, userId],
  ) as Record<string, unknown> | undefined
  if (!bottle) throw new ApiError(404, "Bouteille introuvable.", "not_found")
  const settings = readUserSettings(db, userId)
  const currentYear = currentYearForUser(db, userId)
  const servingTempC = bottle.servingTempC == null
    ? legacyServingTemp(String(bottle.color), String(bottle.wineType))
    : Number(bottle.servingTempC)
  const decantingMinutes = bottle.decantingMinutes == null ? 0 : Number(bottle.decantingMinutes)
  const drinkFromYear = Number(bottle.drinkFromYear)
  const drinkUntilYear = Number(bottle.drinkToYear)
  const peakStartYear = bottle.peakStartYear == null ? drinkFromYear : Number(bottle.peakStartYear)
  const peakEndYear = bottle.peakEndYear == null ? drinkUntilYear : Number(bottle.peakEndYear)
  const grapes = db.all("SELECT grape_name AS name FROM wine_grapes WHERE wine_id = ? AND user_id = ? ORDER BY grape_name COLLATE NOCASE", [id, userId])
  const positions = db.all(
    `SELECT sp.id, sp.location_id AS locationId, l.name AS locationName, sp.quantity_on_hand AS quantityAvailable,
            pl.purchase_id AS purchaseId, p.purchased_on AS purchasedOn, pl.unit_price_cents AS unitPriceCents
     FROM stock_positions sp JOIN locations l ON l.id = sp.location_id AND l.user_id = sp.user_id
     JOIN purchase_lines pl ON pl.id = sp.purchase_line_id AND pl.user_id = sp.user_id
     JOIN purchases p ON p.id = pl.purchase_id AND p.user_id = pl.user_id
     WHERE sp.wine_id = ? AND sp.user_id = ? ORDER BY p.purchased_on DESC, sp.id`,
    [id, userId],
  )
  const purchaseHistory = db.all(
    `SELECT pl.id, p.id AS purchaseId, p.purchased_on AS purchasedOn, p.supplier,
            pl.quantity_received AS quantityReceived, pl.unit_price_cents AS unitPriceCents,
            pl.currency_code AS currencyCode,
            COALESCE((SELECT sum(sp.quantity_on_hand) FROM stock_positions sp WHERE sp.purchase_line_id = pl.id AND sp.user_id = pl.user_id), 0) AS quantityAvailable
     FROM purchase_lines pl JOIN purchases p ON p.id = pl.purchase_id AND p.user_id = pl.user_id
     WHERE pl.wine_id = ? AND pl.user_id = ? ORDER BY p.purchased_on DESC, pl.id DESC`,
    [id, userId],
  )
  const tastingHistory = db.all(
    `SELECT id, tasted_at AS tastedAt, vintage_snapshot AS vintageYear,
            quantity_consumed AS quantityConsumed, rating_tenths AS ratingTenths, comment, pairing,
            notes_json AS notesJson
     FROM tastings WHERE wine_id = ? AND user_id = ? ORDER BY tasted_at DESC, id DESC LIMIT 50`,
    [id, userId],
  ).map((row: Record<string, unknown>) => withTastingNotes(row))
  const movements = db.all(
    `SELECT m.id, m.movement_type AS type, m.quantity_delta AS quantityDelta,
            m.reason, m.created_at AS createdAt, l.name AS locationName
     FROM stock_movements m JOIN stock_positions sp ON sp.id = m.stock_position_id AND sp.user_id = m.user_id
     JOIN locations l ON l.id = sp.location_id AND l.user_id = sp.user_id
     WHERE m.wine_id = ? AND m.user_id = ? ORDER BY m.created_at DESC, m.id DESC LIMIT 50`,
    [id, userId],
  )
  const { foodPairingsJson, ...bottleFields } = bottle
  const foodPairings = parseStringArray(foodPairingsJson)
  const cellarStatus = getCellarStatus(
    { drinkFromYear, peakStartYear, peakEndYear, drinkUntilYear },
    currentYear,
  )
  const preparationAdvice = getPreparationAdvice(servingTempC, settings.cellarTempC, decantingMinutes)
  return {
    ...bottleFields,
    peakStartYear,
    peakEndYear,
    servingTempC,
    decantingMinutes,
    foodPairings,
    sommelierNote: bottle.sommelierNote == null ? null : String(bottle.sommelierNote),
    alcoholByVolume: bottle.alcoholByVolume == null ? null : Number(bottle.alcoholByVolume),
    catalogId: bottle.catalogId == null ? null : Number(bottle.catalogId),
    cellarTempC: settings.cellarTempC,
    preparationAdvice,
    cellarStatus,
    grapes,
    positions,
    purchaseHistory,
    tastingHistory,
    movements,
    drinkStatus: classifyDrinkStatus(currentYear, drinkFromYear, drinkUntilYear, settings.warningYears),
  }
}

function bottlesByStatus(db: Database, userId: number, status: string, currentYear: number, warningYears: number, limit: number) {
  const filter = drinkStatusCondition(status, currentYear, warningYears)
  const rows = db.all(
    `SELECT w.id, w.name, w.domaine, w.appellation, w.vintage_year AS vintageYear,
            w.color, w.drink_from_year AS drinkFromYear, w.drink_to_year AS drinkToYear,
            sum(sp.quantity_on_hand) AS quantityAvailable
     FROM wines w JOIN stock_positions sp ON sp.wine_id = w.id AND sp.user_id = w.user_id
     WHERE w.user_id = ? AND w.archived_at IS NULL AND sp.quantity_on_hand > 0 AND ${filter.sql}
     GROUP BY w.id HAVING quantityAvailable > 0
     ORDER BY w.drink_to_year, w.name COLLATE NOCASE LIMIT ?`,
    [userId, ...filter.params, limit],
  ) as Record<string, unknown>[]
  return rows.map((row) => ({ ...row, drinkStatus: status }))
}

function allStockBottles(db: Database, userId: number, currentYear: number, warningYears: number) {
  const rows = db.all(
    `SELECT w.id, w.name, w.domaine, w.appellation, w.vintage_year AS vintageYear,
            w.color, w.drink_from_year AS drinkFromYear, w.drink_to_year AS drinkToYear,
            w.wine_type AS wineType, sum(sp.quantity_on_hand) AS quantityAvailable,
            CASE WHEN count(DISTINCT l.id) = 1 THEN max(l.name) END AS locationName
     FROM wines w JOIN stock_positions sp ON sp.wine_id = w.id AND sp.user_id = w.user_id
     LEFT JOIN locations l ON l.id = sp.location_id AND l.user_id = sp.user_id
     WHERE w.user_id = ? AND w.archived_at IS NULL AND sp.quantity_on_hand > 0
     GROUP BY w.id HAVING quantityAvailable > 0`,
    [userId],
  ) as Array<{
    id: number
    name: string
    domaine: string | null
    appellation: string | null
    vintageYear: number | null
    color: string
    drinkFromYear: number | null
    drinkToYear: number | null
    wineType: string
    quantityAvailable: number
    locationName: string | null
  }>
  const statusOrder: Record<DrinkStatus, number> = { soon: 0, mature: 1, too_young: 2, overdue: 3 }
  return rows
    .map((row) => ({
      ...row,
      drinkStatus: classifyDrinkStatus(currentYear, Number(row.drinkFromYear), Number(row.drinkToYear), warningYears),
    }))
    .sort((a, b) =>
      statusOrder[a.drinkStatus] - statusOrder[b.drinkStatus]
      || Number(a.drinkToYear ?? 0) - Number(b.drinkToYear ?? 0)
      || String(a.name).localeCompare(String(b.name), "fr"),
    )
}

function parseTastingNotes(value: unknown) {
  if (typeof value !== "string") return null
  try {
    const parsed = JSON.parse(value) as { nose?: unknown; palate?: unknown; finish?: unknown }
    const list = (entry: unknown) => Array.isArray(entry) ? entry.filter((tag): tag is string => typeof tag === "string") : []
    return { nose: list(parsed.nose), palate: list(parsed.palate), finish: list(parsed.finish) }
  } catch {
    return null
  }
}

function withTastingNotes<T extends Record<string, unknown>>(row: T | undefined) {
  if (!row) return row
  const { notesJson, ...rest } = row as T & { notesJson?: unknown }
  return { ...rest, notes: parseTastingNotes(notesJson) }
}

/** Les effervescents forment leur propre famille, quelle que soit leur couleur. */
const WINE_FAMILY_SQL = "CASE WHEN w.wine_type IN ('sparkling', 'champagne') THEN 'sparkling' ELSE w.color END"

/** Fin de garde la plus proche d’abord ; les références épuisées passent après toutes les autres. */
const WINE_URGENCY_SQL = `(w.drink_to_year + CASE WHEN EXISTS (
  SELECT 1 FROM stock_positions sp WHERE sp.user_id = w.user_id AND sp.wine_id = w.id AND sp.quantity_on_hand > 0
) THEN 0 ELSE 10000 END)`

function decodeBottleCursor(value: string | undefined, sort: string) {
  if (!value) return null
  try {
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as { sort?: unknown; value?: unknown; id?: unknown }
    if (decoded.sort !== sort || typeof decoded.value !== "string" && typeof decoded.value !== "number" || !Number.isSafeInteger(decoded.id) || Number(decoded.id) <= 0) {
      throw new Error("invalid cursor")
    }
    return { value: decoded.value as string | number, id: Number(decoded.id) }
  } catch {
    throw new ApiError(400, "Curseur invalide.", "invalid_cursor")
  }
}

function encodeBottleCursor(sort: string, last: Record<string, unknown>) {
  const value = sort === "urgency"
    ? Number(last.drinkToYear) + (Number(last.quantityAvailable) > 0 ? 0 : 10_000)
    : sort === "name" ? String(last.name) : sort === "vintage" ? Number(last.vintageYear ?? 0) : String(last.createdAt)
  return Buffer.from(JSON.stringify({ sort, value, id: Number(last.id) })).toString("base64url")
}

function classifyDrinkStatus(currentYear: number, from: number, to: number, warningYears: number): DrinkStatus {
  if (currentYear < from) return "too_young"
  // Même frontière que getCellarStatus() : l’année de fin de garde est déjà
  // « à boire vite », et non « à boire bientôt ».
  if (currentYear >= to) return "overdue"
  if (currentYear >= to - warningYears) return "soon"
  return "mature"
}

function currentYearForUser(db: Database, userId: number) {
  const row = db.get("SELECT timezone FROM user_settings WHERE user_id = ?", [userId]) as { timezone: string } | undefined
  const timezone = row?.timezone ?? "Europe/Paris"
  try {
    return Number(new Intl.DateTimeFormat("en", { timeZone: timezone, year: "numeric" }).format(new Date()))
  } catch {
    return Number(new Intl.DateTimeFormat("en", { timeZone: "Europe/Paris", year: "numeric" }).format(new Date()))
  }
}

function isValidEan(value: string | null | undefined) {
  if (value == null) return true
  const digits = [...value].map(Number)
  const checkDigit = digits.pop()
  let sum = 0
  let weight = 3
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    sum += digits[index]! * weight
    weight = weight === 3 ? 1 : 3
  }
  return (10 - (sum % 10)) % 10 === checkDigit
}

function drinkStatusCondition(status: string, currentYear: number, warningYears: number) {
  if (status === "too_young") return { sql: "? < w.drink_from_year", params: [currentYear] }
  if (status === "overdue") return { sql: "? >= w.drink_to_year", params: [currentYear] }
  if (status === "soon") {
    return {
      sql: "? >= w.drink_from_year AND ? < w.drink_to_year AND ? >= w.drink_to_year - ?",
      params: [currentYear, currentYear, currentYear, warningYears],
    }
  }
  return {
    sql: "? >= w.drink_from_year AND ? <= w.drink_to_year AND ? < w.drink_to_year - ?",
    params: [currentYear, currentYear, currentYear, warningYears],
  }
}
