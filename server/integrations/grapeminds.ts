/**
 * Intégration de l'API publique grapeminds (https://grapeminds.eu/wine-api).
 *
 * La clé reste côté serveur : jamais exposée au bundle React. L'API fournit
 * une recherche par nom/producteur et une fenêtre de garde par vin. Elle ne
 * sait pas rechercher par EAN et n'extrait pas les étiquettes (offre Enterprise).
 */

export interface WineCandidate {
  id: number
  displayName: string
  color: string | null
  producerName: string | null
  residualSugar: string | null
}

export interface DrinkingWindow {
  fromYear: number
  toYear: number
}

export interface WineCatalogDetails {
  wineId: number
  displayName: string
  color: string | null
  producer: string | null
  region: string | null
  country: string | null
  grapes: string[]
  drinkingWindow: DrinkingWindow | null
  generationPending: boolean
}

export class GrapeMindsError extends Error {
  constructor(
    message: string,
    readonly code: "unconfigured" | "unavailable" | "not_found" = "unavailable",
    readonly generating = false,
  ) {
    super(message)
    this.name = "GrapeMindsError"
  }
}

type FetchLike = typeof fetch

const BASE_URL = "https://api.grapeminds.eu/public/v1"

async function call(path: string, params: Record<string, string>, fetcher: FetchLike): Promise<unknown> {
  const apiKey = process.env.GRAPEMINDS_API_KEY?.trim()
  if (!apiKey) throw new GrapeMindsError("Clé d’API grapeminds non configurée.", "unconfigured")

  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)

  let response: Response
  try {
    response = await fetcher(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
        "User-Agent": "VINORA/0.1 (personal wine cellar)",
        "Accept-Language": "fr",
      },
      signal: AbortSignal.timeout(7_000),
    })
  } catch {
    throw new GrapeMindsError("grapeminds est momentanément indisponible.")
  }

  const contentLength = Number(response.headers.get("content-length") ?? 0)
  if (contentLength > 512_000) throw new GrapeMindsError("Réponse grapeminds trop volumineuse.")

  let text: string
  try {
    text = await response.text()
  } catch {
    throw new GrapeMindsError("Réponse grapeminds invalide.")
  }
  if (text.length > 512_000) throw new GrapeMindsError("Réponse grapeminds trop volumineuse.")

  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    throw new GrapeMindsError("Réponse grapeminds invalide.")
  }

  if (!response.ok) {
    const generating = isObject(payload) && payload.generating === true
    if (response.status === 404) {
      throw new GrapeMindsError(
        generating ? "Fiche en cours de génération." : "Ressource introuvable.",
        "not_found",
        generating,
      )
    }
    throw new GrapeMindsError("grapeminds est momentanément indisponible.")
  }
  return payload
}

export async function searchWine(query: string, fetcher: FetchLike = fetch): Promise<WineCandidate[]> {
  const clean = query.trim()
  if (clean.length < 3 || clean.length > 255) throw new GrapeMindsError("Recherche invalide.", "not_found")

  const payload = await call("/wines/search", { q: clean, limit: "8" }, fetcher)
  if (!isObject(payload) || !Array.isArray(payload.data)) throw new GrapeMindsError("Réponse grapeminds invalide.")

  const candidates: WineCandidate[] = []
  for (const item of payload.data) {
    const candidate = normalizeCandidate(item)
    if (candidate && candidates.length < 8) candidates.push(candidate)
  }
  return candidates
}

export async function getWineDetails(
  wineId: number,
  vintageYear: number | null,
  fetcher: FetchLike = fetch,
): Promise<WineCatalogDetails> {
  if (!Number.isSafeInteger(wineId) || wineId <= 0) throw new GrapeMindsError("Identifiant de vin invalide.", "not_found")

  const [wineResult, windowResult] = await Promise.allSettled([
    call(`/wines/${wineId}`, {}, fetcher),
    call(`/drinking-periods/${wineId}`, { lang: "fr" }, fetcher),
  ])

  if (wineResult.status === "rejected") throw wineResult.reason
  if (!isObject(wineResult.value)) throw new GrapeMindsError("Réponse grapeminds invalide.")

  let drinkingWindow: DrinkingWindow | null = null
  let generationPending = false
  if (windowResult.status === "fulfilled") {
    drinkingWindow = normalizeWindow(windowResult.value, vintageYear)
  } else if (windowResult.reason instanceof GrapeMindsError && windowResult.reason.generating) {
    generationPending = true
  } else if (windowResult.reason instanceof GrapeMindsError && windowResult.reason.code === "not_found") {
    // Aucune fenêtre connue : on ne devine pas d'années.
  } else {
    throw windowResult.reason
  }

  const wine = wineResult.value
  const producer = isObject(wine.producer) ? wine.producer : {}
  const region = isObject(wine.region) ? wine.region : {}
  const grapes = Array.isArray(wine.grapes)
    ? wine.grapes.map((grape) => isObject(grape) ? safeText(grape.name, 100) : null).filter((name): name is string => Boolean(name)).slice(0, 20)
    : []

  return {
    wineId,
    displayName: safeText(wine.display_name, 180) ?? "",
    color: normalizeColor(wine.color),
    producer: safeText(producer.display_name, 180) ?? safeText(producer.name, 180),
    region: safeText(region.name, 120),
    country: safeText(region.country, 2)?.toUpperCase() ?? null,
    grapes,
    drinkingWindow,
    generationPending,
  }
}

function normalizeCandidate(value: unknown): WineCandidate | null {
  if (!isObject(value)) return null
  if (!Number.isSafeInteger(value.id) || (value.id as number) <= 0) return null
  const displayName = safeText(value.display_name, 180)
  if (!displayName) return null
  return {
    id: value.id as number,
    displayName,
    color: normalizeColor(value.color),
    producerName: safeText(value.producer_display_name, 180) ?? safeText(value.producer_name, 180),
    residualSugar: safeText(value.residual_sugar, 60),
  }
}

function normalizeColor(value: unknown): string | null {
  if (typeof value !== "string") return null
  return ["red", "white", "rose", "orange", "other"].includes(value) ? value : null
}

/**
 * La documentation grapeminds décrit `from`/`to` comme des années après
 * millésime mais son exemple renvoie des années absolues. On gère les deux :
 * une valeur <= 120 est un décalage, sinon c'est une année civile.
 */
function normalizeWindow(payload: unknown, vintageYear: number | null): DrinkingWindow | null {
  if (!isObject(payload)) return null
  const rawFrom = Number(payload.from)
  const rawTo = Number(payload.to)
  if (!Number.isSafeInteger(rawFrom) || !Number.isSafeInteger(rawTo)) return null

  let fromYear = rawFrom
  let toYear = rawTo
  if (rawFrom >= 0 && rawTo >= 0 && rawFrom <= 120 && rawTo <= 120) {
    if (vintageYear == null) return null
    fromYear += vintageYear
    toYear += vintageYear
  }
  if (fromYear < 1800 || toYear > 2200 || fromYear > toYear) return null
  return { fromYear, toYear }
}

function safeText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const text = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()
  return text ? text.slice(0, max) : null
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
