export interface OpenFoodFactsSuggestion {
  found: boolean
  ean: string
  suggestions: {
    name: string | null
    producer: string | null
    originHint: string | null
    packagingHint: string | null
  } | null
  source: "Open Food Facts"
}

type FetchLike = typeof fetch

export async function lookupOpenFoodFacts(ean: string, fetcher: FetchLike = fetch): Promise<OpenFoodFactsSuggestion> {
  const url = new URL(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(ean)}.json`)
  url.searchParams.set("fields", "product_name,product_name_fr,brands,origins,quantity,status")

  let response: Response
  try {
    response = await fetcher(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "VINORA/0.1 (personal wine cellar)",
      },
      signal: AbortSignal.timeout(7_000),
    })
  } catch {
    throw new Error("Open Food Facts est momentanément indisponible.")
  }

  if (!response.ok) throw new Error("Open Food Facts est momentanément indisponible.")
  const contentLength = Number(response.headers.get("content-length") ?? 0)
  if (contentLength > 512_000) throw new Error("Réponse Open Food Facts trop volumineuse.")

  let payload: unknown
  let text: string
  try {
    text = await response.text()
  } catch {
    throw new Error("Réponse Open Food Facts invalide.")
  }
  if (text.length > 512_000) throw new Error("Réponse Open Food Facts trop volumineuse.")
  try {
    payload = JSON.parse(text)
  } catch {
    throw new Error("Réponse Open Food Facts invalide.")
  }

  if (!payload || typeof payload !== "object") throw new Error("Réponse Open Food Facts invalide.")
  const record = payload as { status?: unknown; product?: unknown }
  if (record.status !== 1 || !record.product || typeof record.product !== "object") {
    return { found: false, ean, suggestions: null, source: "Open Food Facts" }
  }

  const product = record.product as Record<string, unknown>
  return {
    found: true,
    ean,
    suggestions: {
      name: safeText(product.product_name_fr) ?? safeText(product.product_name),
      producer: safeText(product.brands),
      originHint: safeText(product.origins),
      packagingHint: safeText(product.quantity),
    },
    source: "Open Food Facts",
  }
}

function safeText(value: unknown): string | null {
  if (typeof value !== "string") return null
  const text = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()
  return text ? text.slice(0, 180) : null
}
