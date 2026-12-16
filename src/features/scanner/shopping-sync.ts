/**
 * Envoie les références en attente à l'API. Chaque scan garde la même clé
 * d'idempotence entre deux tentatives : une coupure réseau après l'écriture
 * côté serveur ne crée donc pas de doublon lors de la reprise.
 */
import { announceInventoryChanged } from "../../shared/app-events"
import { idempotencyKey, isPlaceholder, toBottlePayload, type BottleColor, type ShoppingScan, type WineType } from "./shopping-model"
import { loadScans, saveScan } from "./shopping-store"

interface IdentifyEnrichmentResponse {
  identified?: {
    winery?: string | null
    name?: string | null
    appellation?: string | null
    region?: string | null
    country?: string | null
    color?: string | null
    vintage?: number | null
  }
  catalog?: {
    id?: number
    name?: string
    winery?: string
    appellation?: string
    region?: string
    country?: string
    color?: string
    wineType?: string
    vintage?: number | null
    grapes?: string[]
    drinkFromYear?: number
    drinkUntilYear?: number
    peakStartYear?: number
    peakEndYear?: number
    servingTempC?: number
    decantingMinutes?: number
    foodPairings?: string[]
    sommelierNote?: string
    alcoholByVolume?: number | null
  } | null
}

const LEGACY_WINE_TYPES: readonly WineType[] = ["still", "sparkling", "champagne", "fortified", "sweet", "other"]

function isWineType(value: unknown): value is WineType {
  return typeof value === "string" && (LEGACY_WINE_TYPES as readonly string[]).includes(value)
}

function legacyFromCatalogColor(color: unknown): { color: BottleColor; wineType?: WineType } | null {
  switch (String(color ?? "").toUpperCase()) {
    case "RED": return { color: "red" }
    case "WHITE": return { color: "white" }
    case "ROSE": return { color: "rose" }
    case "SPARKLING": return { color: "white", wineType: "sparkling" }
    case "SWEET": return { color: "white", wineType: "sweet" }
    default: return null
  }
}

/**
 * Un scan sans EAN mais avec photo est identifié/enrichi au moment de la
 * synchronisation : Vision/OCR propose un nom, puis le pipeline complet
 * remplit la fiche catalogue (couleur, garde, service) avant création.
 */
async function enrichPhotoScan(current: ShoppingScan): Promise<ShoppingScan> {
  if (current.ean || !current.photo) return current
  try {
    const form = new FormData()
    form.set("photo", current.photo, "bouteille.jpg")
    if (!isPlaceholder(current.name)) form.set("query", current.name)
    const response = await fetch("/api/wines/identify", {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      body: form,
    })
    if (!response.ok) return current
    const payload = await response.json().catch(() => ({})) as IdentifyEnrichmentResponse
    const next: ShoppingScan = { ...current }
    const identified = payload.identified
    if (identified) {
      if (isPlaceholder(next.name) && identified.name && !isPlaceholder(identified.name)) {
        next.name = identified.name.slice(0, 180)
      }
      if (!next.producer && identified.winery) next.producer = identified.winery
      if (identified.appellation) next.appellation = identified.appellation
      if (identified.region) next.region = identified.region
      if (identified.country) next.country = identified.country
      if (identified.color) {
        const mapped = legacyFromCatalogColor(identified.color)
        if (mapped) {
          next.color = mapped.color
          if (mapped.wineType && next.wineType === "still") next.wineType = mapped.wineType
        }
      }
      if (identified.vintage) next.vintageYear = identified.vintage
    }
    const catalog = payload.catalog
    if (catalog && catalog.name) {
      next.name = catalog.name.slice(0, 180)
      if (catalog.winery) next.producer = catalog.winery
      if (catalog.appellation) next.appellation = catalog.appellation
      if (catalog.region) next.region = catalog.region
      if (catalog.country) next.country = catalog.country
      const mapped = legacyFromCatalogColor(catalog.color)
      if (mapped) next.color = mapped.color
      if (isWineType(catalog.wineType)) next.wineType = catalog.wineType
      else if (mapped?.wineType) next.wineType = mapped.wineType
      if (catalog.vintage != null) next.vintageYear = catalog.vintage
      if (catalog.drinkFromYear != null) next.drinkFromYear = catalog.drinkFromYear
      if (catalog.drinkUntilYear != null) next.drinkToYear = Math.max(next.drinkFromYear, catalog.drinkUntilYear)
      if (Array.isArray(catalog.grapes)) next.grapes = catalog.grapes.slice(0, 20)
      if (typeof catalog.id === "number") next.catalogId = catalog.id
      if (catalog.peakStartYear != null) next.peakStartYear = catalog.peakStartYear
      if (catalog.peakEndYear != null) next.peakEndYear = catalog.peakEndYear
      if (catalog.servingTempC != null) next.servingTempC = catalog.servingTempC
      if (catalog.decantingMinutes != null) next.decantingMinutes = catalog.decantingMinutes
      if (Array.isArray(catalog.foodPairings)) next.foodPairings = catalog.foodPairings
      if (catalog.sommelierNote) next.sommelierNote = catalog.sommelierNote
      if (catalog.alcoholByVolume != null) next.alcoholByVolume = catalog.alcoholByVolume
    }
    return next
  } catch {
    return current
  }
}

export interface SyncResult {
  synced: number
  existing: number
  failed: number
  offline: boolean
}

let inFlight: Promise<SyncResult> | null = null

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false
}

function messageFrom(caught: unknown, fallback: string): string {
  if (caught instanceof Error && caught.message) return caught.message.slice(0, 240)
  return fallback
}

export function syncShoppingScans(): Promise<SyncResult> {
  if (inFlight) return inFlight
  inFlight = run().finally(() => { inFlight = null })
  return inFlight
}

async function run(): Promise<SyncResult> {
  const scans = await loadScans()
  // Une session interrompue pendant l'envoi reprend avec un état propre.
  const stale = scans.filter((scan) => scan.status === "syncing")
  for (const scan of stale) await saveScan({ ...scan, status: "pending" })
  const pending = [...stale, ...scans.filter((scan) => scan.status === "pending" || scan.status === "error")]
  if (pending.length === 0) return { synced: 0, existing: 0, failed: 0, offline: false }
  if (isOffline()) return { synced: 0, existing: 0, failed: 0, offline: true }

  let synced = 0
  let existing = 0
  let failed = 0

  for (const queued of pending) {
    let current = queued
    // Un scan sans EAN dispose d'une photo : on déclenche l'identification et
    // l'enrichissement dès la synchro (nom, couleur, garde, service).
    if (!current.ean && current.photo) {
      current = await enrichPhotoScan(current)
    }
    // Un nom provisoire ne doit jamais devenir une vraie référence : on
    // retente le catalogue une dernière fois, puis on demande une correction.
    if (isPlaceholder(current.name)) {
      if (current.ean) {
        try {
          const lookup = await fetch("/api/catalog/barcode-lookup", {
            method: "POST",
            credentials: "same-origin",
            headers: { Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify({ ean: current.ean }),
          })
          if (lookup.ok) {
            const suggestion = await lookup.json() as { suggestions?: { name?: string | null; producer?: string | null } | null }
            const name = suggestion.suggestions?.name?.trim()
            if (name && !isPlaceholder(name)) {
              current = {
                ...current,
                name: name.slice(0, 180),
                producer: suggestion.suggestions?.producer ?? current.producer,
              }
            }
          }
        } catch {
          // Le nom restera à corriger manuellement.
        }
      }
      if (isPlaceholder(current.name)) {
        await saveScan({ ...current, status: "error", error: "Corrige le nom de cette bouteille avant d’enregistrer." })
        failed += 1
        continue
      }
    }
    await saveScan({ ...current, status: "syncing", error: null })
    try {
      // Chaque photo alimente l'index visuel : on l'envoie d'abord comme
      // ressource privée, puis on rattache l'asset à la référence créée.
      if (current.photo && current.labelAssetId == null) {
        const form = new FormData()
        form.set("photo", current.photo, "bouteille.jpg")
        const upload = await fetch("/api/media", { method: "POST", credentials: "same-origin", body: form })
        if (!upload.ok) throw new Error("La photo n’a pas pu être envoyée.")
        const uploaded = await upload.json() as { asset?: { id?: number } }
        const assetId = Number(uploaded.asset?.id)
        if (!Number.isFinite(assetId)) throw new Error("Photo envoyée mais non indexée.")
        current = { ...current, labelAssetId: assetId }
        await saveScan({ ...current, status: "syncing", error: null })
      }
      const response = await fetch("/api/bottles", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey(current),
        },
        body: JSON.stringify(toBottlePayload(current)),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 409 && (payload as { code?: unknown }).code === "duplicate_ean") {
        await saveScan({ ...current, status: "existing", note: "Déjà référencée dans ta cave.", error: null })
        existing += 1
        continue
      }
      if (response.status === 401) {
        await saveScan({ ...current, status: "error", error: "Session expirée : reconnecte-toi pour enregistrer." })
        failed += 1
        break
      }
      if (!response.ok) {
        throw new Error(typeof payload.error === "string" ? payload.error : "Enregistrement impossible.")
      }
      const wineId = Number((payload as { id?: unknown }).id)
      await saveScan({ ...current, status: "done", wineId: Number.isFinite(wineId) ? wineId : undefined, error: null })
      synced += 1
    } catch (caught) {
      if (isOffline()) {
        await saveScan({ ...current, status: "pending", error: null })
        return { synced, existing, failed, offline: true }
      }
      await saveScan({ ...current, status: "error", error: messageFrom(caught, "Enregistrement impossible.") })
      failed += 1
    }
  }

  if (synced > 0) announceInventoryChanged()
  return { synced, existing, failed, offline: false }
}

export function pendingCount(scans: ShoppingScan[]): number {
  return scans.filter((scan) => scan.status === "pending" || scan.status === "syncing" || scan.status === "error").length
}
