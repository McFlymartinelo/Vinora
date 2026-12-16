import assert from "node:assert/strict"
import express from "express"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import test from "node:test"
import sharp from "sharp"
import { createAuthService } from "../../src/aura/auth/server/index.mjs"
import { openDatabase } from "../db/migrations.js"
import type { VisionLabelExtraction, WineEnrichmentRequest } from "../integrations/wine-ai.js"
import type { OpenFoodFactsSuggestion } from "../integrations/open-food-facts.js"
import { createVinoraRouter } from "./vinora-router.js"

async function setup(options: {
  extractLabel?: (image: Buffer, mimeType: string) => Promise<VisionLabelExtraction>
  enrichWine?: (input: WineEnrichmentRequest) => Promise<unknown>
  lookupBarcode?: (ean: string) => Promise<OpenFoodFactsSuggestion>
} = {}) {
  const { db } = openDatabase({ file: ":memory:" })
  const registrationCode = randomBytes(18).toString("base64url")
  const auth = createAuthService({
    db,
    mailer: async () => {},
    config: {
      secret: randomBytes(32).toString("base64url"),
      appName: "VINORA tests",
      registrationCode,
      requireEmailVerification: false,
      requireOtpOnLogin: false,
      rateLimitMax: 1000,
      rateLimitOtpMax: 1000,
    },
  })
  const app = express()
  app.use("/api", createVinoraRouter({
    db,
    auth,
    lookupBarcode: options.lookupBarcode,
    extractLabel: options.extractLabel,
    enrichWine: options.enrichWine,
  }))
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const details = error && typeof error === "object" ? error as { status?: number; code?: string; message?: string } : {}
    const status = details.status ?? 500
    res.status(status).json({ error: status === 500 ? "Erreur serveur." : details.message, code: details.code ?? "server_error" })
  })
  const server = app.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Serveur de test indisponible")
  const baseUrl = `http://127.0.0.1:${address.port}/api`
  const result = await auth.register({ email: "identify@example.test", password: "TastingPassword!234", code: registrationCode })
  const token = (result as { session?: { token: string } }).session?.token
  if (!token) throw new Error("Session manquante")
  const close = async () => {
    server.close()
    await once(server, "close")
    db.close()
  }
  return { db, baseUrl, token, close }
}

function request(baseUrl: string, token: string, path: string, init: RequestInit = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      ...(init.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
      Authorization: `Bearer ${token}`,
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    },
  })
}

function enrichmentPayload(overrides: Record<string, unknown> = {}) {
  return {
    name: "Château Test",
    winery: "Domaine Test",
    appellation: "Bordeaux",
    region: "Bordeaux",
    country: "France",
    color: "RED",
    vintage: 2019,
    grapes: ["Cabernet Sauvignon", "Merlot"],
    drinkFromYear: 2024,
    peakStartYear: 2026,
    peakEndYear: 2030,
    drinkUntilYear: 2050,
    servingTempC: 16,
    decantingMinutes: 60,
    foodPairings: ["Viandes rouges", "Fromages"],
    sommelierNote: "Carafer une heure.",
    ...overrides,
  }
}

test("identify : extraction Vision, règles déterministes, cache partagé et fiche bouteille", async () => {
  let enrichCalls = 0
  const app = await setup({
    lookupBarcode: async (ean) => ({
      found: true,
      ean,
      suggestions: { name: "Château Test", producer: "Domaine Test", originHint: "France", packagingHint: "75 cl" },
      source: "Open Food Facts",
    }),
    extractLabel: async () => ({
      winery: "Domaine Test",
      name: "Château Test",
      appellation: "Bordeaux",
      vintage: 2019,
      color: "RED",
      alcoholByVolume: 13.5,
    }),
    enrichWine: async (input) => {
      enrichCalls += 1
      assert.equal(input.currentYear, new Date().getFullYear())
      return enrichmentPayload()
    },
  })
  try {
    const settings = await request(app.baseUrl, app.token, "/settings", {
      method: "PUT",
      body: JSON.stringify({ cellarTempC: 10 }),
    })
    assert.equal(settings.status, 200)
    assert.equal((await settings.json() as { cellarTempC: number }).cellarTempC, 10)

    const image = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#ffffff" } }).png().toBuffer()
    const extractForm = new FormData()
    extractForm.set("photo", new Blob([image], { type: "image/png" }), "label.png")
    extractForm.set("extractOnly", "true")
    const extracted = await request(app.baseUrl, app.token, "/wines/identify", { method: "POST", body: extractForm })
    assert.equal(extracted.status, 200)
    const extractPayload = await extracted.json() as { identified: { name: string; vintage: number; color: string }; catalog: null }
    assert.equal(extractPayload.identified.name, "Château Test")
    assert.equal(extractPayload.identified.vintage, 2019)
    assert.equal(extractPayload.catalog, null)
    assert.equal(enrichCalls, 0)

    const first = await request(app.baseUrl, app.token, "/wines/identify", {
      method: "POST",
      body: JSON.stringify({
        barcode: "4006381333931",
        vintage: 2019,
        name: "Château Test",
        winery: "Domaine Test",
        appellation: "Bordeaux",
        color: "RED",
      }),
    })
    assert.equal(first.status, 200)
    const firstPayload = await first.json() as {
      cached: boolean
      aiUsed: boolean
      catalog: { id: number; drinkUntilYear: number; peakStartYear: number; peakEndYear: number; servingTempC: number; preparationAdvice: { cellarExitMinutes: number }; cellarStatus: { code: string } }
    }
    assert.equal(firstPayload.cached, false)
    assert.equal(firstPayload.aiUsed, true)
    assert.equal(enrichCalls, 1)
    // Bordeaux structuré : plafonné à millésime + 15 puis +1 pour la cave à 10 °C.
    assert.equal(firstPayload.catalog.drinkUntilYear, 2035)
    assert.ok(firstPayload.catalog.peakStartYear <= firstPayload.catalog.peakEndYear)
    assert.equal(firstPayload.catalog.preparationAdvice.cellarExitMinutes, 90)

    const second = await request(app.baseUrl, app.token, "/wines/identify", {
      method: "POST",
      body: JSON.stringify({
        barcode: "4006381333931",
        vintage: 2019,
        name: "Château Test",
        winery: "Domaine Test",
        appellation: "Bordeaux",
        color: "RED",
      }),
    })
    const secondPayload = await second.json() as { cached: boolean; catalog: { id: number } }
    assert.equal(secondPayload.cached, true)
    assert.equal(secondPayload.catalog.id, firstPayload.catalog.id)
    assert.equal(enrichCalls, 1)

    const created = await request(app.baseUrl, app.token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Château Test",
        domaine: "Domaine Test",
        producer: "Domaine Test",
        appellation: "Bordeaux",
        region: "Bordeaux",
        country: "France",
        color: "red",
        wineType: "still",
        vintageYear: 2019,
        barcodeEan: "4006381333931",
        drinkFromYear: 2024,
        drinkToYear: 2035,
        catalogId: firstPayload.catalog.id,
        peakStartYear: firstPayload.catalog.peakStartYear,
        peakEndYear: firstPayload.catalog.peakEndYear,
        servingTempC: 16,
        decantingMinutes: 60,
        foodPairings: ["Viandes rouges"],
        sommelierNote: "Carafer une heure.",
        alcoholByVolume: 13.5,
        grapes: ["Merlot"],
      }),
    })
    assert.equal(created.status, 201)
    const bottle = await created.json() as {
      id: number
      catalogId: number
      peakStartYear: number
      preparationAdvice: { cellarExitMinutes: number }
      cellarStatus: { code: string; label: string }
    }
    assert.equal(bottle.catalogId, firstPayload.catalog.id)
    assert.equal(bottle.preparationAdvice.cellarExitMinutes, 90)
    assert.match(bottle.cellarStatus.label, /apogée|Prêt|garde|boire/i)

    const detail = await request(app.baseUrl, app.token, `/bottles/${bottle.id}`)
    const detailPayload = await detail.json() as { foodPairings: string[]; sommelierNote: string; preparationAdvice: { totalLeadMinutes: number } }
    assert.deepEqual(detailPayload.foodPairings, ["Viandes rouges"])
    assert.equal(detailPayload.sommelierNote, "Carafer une heure.")
    assert.equal(detailPayload.preparationAdvice.totalLeadMinutes, 150)
  } finally {
    await app.close()
  }
})

test("identify : ré-enrichit une fiche fallback dès que l'IA redevient disponible", async () => {
  let calls = 0
  const app = await setup({
    enrichWine: async () => {
      calls += 1
      if (calls === 1) throw new Error("panne IA passagère")
      return enrichmentPayload()
    },
  })
  try {
    const body = JSON.stringify({
      query: "Château Test",
      winery: "Domaine Test",
      appellation: "Bordeaux",
      color: "RED",
      vintage: 2019,
    })
    const first = await request(app.baseUrl, app.token, "/wines/identify", { method: "POST", body })
    assert.equal(first.status, 200)
    const firstPayload = await first.json() as { fallback: boolean; aiUsed: boolean; catalog: { id: number } }
    assert.equal(firstPayload.fallback, true)
    assert.equal(firstPayload.aiUsed, false)
    assert.equal(app.db.get("SELECT source FROM wine_catalog WHERE id = ?", [firstPayload.catalog.id])?.source, "fallback")

    const second = await request(app.baseUrl, app.token, "/wines/identify", { method: "POST", body })
    assert.equal(second.status, 200)
    const secondPayload = await second.json() as { fallback: boolean; aiUsed: boolean; cached: boolean; catalog: { id: number } }
    assert.equal(calls, 2)
    assert.equal(secondPayload.fallback, false)
    assert.equal(secondPayload.aiUsed, true)
    assert.equal(app.db.get("SELECT source FROM wine_catalog WHERE id = ?", [firstPayload.catalog.id])?.source, "ai")
  } finally {
    await app.close()
  }
})

test("identify : pays et région viennent de la Vision, la saisie manuelle garde priorité", async () => {
  const app = await setup({
    extractLabel: async () => ({
      winery: "Domaine Test",
      name: "Château Test",
      appellation: "Bordeaux",
      region: "Bordeaux",
      country: "France",
      vintage: 2019,
      color: "RED",
      alcoholByVolume: 13.5,
    }),
    enrichWine: async (input) => enrichmentPayload({
      region: input.identification.region || "Région IA",
      country: input.identification.country || "Pays IA",
    }),
  })
  try {
    const image = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#ffffff" } }).png().toBuffer()
    const extractForm = new FormData()
    extractForm.set("photo", new Blob([image], { type: "image/png" }), "label.png")
    extractForm.set("extractOnly", "true")
    const extracted = await fetch(`${app.baseUrl}/wines/identify`, {
      method: "POST",
      headers: { Authorization: `Bearer ${app.token}` },
      body: extractForm,
    })
    assert.equal(extracted.status, 200)
    const extractPayload = await extracted.json() as { identified: { region: string; country: string } }
    assert.equal(extractPayload.identified.region, "Bordeaux")
    assert.equal(extractPayload.identified.country, "France")

    const manual = await request(app.baseUrl, app.token, "/wines/identify", {
      method: "POST",
      body: JSON.stringify({
        name: "Château Test",
        winery: "Domaine Test",
        appellation: "Bordeaux",
        region: "Bourgogne",
        country: "Italie",
        color: "RED",
        vintage: 2019,
      }),
    })
    assert.equal(manual.status, 200)
    const manualPayload = await manual.json() as { identified: { region: string; country: string }; catalog: { region: string; country: string } }
    assert.equal(manualPayload.identified.region, "Bourgogne")
    assert.equal(manualPayload.identified.country, "Italie")
    assert.equal(manualPayload.catalog.region, "Bourgogne")
    assert.equal(manualPayload.catalog.country, "Italie")
  } finally {
    await app.close()
  }
})

test("identify : fallback déterministe si l'IA est indisponible", async () => {
  const app = await setup({
    enrichWine: async () => { throw new Error("panne IA") },
  })
  try {
    const response = await request(app.baseUrl, app.token, "/wines/identify", {
      method: "POST",
      body: JSON.stringify({ query: "Champagne Brut Sans Année", vintage: null, color: "SPARKLING" }),
    })
    assert.equal(response.status, 200)
    const payload = await response.json() as { fallback: boolean; aiUsed: boolean; catalog: { drinkUntilYear: number } }
    assert.equal(payload.fallback, true)
    assert.equal(payload.aiUsed, false)
    assert.equal(payload.catalog.drinkUntilYear, new Date().getFullYear() + 3)
  } finally {
    await app.close()
  }
})
