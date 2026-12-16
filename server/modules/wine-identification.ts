/**
 * Pipeline hybride d'identification et d'enrichissement d'un vin :
 *  1. identification (EAN, Vision LLM, OCR Tesseract, saisie texte) ;
 *  2. cache catalogue partagé (winery + name + appellation + vintage + color) ;
 *  3. enrichissement LLM structuré puis passage dans le moteur de règles.
 */
import type { openDatabase } from "../db/migrations.js"
import { extractLabelWithVision, enrichWineWithAI, WineAiError, type VisionLabelExtraction, type WineEnrichmentRequest } from "../integrations/wine-ai.js"
import type { LabelReading } from "../integrations/label-reader.js"
import type { OpenFoodFactsSuggestion } from "../integrations/open-food-facts.js"
import {
  applyWineRules,
  buildWineCacheKey,
  getCellarStatus,
  getPreparationAdvice,
  normalizeAppellation,
  normalizeWineColor,
  type WineCatalogCandidate,
  type WineCatalogData,
  type WineColor,
  type WineType,
} from "../../lib/wineRules.js"

type Database = ReturnType<typeof openDatabase>["db"]

export interface IdentifyWineInput {
  barcode?: string
  vintage?: number | null
  query?: string
  purchaseDate?: string
  extractOnly?: boolean
  winery?: string | null
  name?: string | null
  appellation?: string | null
  region?: string | null
  country?: string | null
  color?: string | null
  alcoholByVolume?: number | null
  grapes?: string[]
}

export interface IdentifyWineDependencies {
  db: Database
  userId: number
  input: IdentifyWineInput
  currentYear: number
  cellarTempC: number
  image?: Buffer | null
  imageMimeType?: string | null
  lookupBarcode?: (ean: string) => Promise<OpenFoodFactsSuggestion>
  readLabel?: (image: Buffer) => Promise<LabelReading>
  extractLabel?: (image: Buffer, mimeType: string) => Promise<VisionLabelExtraction>
  enrichWine?: (input: WineEnrichmentRequest) => Promise<unknown>
}

export interface WineCatalogRecord extends WineCatalogData {
  id: number
  cacheKey: string
  source: "ai" | "manual" | "fallback"
  wineType: WineType
}

export function rowToWineCatalog(row: Record<string, unknown>): WineCatalogRecord {
  return {
    id: Number(row.id),
    cacheKey: String(row.cache_key),
    name: String(row.name),
    winery: String(row.winery),
    appellation: String(row.appellation),
    region: String(row.region),
    country: String(row.country),
    color: row.color as WineColor,
    vintage: row.vintage == null ? null : Number(row.vintage),
    grapes: parseStringArray(row.grapes_json),
    drinkFromYear: Number(row.drink_from_year),
    peakStartYear: Number(row.peak_start_year),
    peakEndYear: Number(row.peak_end_year),
    drinkUntilYear: Number(row.drink_until_year),
    servingTempC: Number(row.serving_temp_c),
    decantingMinutes: Number(row.decanting_minutes),
    foodPairings: parseStringArray(row.food_pairings_json),
    sommelierNote: String(row.sommelier_note ?? ""),
    alcoholByVolume: row.alcohol_by_volume == null ? null : Number(row.alcohol_by_volume),
    wineType: (row.wine_type as WineType) ?? "still",
    source: (row.source as WineCatalogRecord["source"]) ?? "ai",
  }
}

export function parseStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string")
  if (typeof value !== "string" || !value.trim()) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []
  } catch {
    return []
  }
}

function findCatalogByKey(db: Database, cacheKey: string): WineCatalogRecord | null {
  const row = db.get("SELECT * FROM wine_catalog WHERE cache_key = ?", [cacheKey]) as Record<string, unknown> | undefined
  return row ? rowToWineCatalog(row) : null
}

function findCatalogById(db: Database, id: number): WineCatalogRecord | null {
  const row = db.get("SELECT * FROM wine_catalog WHERE id = ?", [id]) as Record<string, unknown> | undefined
  return row ? rowToWineCatalog(row) : null
}

export function getWineCatalogById(db: Database, id: number): WineCatalogRecord | null {
  return findCatalogById(db, id)
}

function saveCatalog(
  db: Database,
  cacheKey: string,
  catalog: WineCatalogData,
  wineType: WineType,
  source: WineCatalogRecord["source"],
  now: string,
): WineCatalogRecord {
  db.run(
    `INSERT INTO wine_catalog
      (cache_key, name, winery, appellation, region, country, color, vintage,
       grapes_json, drink_from_year, peak_start_year, peak_end_year, drink_until_year,
       serving_temp_c, decanting_minutes, food_pairings_json, sommelier_note,
       alcohol_by_volume, wine_type, source, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       name = excluded.name,
       winery = excluded.winery,
       appellation = excluded.appellation,
       region = excluded.region,
       country = excluded.country,
       color = excluded.color,
       vintage = excluded.vintage,
       grapes_json = excluded.grapes_json,
       drink_from_year = excluded.drink_from_year,
       peak_start_year = excluded.peak_start_year,
       peak_end_year = excluded.peak_end_year,
       drink_until_year = excluded.drink_until_year,
       serving_temp_c = excluded.serving_temp_c,
       decanting_minutes = excluded.decanting_minutes,
       food_pairings_json = excluded.food_pairings_json,
       sommelier_note = excluded.sommelier_note,
       alcohol_by_volume = excluded.alcohol_by_volume,
       wine_type = excluded.wine_type,
       source = excluded.source,
       updated_at = excluded.updated_at`,
    [
      cacheKey, catalog.name, catalog.winery, catalog.appellation, catalog.region,
      catalog.country, catalog.color, catalog.vintage, JSON.stringify(catalog.grapes),
      catalog.drinkFromYear, catalog.peakStartYear, catalog.peakEndYear,
      catalog.drinkUntilYear, catalog.servingTempC, catalog.decantingMinutes,
      JSON.stringify(catalog.foodPairings), catalog.sommelierNote,
      catalog.alcoholByVolume, wineType, source, now, now,
    ],
  )
  const row = db.get("SELECT * FROM wine_catalog WHERE cache_key = ?", [cacheKey]) as Record<string, unknown>
  return rowToWineCatalog(row)
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return ""
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
}

function extractYearFromText(text: string, currentYear: number): number | null {
  const matches = [...text.matchAll(/\b((?:19|20)\d{2})\b/g)]
    .map((match) => Number(match[1]))
    .filter((year) => year >= 1950 && year <= currentYear + 1)
  return matches.length > 0 ? matches.at(-1)! : null
}

function decorateCatalog(catalog: WineCatalogRecord, currentYear: number, cellarTempC: number) {
  return {
    ...catalog,
    cellarStatus: getCellarStatus(catalog, currentYear),
    preparationAdvice: getPreparationAdvice(catalog.servingTempC, cellarTempC, catalog.decantingMinutes),
  }
}

export async function identifyWine(deps: IdentifyWineDependencies) {
  const {
    db, userId, input, currentYear, cellarTempC, image,
    lookupBarcode, readLabel,
    extractLabel = extractLabelWithVision,
    enrichWine = enrichWineWithAI,
  } = deps
  const warnings: string[] = []
  const now = new Date().toISOString()

  // 1. Recherche EAN (non bloquante).
  let eanSuggestion: OpenFoodFactsSuggestion["suggestions"] = null
  if (input.barcode && lookupBarcode) {
    try {
      const result = await lookupBarcode(input.barcode)
      if (result.found && result.suggestions) {
        eanSuggestion = result.suggestions
      } else {
        warnings.push("ean_not_found")
      }
    } catch {
      warnings.push("ean_unavailable")
    }
  }

  // 2. Extraction photo : Vision LLM prioritaire, repli OCR Tesseract.
  let vision: VisionLabelExtraction | null = null
  let ocr: LabelReading | null = null
  let visionUsed = false
  let ocrUsed = false
  if (image) {
    const mimeType = deps.imageMimeType || "image/jpeg"
    try {
      vision = await extractLabel(image, mimeType)
      visionUsed = true
    } catch (error) {
      if (error instanceof WineAiError && error.code === "unconfigured") {
        warnings.push("vision_unconfigured")
      } else {
        warnings.push("vision_unavailable")
      }
      if (readLabel) {
        try {
          ocr = await readLabel(image)
          ocrUsed = true
        } catch {
          warnings.push("ocr_unavailable")
        }
      }
    }
  }

  // 3. Fusion des informations identifiées (la saisie manuelle prime).
  const query = cleanText(input.query, 255)
  const manualName = cleanText(input.name, 180)
  const manualWinery = cleanText(input.winery, 180)
  const manualAppellation = normalizeAppellation(input.appellation)
  const manualRegion = cleanText(input.region, 120)
  const manualCountry = cleanText(input.country, 100)
  const name = manualName || query || cleanText(vision?.name, 180) || cleanText(eanSuggestion?.name, 180) || cleanText(ocr?.name, 180)
  const winery = manualWinery
    || cleanText(vision?.winery, 180)
    || cleanText(eanSuggestion?.producer, 180)
    || cleanText(ocr?.producer, 180)
  const appellation = manualAppellation
    || normalizeAppellation(vision?.appellation)
    || normalizeAppellation(ocr?.appellation)
  // Priorité de fusion : saisie manuelle > Vision > EAN (Open Food Facts) > OCR.
  const visionRegion = cleanText(vision?.region, 120)
  const visionCountry = cleanText(vision?.country, 100)
  const eanOrigin = cleanText(eanSuggestion?.originHint, 120)
  const region = manualRegion || visionRegion || eanOrigin || cleanText(ocr?.region, 120)
  const country = manualCountry || visionCountry || eanOrigin.slice(0, 100)
  const explicitColor = input.color ? normalizeWineColor(input.color, name) : vision?.color ? normalizeWineColor(vision.color, name) : null
  const colorHint = [
    name, query, appellation, region, vision?.name, eanSuggestion?.name,
    ocr?.name, ocr?.appellation, ocr?.region,
  ].filter(Boolean).join(" ")
  const inferredColor = explicitColor ?? normalizeWineColor(null, colorHint)
  const manualVintage = input.vintage
  const vintage = manualVintage !== undefined && manualVintage !== null
    ? manualVintage
    : vision?.vintage ?? ocr?.vintageYear ?? extractYearFromText(query || name, currentYear)
  const alcoholByVolume = input.alcoholByVolume
    ?? vision?.alcoholByVolume
    ?? null
  const grapes = Array.isArray(input.grapes) ? input.grapes.map((grape) => cleanText(grape, 80)).filter(Boolean) : []

  const identification = {
    winery,
    name,
    appellation,
    region,
    country,
    color: inferredColor,
    vintage,
    alcoholByVolume,
  }
  const sources = {
    barcode: Boolean(input.barcode && eanSuggestion),
    vision: visionUsed,
    ocr: ocrUsed,
    cache: false,
  }

  if (input.extractOnly) {
    return {
      identified: identification,
      identification,
      catalog: null,
      cached: false,
      aiUsed: false,
      fallback: false,
      requiresManualReview: !name,
      sources,
      warnings,
    }
  }

  if (!name) {
    warnings.push("name_required")
    return {
      identified: identification,
      identification,
      catalog: null,
      cached: false,
      aiUsed: false,
      fallback: true,
      requiresManualReview: true,
      sources,
      warnings,
    }
  }

  // 4. Cache catalogue partagé.
  const cacheKey = buildWineCacheKey({
    winery,
    name,
    appellation,
    vintage,
    color: explicitColor ?? inferredColor,
  })
  const cached = findCatalogByKey(db, cacheKey)
  if (cached && cached.source !== "fallback") {
    return {
      identified: identification,
      identification,
      catalog: decorateCatalog(cached, currentYear, cellarTempC),
      cached: true,
      aiUsed: false,
      fallback: false,
      requiresManualReview: false,
      sources: { ...sources, cache: true },
      warnings,
    }
  }
  // Une fiche issue d'un ancien repli est ré-enrichie dès que l'IA répond :
  // on repart de ses champs pour compléter l'identification incomplète.
  const fallbackCache = cached?.source === "fallback" ? cached : null
  const effectiveIdentification = fallbackCache
    ? {
        ...identification,
        winery: winery || fallbackCache.winery,
        name: name || fallbackCache.name,
        appellation: appellation || fallbackCache.appellation,
        region: region || fallbackCache.region,
        country: country || fallbackCache.country,
        color: explicitColor ?? fallbackCache.color,
        vintage: vintage ?? fallbackCache.vintage,
        alcoholByVolume: alcoholByVolume ?? fallbackCache.alcoholByVolume,
      }
    : identification
  const cachedFallbackResult = () => ({
    identified: effectiveIdentification,
    identification: effectiveIdentification,
    catalog: decorateCatalog(fallbackCache!, currentYear, cellarTempC),
    cached: true,
    aiUsed: false,
    fallback: true,
    requiresManualReview: true,
    sources: { ...sources, cache: true },
    warnings: [...new Set(warnings)],
  })

  // 5. Enrichissement IA structuré (ou fallback déterministe).
  const purchaseYear = input.purchaseDate && /^\d{4}-\d{2}-\d{2}$/.test(input.purchaseDate)
    ? Number(input.purchaseDate.slice(0, 4))
    : currentYear
  const enrichmentRequest: WineEnrichmentRequest = {
    identification: {
      winery: effectiveIdentification.winery,
      name: effectiveIdentification.name,
      appellation: effectiveIdentification.appellation,
      region: effectiveIdentification.region,
      country: effectiveIdentification.country,
      color: effectiveIdentification.color,
      vintage: effectiveIdentification.vintage,
      alcoholByVolume: effectiveIdentification.alcoholByVolume,
    },
    currentYear,
    cellarTempC,
    purchaseDate: input.purchaseDate ?? null,
    purchaseYear,
    barcode: input.barcode ?? null,
  }

  let candidate: WineCatalogCandidate = {
    name: effectiveIdentification.name,
    winery: effectiveIdentification.winery,
    appellation: effectiveIdentification.appellation,
    region: effectiveIdentification.region,
    country: effectiveIdentification.country,
    color: explicitColor ?? fallbackCache?.color ?? undefined,
    vintage: effectiveIdentification.vintage,
    grapes,
    alcoholByVolume: effectiveIdentification.alcoholByVolume,
  }
  let aiUsed = false
  let fallback = true
  let aiCandidate: Record<string, unknown> | null = null
  try {
    const raw = await enrichWine(enrichmentRequest)
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const record = raw as Record<string, unknown>
      aiCandidate = record
      aiUsed = true
      fallback = false
      const numberField = (value: unknown) => {
        if (typeof value === "number" && Number.isFinite(value)) return value
        if (typeof value === "string" && value.trim() !== "") {
          const parsed = Number(value)
          return Number.isFinite(parsed) ? parsed : undefined
        }
        return undefined
      }
      candidate = {
        // Les données identifiées/manuelles priment sur une éventuelle dérive IA.
        name: effectiveIdentification.name || cleanText(record.name, 180),
        winery: effectiveIdentification.winery || cleanText(record.winery, 180),
        appellation: effectiveIdentification.appellation || normalizeAppellation(record.appellation),
        region: effectiveIdentification.region || cleanText(record.region, 120),
        country: effectiveIdentification.country || cleanText(record.country, 100),
        color: explicitColor ?? (effectiveIdentification.color || (typeof record.color === "string" ? record.color : undefined)),
        vintage: effectiveIdentification.vintage,
        grapes: grapes.length > 0 ? grapes : Array.isArray(record.grapes) ? record.grapes as string[] : undefined,
        drinkFromYear: numberField(record.drinkFromYear),
        peakStartYear: numberField(record.peakStartYear),
        peakEndYear: numberField(record.peakEndYear),
        drinkUntilYear: numberField(record.drinkUntilYear),
        servingTempC: numberField(record.servingTempC),
        decantingMinutes: numberField(record.decantingMinutes),
        foodPairings: Array.isArray(record.foodPairings) ? record.foodPairings as string[] : undefined,
        sommelierNote: typeof record.sommelierNote === "string" ? record.sommelierNote : undefined,
        alcoholByVolume: numberField(record.alcoholByVolume) ?? alcoholByVolume,
        wineType: typeof record.wineType === "string" ? record.wineType : undefined,
      }
    }
  } catch (error) {
    if (error instanceof WineAiError) {
      warnings.push(error.code === "unconfigured" ? "ai_unconfigured" : "ai_unavailable")
    } else {
      warnings.push("ai_unavailable")
    }
  }
  if (!aiUsed && fallbackCache) return cachedFallbackResult()

  const ruled = applyWineRules(candidate, {
    currentYear,
    purchaseYear,
    cellarTempC,
    wineType: aiCandidate && typeof aiCandidate.wineType === "string" ? aiCandidate.wineType : undefined,
  })
  if (ruled.corrections.length > 0) {
    warnings.push(...ruled.corrections.map(() => "rules_adjusted"))
  }

  const stored = saveCatalog(db, cacheKey, ruled.catalog, ruled.wineType, aiUsed ? "ai" : "fallback", now)

  return {
    identified: {
      ...effectiveIdentification,
      color: stored.color,
      winery: stored.winery,
      name: stored.name,
      appellation: stored.appellation,
      region: stored.region,
      country: stored.country,
      vintage: stored.vintage,
    },
    identification: {
      ...effectiveIdentification,
      color: stored.color,
      winery: stored.winery,
      name: stored.name,
      appellation: stored.appellation,
      region: stored.region,
      country: stored.country,
      vintage: stored.vintage,
    },
    catalog: decorateCatalog(stored, currentYear, cellarTempC),
    cached: false,
    aiUsed,
    fallback,
    requiresManualReview: fallback,
    corrections: [...new Set(ruled.corrections)],
    sources,
    warnings: [...new Set(warnings)],
  }
}
