/**
 * Modèle local du « mode courses ». Un scan est d'abord une référence en
 * attente : rien n'est écrit sur le serveur tant que la session n'est pas
 * enregistrée, ce qui permet de scanner même sans réseau en magasin.
 */
export type BottleColor = "red" | "white" | "rose" | "orange" | "other"
export type WineType = "still" | "sparkling" | "champagne" | "fortified" | "sweet" | "other"

export type ScanStatus = "pending" | "syncing" | "done" | "error" | "existing"

export interface ShoppingScan {
  /** Identifiant local, utilisé comme clé d'idempotence côté serveur. */
  id: string
  ean: string | null
  name: string
  producer: string | null
  color: BottleColor
  wineType: WineType
  vintageYear: number | null
  drinkFromYear: number
  drinkToYear: number
  grapes: string[]
  /** Nombre de bouteilles vues ; information locale, jamais envoyée au serveur. */
  count: number
  status: ScanStatus
  error: string | null
  createdAt: string
  /** Référence créée côté serveur après synchronisation. */
  wineId?: number
  /** Information affichée dans la liste, par exemple « déjà en cave ». */
  note?: string
  /** Photo conservée localement et envoyée à la synchro pour nourrir l'index. */
  photo?: Blob | null
  /** Ressource privée créée côté serveur après envoi de la photo. */
  labelAssetId?: number | null
  /** Champs d'enrichissement récupérés à la synchro pour les scans sans EAN. */
  appellation?: string | null
  region?: string | null
  country?: string | null
  catalogId?: number | null
  peakStartYear?: number | null
  peakEndYear?: number | null
  servingTempC?: number | null
  decantingMinutes?: number | null
  foodPairings?: string[]
  sommelierNote?: string | null
  alcoholByVolume?: number | null
}

const PLACEHOLDER = "Vin à identifier"

export function placeholderName(ean: string | null): string {
  return ean ? `${PLACEHOLDER} (${ean})` : PLACEHOLDER
}

export function isPlaceholder(name: string): boolean {
  return name.trim().startsWith(PLACEHOLDER)
}

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID()
  return `scan-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function defaultDrinkWindow(now = new Date()): { fromYear: number; toYear: number } {
  const year = now.getFullYear()
  return { fromYear: year, toYear: year + 5 }
}

export function createScan(input: {
  ean: string | null
  name?: string | null
  producer?: string | null
  vintageYear?: number | null
  id?: string
  now?: string
  photo?: Blob | null
}): ShoppingScan {
  const window = defaultDrinkWindow()
  const name = input.name?.trim()
  return {
    id: input.id ?? newId(),
    ean: input.ean,
    name: name && !isPlaceholder(name) ? name.slice(0, 180) : placeholderName(input.ean),
    producer: input.producer?.trim() || null,
    color: "other",
    wineType: "still",
    vintageYear: input.vintageYear ?? null,
    drinkFromYear: window.fromYear,
    drinkToYear: window.toYear,
    grapes: [],
    count: 1,
    status: "pending",
    error: null,
    createdAt: input.now ?? new Date().toISOString(),
    photo: input.photo ?? null,
    labelAssetId: null,
  }
}

function keyOf(scan: ShoppingScan): string {
  // Sans EAN, deux photos de bouteilles différentes peuvent porter le même
  // nom provisoire : elles restent donc deux scans distincts.
  return scan.ean ? `ean:${scan.ean}` : `local:${scan.id}`
}

/**
 * Deux lectures du même EAN ne créent qu'une référence : le compteur local
 * augmente et une suggestion plus précise peut remplacer le nom provisoire.
 */
export function mergeScan(scans: ShoppingScan[], incoming: ShoppingScan): ShoppingScan[] {
  const key = keyOf(incoming)
  const index = scans.findIndex((scan) => scan.status !== "done" && keyOf(scan) === key)
  if (index < 0) return [...scans, incoming]
  const existing = scans[index]!
  const merged: ShoppingScan = {
    ...existing,
    name: isPlaceholder(existing.name) && !isPlaceholder(incoming.name) ? incoming.name : existing.name,
    producer: existing.producer || incoming.producer,
    vintageYear: existing.vintageYear ?? incoming.vintageYear,
    count: existing.count + 1,
    status: existing.status === "error" ? "pending" : existing.status,
    error: null,
    photo: existing.photo ?? incoming.photo,
    labelAssetId: existing.labelAssetId ?? incoming.labelAssetId,
    note: existing.note ?? incoming.note,
  }
  return scans.map((scan, position) => position === index ? merged : scan)
}

export function idempotencyKey(scan: ShoppingScan): string {
  return `shopping-${scan.id}`
}

export function toBottlePayload(scan: ShoppingScan): Record<string, unknown> {
  const name = scan.name.trim()
  const payload: Record<string, unknown> = {
    name: name && !isPlaceholder(name) ? name.slice(0, 180) : placeholderName(scan.ean),
    producer: scan.producer?.trim() || null,
    color: scan.color,
    wineType: scan.wineType,
    vintageYear: scan.vintageYear,
    barcodeEan: scan.ean,
    drinkFromYear: scan.drinkFromYear,
    drinkToYear: Math.max(scan.drinkToYear, scan.drinkFromYear),
    grapes: scan.grapes,
    labelAssetId: scan.labelAssetId ?? null,
  }
  if (scan.appellation) payload.appellation = scan.appellation
  if (scan.region) payload.region = scan.region
  if (scan.country) payload.country = scan.country
  if (scan.catalogId != null) payload.catalogId = scan.catalogId
  if (scan.peakStartYear != null) payload.peakStartYear = scan.peakStartYear
  if (scan.peakEndYear != null) payload.peakEndYear = scan.peakEndYear
  if (scan.servingTempC != null) payload.servingTempC = scan.servingTempC
  if (scan.decantingMinutes != null) payload.decantingMinutes = scan.decantingMinutes
  if (scan.foodPairings && scan.foodPairings.length > 0) payload.foodPairings = scan.foodPairings
  if (scan.sommelierNote) payload.sommelierNote = scan.sommelierNote
  if (scan.alcoholByVolume != null) payload.alcoholByVolume = scan.alcoholByVolume
  return payload
}

export function scanCounts(scans: ShoppingScan[]): { pending: number; done: number; error: number; existing: number; bottles: number } {
  return {
    pending: scans.filter((scan) => scan.status === "pending" || scan.status === "syncing").length,
    done: scans.filter((scan) => scan.status === "done").length,
    error: scans.filter((scan) => scan.status === "error").length,
    existing: scans.filter((scan) => scan.status === "existing").length,
    bottles: scans.reduce((total, scan) => total + scan.count, 0),
  }
}
