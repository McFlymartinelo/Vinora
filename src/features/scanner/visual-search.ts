/**
 * Client de la recherche visuelle : envoie la photo d'étiquette au serveur qui
 * calcule son empreinte locale puis la compare aux étiquettes de la cave.
 */

export interface VisualCandidate {
  wineId: number | null
  /** Index personnel prioritaire, ou catalogue visuel partagé anonyme. */
  source: "personal" | "shared"
  sharedReferenceId?: number | null
  name: string
  domaine: string | null
  producer: string | null
  appellation: string | null
  region: string | null
  country: string | null
  color: "red" | "white" | "rose" | "orange" | "other"
  wineType: "still" | "sparkling" | "champagne" | "fortified" | "sweet" | "other"
  vintageYear: number | null
  barcodeEan: string | null
  drinkFromYear: number | null
  drinkToYear: number | null
  labelAssetId: number | null
  quantityAvailable: number
  score: number
}

export interface VisualSearchResult {
  available: boolean
  matched: boolean
  threshold: number
  candidates: VisualCandidate[]
  elapsedMs?: number
}

export interface VisualSearchStatus {
  available: boolean
  model: string
  threshold: number
  indexedPhotos: number
  indexedWines: number
  pendingPhotos: number
  sharedReferences?: number
}

export async function getVisualSearchStatus(): Promise<VisualSearchStatus> {
  const response = await fetch("/api/catalog/visual-search/status", {
    method: "GET",
    credentials: "same-origin",
    headers: { Accept: "application/json" },
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : "Statut de la recherche visuelle indisponible.")
  }
  return payload as VisualSearchStatus
}

function photoForm(file: File): FormData {
  const form = new FormData()
  form.set("photo", file)
  return form
}

export async function searchWineByPhoto(file: File): Promise<VisualSearchResult> {
  const response = await fetch("/api/catalog/visual-search", {
    method: "POST",
    credentials: "same-origin",
    headers: { Accept: "application/json" },
    body: photoForm(file),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : "Recherche visuelle impossible.")
  }
  const candidates = Array.isArray(payload.candidates)
    ? (payload.candidates as Array<Record<string, unknown>>).map((candidate): VisualCandidate => ({
        ...(candidate as unknown as VisualCandidate),
        wineId: typeof candidate.wineId === "number" ? candidate.wineId : null,
        source: candidate.source === "shared" ? "shared" : "personal",
        sharedReferenceId: typeof candidate.sharedReferenceId === "number" ? candidate.sharedReferenceId : null,
        drinkFromYear: typeof candidate.drinkFromYear === "number" ? candidate.drinkFromYear : null,
        drinkToYear: typeof candidate.drinkToYear === "number" ? candidate.drinkToYear : null,
      }))
    : []
  return {
    available: payload.available === true,
    matched: payload.matched === true,
    threshold: typeof payload.threshold === "number" ? payload.threshold : 0,
    candidates,
    elapsedMs: typeof payload.elapsedMs === "number" ? payload.elapsedMs : undefined,
  }
}

export async function confirmVisualMatch(file: File, wineId: number): Promise<void> {
  const response = await fetch(`/api/catalog/visual-search/confirm?wineId=${encodeURIComponent(String(wineId))}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { Accept: "application/json" },
    body: photoForm(file),
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}))
    throw new Error(typeof payload.error === "string" ? payload.error : "Mémorisation de la photo impossible.")
  }
}
