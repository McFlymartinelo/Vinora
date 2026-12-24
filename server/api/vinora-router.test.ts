import assert from "node:assert/strict"
import express from "express"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import sharp from "sharp"
import { createAuthService } from "../../src/aura/auth/server/index.mjs"
import { openDatabase } from "../db/migrations.js"
import type { WineCatalogDetails, WineCandidate } from "../integrations/grapeminds.js"
import type { OpenFoodFactsSuggestion } from "../integrations/open-food-facts.js"
import { VisualModelUnavailableError, type ImageEmbedder } from "../integrations/visual-embedder.js"
import type { VisionLabelExtraction, WineEnrichmentRequest } from "../integrations/wine-ai.js"
import { createVinoraRouter } from "./vinora-router.js"

async function setup(
  lookupBarcode?: (ean: string) => Promise<OpenFoodFactsSuggestion>,
  mediaDirectory?: string,
  catalog?: {
    searchWineCatalog?: (query: string) => Promise<WineCandidate[]>
    getWineCatalogDetails?: (wineId: number, vintageYear: number | null) => Promise<WineCatalogDetails>
  },
  visualEmbedder?: ImageEmbedder,
  options?: {
    extractLabel?: (image: Buffer, mimeType: string) => Promise<VisionLabelExtraction>
    enrichWine?: (input: WineEnrichmentRequest) => Promise<unknown>
  },
) {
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
    lookupBarcode,
    mediaDirectory,
    searchWineCatalog: catalog?.searchWineCatalog,
    getWineCatalogDetails: catalog?.getWineCatalogDetails,
    visualEmbedder,
    extractLabel: options?.extractLabel,
    enrichWine: options?.enrichWine,
  }))
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const details = error && typeof error === "object" ? error as { status?: number; code?: string; message?: string } : {}
    const status = details.status ?? 500
    res.status(status).json({ error: status === 500 ? "Erreur serveur." : details.message, code: details.code ?? (status === 500 ? "server_error" : "request_error") })
  })
  const server = app.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Échec du démarrage du serveur de test")
  const baseUrl = `http://127.0.0.1:${address.port}/api`
  const tokenFor = async (email: string) => {
    const result = await auth.register({ email, password: "TastingPassword!234", code: registrationCode })
    const issued = result as { session?: { token: string } }
    if (!issued.session) throw new Error("Le compte de test n'a pas reçu de session.")
    return issued.session.token
  }
  const close = async () => {
    server.close()
    await once(server, "close")
    db.close()
  }
  return { db, auth, baseUrl, tokenFor, close }
}

async function request(baseUrl: string, token: string, path: string, init: RequestInit = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      Authorization: `Bearer ${token}`,
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    },
  })
}

test("crée une référence et un achat initial séparés et retourne les positions de stock", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("inventory@example.test")
    const locationResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Casier 1", kind: "rack" }),
    })
    assert.equal(locationResponse.status, 201)
    const { location } = await locationResponse.json() as { location: { id: number } }

    const bottleResponse = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Clos des Tests",
        domaine: "Domaine Exemple",
        color: "red",
        wineType: "still",
        vintageYear: 2020,
        drinkFromYear: 2025,
        drinkToYear: 2032,
        grapes: ["Merlot", "Cabernet Franc"],
        openingPurchase: {
          purchasedOn: "2026-04-10",
          supplier: "Caviste du quartier",
          quantity: 3,
          unitPriceCents: 1590,
          locationId: location.id,
        },
      }),
    })
    assert.equal(bottleResponse.status, 201)
    const bottle = await bottleResponse.json() as { id: number; quantityAvailable: number; grapes: Array<{ name: string }>; positions: Array<{ id: number }>; purchaseHistory: Array<{ quantityReceived: number }> }
    assert.equal(bottle.quantityAvailable, 3)
    assert.deepEqual(bottle.grapes.map((grape) => grape.name), ["Cabernet Franc", "Merlot"])
    assert.equal(bottle.positions.length, 1)
    assert.equal(bottle.purchaseHistory.length, 1)
    assert.equal(bottle.purchaseHistory[0]?.quantityReceived, 3)

    const listed = await request(app.baseUrl, token, "/bottles?in_stock=true&color=red")
    assert.equal(listed.status, 200)
    assert.equal((await listed.json() as { data: unknown[] }).data.length, 1)
  } finally {
    await app.close()
  }
})

test("la création de référence est idempotente quand une clé est fournie", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("shopping-idempotency@example.test")
    const key = "shopping-scan-test-000000000001"
    const body = JSON.stringify({
      name: "Vin de rayon",
      color: "other",
      wineType: "still",
      drinkFromYear: 2026,
      drinkToYear: 2031,
      barcodeEan: "4006381333931",
    })
    const headers = { "Idempotency-Key": key }
    const first = await request(app.baseUrl, token, "/bottles", { method: "POST", body, headers })
    assert.equal(first.status, 201)
    const created = await first.json() as { id: number }

    const replay = await request(app.baseUrl, token, "/bottles", { method: "POST", body, headers })
    assert.equal(replay.status, 200)
    assert.equal((await replay.json() as { id: number }).id, created.id)

    const listed = await request(app.baseUrl, token, "/bottles")
    assert.equal((await listed.json() as { data: unknown[] }).data.length, 1)

    const changed = JSON.stringify({ ...JSON.parse(body), name: "Autre vin" })
    const conflict = await request(app.baseUrl, token, "/bottles", { method: "POST", body: changed, headers })
    assert.equal(conflict.status, 409)
  } finally {
    await app.close()
  }
})

test("le mode courses détecte un EAN déjà en cave et refuse le doublon", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("shopping-duplicate@example.test")
    const ean = "4006381333931"
    const created = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Vin déjà acheté",
        color: "red",
        wineType: "still",
        drinkFromYear: 2026,
        drinkToYear: 2031,
        barcodeEan: ean,
      }),
    })
    assert.equal(created.status, 201)
    const { id } = await created.json() as { id: number }

    const known = await request(app.baseUrl, token, `/bottles/by-ean/${ean}`)
    assert.equal(known.status, 200)
    const knownBody = await known.json() as { found: boolean; wine: { id: number; name: string; archived: boolean } | null }
    assert.equal(knownBody.found, true)
    assert.equal(knownBody.wine?.id, id)
    assert.equal(knownBody.wine?.archived, false)

    const unknown = await request(app.baseUrl, token, "/bottles/by-ean/1234567890128")
    assert.equal((await unknown.json() as { found: boolean }).found, false)

    const invalid = await request(app.baseUrl, token, "/bottles/by-ean/1234567890123")
    assert.equal(invalid.status, 400)

    const duplicate = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Même EAN",
        color: "white",
        wineType: "still",
        drinkFromYear: 2026,
        drinkToYear: 2031,
        barcodeEan: ean,
      }),
    })
    assert.equal(duplicate.status, 409)
    assert.equal(((await duplicate.json()) as { code?: string }).code, "duplicate_ean")
  } finally {
    await app.close()
  }
})

test("accepte la catégorie champagne et refuse un type inconnu", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("champagne@example.test")
    const locationResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Cave", kind: "cellar" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const response = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Champagne de test",
        color: "white",
        wineType: "champagne",
        drinkFromYear: 2025,
        drinkToYear: 2032,
        openingPurchase: { purchasedOn: "2026-04-10", quantity: 1, locationId: location.id },
      }),
    })
    assert.equal(response.status, 201)
    const created = await response.json() as { wineType: string }
    assert.equal(created.wineType, "champagne")

    const invalid = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Type inconnu",
        color: "white",
        wineType: "bogus",
        drinkFromYear: 2025,
        drinkToYear: 2032,
      }),
    })
    assert.equal(invalid.status, 400)
  } finally {
    await app.close()
  }
})

test("dégustation décrémente le stock atomiquement et rejoue une clé sans double consommation", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("tasting@example.test")
    const locationResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Cave", kind: "cellar" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const createResponse = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Pinot Test",
        color: "red",
        wineType: "still",
        vintageYear: 2019,
        drinkFromYear: 2024,
        drinkToYear: 2030,
        openingPurchase: { purchasedOn: "2026-01-02", quantity: 2, locationId: location.id },
      }),
    })
    const bottle = await createResponse.json() as { id: number; positions: Array<{ id: number }> }
    const body = JSON.stringify({
      wineId: bottle.id,
      stockPositionId: bottle.positions[0]!.id,
      quantityConsumed: 1,
      ratingTenths: 85,
      comment: "Test réussi",
      pairing: "Fromages",
    })
    const headers = { "Idempotency-Key": "tasting-request-0001" }
    const first = await request(app.baseUrl, token, "/tastings", { method: "POST", headers, body })
    assert.equal(first.status, 201)
    const firstBody = await first.json() as { tasting: { ratingTenths: number }; stockRemaining: number }
    assert.equal(firstBody.tasting.ratingTenths, 85)
    assert.equal(firstBody.stockRemaining, 1)

    const retry = await request(app.baseUrl, token, "/tastings", { method: "POST", headers, body })
    assert.equal(retry.status, 200)
    assert.deepEqual(await retry.json(), firstBody)
    assert.equal(app.db.get("SELECT quantity_on_hand FROM stock_positions WHERE id = ?", [bottle.positions[0]!.id])?.quantity_on_hand, 1)
    assert.equal(app.db.get("SELECT count(*) AS count FROM tastings")?.count, 1)
    assert.equal(app.db.get("SELECT count(*) AS count FROM stock_movements WHERE movement_type = 'consume'")?.count, 1)
  } finally {
    await app.close()
  }
})

test("refuse le stock insuffisant sans créer de dégustation ni mouvement partiel", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("empty-stock@example.test")
    const now = new Date().toISOString()
    const wineId = app.db.run(
      `INSERT INTO wines (user_id, name, color, wine_type, drink_from_year, drink_to_year, created_at, updated_at)
       VALUES (1, 'Vin épuisé', 'white', 'still', 2025, 2030, ?, ?)`,
      [now, now],
    ).lastInsertRowid
    const locationId = app.db.run(
      "INSERT INTO locations (user_id, name, kind, created_at, updated_at) VALUES (1, 'Étagère vide', 'shelf', ?, ?)",
      [now, now],
    ).lastInsertRowid
    const purchaseId = app.db.run(
      "INSERT INTO purchases (user_id, purchased_on, created_at) VALUES (1, '2026-06-01', ?)",
      [now],
    ).lastInsertRowid
    const lineId = app.db.run(
      "INSERT INTO purchase_lines (user_id, purchase_id, wine_id, quantity_received, created_at) VALUES (1, ?, ?, 1, ?)",
      [purchaseId, wineId, now],
    ).lastInsertRowid
    const positionId = app.db.run(
      `INSERT INTO stock_positions (user_id, purchase_line_id, wine_id, location_id, quantity_on_hand, created_at, updated_at)
       VALUES (1, ?, ?, ?, 0, ?, ?)`,
      [lineId, wineId, locationId, now, now],
    ).lastInsertRowid

    const response = await request(app.baseUrl, token, "/tastings", {
      method: "POST",
      headers: { "Idempotency-Key": "tasting-empty-0001" },
      body: JSON.stringify({ wineId, stockPositionId: positionId, quantityConsumed: 1 }),
    })
    assert.equal(response.status, 409)
    assert.equal((await response.json() as { code: string }).code, "insufficient_stock")
    assert.equal(app.db.get("SELECT count(*) AS count FROM tastings")?.count, 0)
    assert.equal(app.db.get("SELECT count(*) AS count FROM stock_movements WHERE movement_type = 'consume'")?.count, 0)
  } finally {
    await app.close()
  }
})

test("les identifiants d’un autre propriétaire restent invisibles", async () => {
  const app = await setup()
  try {
    const ownerToken = await app.tokenFor("owner-api@example.test")
    const otherToken = await app.tokenFor("other-api@example.test")
    const created = await request(app.baseUrl, ownerToken, "/bottles", {
      method: "POST",
      body: JSON.stringify({ name: "Privé", color: "other", wineType: "still", drinkFromYear: 2025, drinkToYear: 2030 }),
    })
    const bottle = await created.json() as { id: number }
    const response = await request(app.baseUrl, otherToken, `/bottles/${bottle.id}`)
    assert.equal(response.status, 404)
    assert.equal((await response.json() as { code: string }).code, "not_found")
  } finally {
    await app.close()
  }
})

test("pagination par curseur et filtre de maturité restent déterministes", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("filters@example.test")
    const currentYear = new Date().getFullYear()
    for (const [name, drinkFromYear] of [["Bordeaux", currentYear - 1], ["Chianti", currentYear - 1], ["Merlot", currentYear + 2]] as const) {
      const response = await request(app.baseUrl, token, "/bottles", {
        method: "POST",
        body: JSON.stringify({
          name,
          color: "red",
          wineType: "still",
          drinkFromYear,
          drinkToYear: currentYear + 6,
        }),
      })
      assert.equal(response.status, 201)
    }

    const firstPageResponse = await request(app.baseUrl, token, "/bottles?sort=name&limit=1")
    const firstPage = await firstPageResponse.json() as { data: Array<{ name: string }>; page: { hasMore: boolean; nextCursor: string } }
    assert.equal(firstPage.data[0]?.name, "Bordeaux")
    assert.equal(firstPage.page.hasMore, true)
    const nextPageResponse = await request(app.baseUrl, token, `/bottles?sort=name&limit=1&cursor=${encodeURIComponent(firstPage.page.nextCursor)}`)
    const nextPage = await nextPageResponse.json() as { data: Array<{ name: string }> }
    assert.equal(nextPage.data[0]?.name, "Chianti")

    const tooYoungResponse = await request(app.baseUrl, token, "/bottles?drink_status=too_young")
    const tooYoung = await tooYoungResponse.json() as { data: Array<{ name: string; drinkStatus: string }> }
    assert.deepEqual(tooYoung.data.map((item) => [item.name, item.drinkStatus]), [["Merlot", "too_young"]])
  } finally {
    await app.close()
  }
})

test("la dernière année de garde est « à boire vite » dans la liste et sur la fiche", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("urgent@example.test")
    const currentYear = new Date().getFullYear()
    const created = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Dernière année",
        color: "rose",
        wineType: "still",
        drinkFromYear: currentYear - 3,
        drinkToYear: currentYear,
      }),
    })
    assert.equal(created.status, 201)
    const { id } = await created.json() as { id: number }

    const list = await request(app.baseUrl, token, "/bottles")
    const listed = await list.json() as { data: Array<{ id: number; drinkStatus: string }> }
    assert.equal(listed.data.find((item) => item.id === id)?.drinkStatus, "overdue")

    const urgent = await request(app.baseUrl, token, "/bottles?drink_status=overdue")
    const urgentData = await urgent.json() as { data: Array<{ id: number }> }
    assert.ok(urgentData.data.some((item) => item.id === id))

    const soon = await request(app.baseUrl, token, "/bottles?drink_status=soon")
    const soonData = await soon.json() as { data: Array<{ id: number }> }
    assert.ok(!soonData.data.some((item) => item.id === id))

    const detail = await request(app.baseUrl, token, `/bottles/${id}`)
    const bottle = await detail.json() as { drinkStatus: string; cellarStatus: { label: string } }
    assert.equal(bottle.drinkStatus, "overdue")
    assert.equal(bottle.cellarStatus.label, "À boire vite")
  } finally {
    await app.close()
  }
})

test("valide les EAN et rejette les champs inattendus côté serveur", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("validation@example.test")
    const response = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "EAN invalide",
        color: "red",
        wineType: "still",
        drinkFromYear: 2025,
        drinkToYear: 2030,
        barcodeEan: "4006381333932",
        userId: 999,
      }),
    })
    assert.equal(response.status, 400)
    assert.equal((await response.json() as { code: string }).code, "validation_error")
    assert.equal(app.db.get("SELECT count(*) AS count FROM wines")?.count, 0)
  } finally {
    await app.close()
  }
})

test("dashboard agrège le stock et sépare les fenêtres de garde depuis SQLite", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("dashboard@example.test")
    const locationResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Cave principale", kind: "cellar" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const currentYear = new Date().getFullYear()
    const bottles = [
      { name: "Prêt", from: currentYear - 1, to: currentYear + 4, qty: 3, price: 2000 },
      { name: "Bientôt", from: currentYear - 1, to: currentYear + 1, qty: 1, price: 1000 },
      { name: "Trop jeune", from: currentYear + 3, to: currentYear + 7, qty: 2, price: 1200 },
      { name: "Dernière année", from: currentYear - 3, to: currentYear, qty: 4, price: 0 },
    ]
    for (const bottle of bottles) {
      const response = await request(app.baseUrl, token, "/bottles", {
        method: "POST",
        body: JSON.stringify({
          name: bottle.name,
          color: "red",
          wineType: "still",
          drinkFromYear: bottle.from,
          drinkToYear: bottle.to,
          openingPurchase: {
            purchasedOn: `${currentYear}-01-01`,
            quantity: bottle.qty,
            unitPriceCents: bottle.price,
            locationId: location.id,
          },
        }),
      })
      assert.equal(response.status, 201)
    }

    const response = await request(app.baseUrl, token, "/dashboard")
    assert.equal(response.status, 200)
    const dashboard = await response.json() as {
      summary: { referenceCount: number; bottlesCount: number; purchaseValueCents: number; matureBottles: number; soonBottles: number; youngBottles: number; overdueBottles: number }
      drinkNow: Array<{ name: string }>
      watch: Array<{ name: string }>
      tooYoung: Array<{ name: string }>
      allBottles: Array<{ name: string; drinkStatus: string }>
    }
    assert.equal(dashboard.summary.referenceCount, 4)
    assert.equal(dashboard.summary.bottlesCount, 10)
    assert.equal(dashboard.summary.purchaseValueCents, 9400)
    assert.equal(dashboard.summary.matureBottles, 3)
    assert.equal(dashboard.summary.soonBottles, 1)
    assert.equal(dashboard.summary.youngBottles, 2)
    assert.equal(dashboard.summary.overdueBottles, 4)
    // L’accueil et « Ma cave » doivent annoncer les mêmes chiffres.
    const cellar = await (await request(app.baseUrl, token, "/bottles-summary")).json() as {
      data: { byStatus: Record<string, { bottles: number }> }
    }
    assert.equal(cellar.data.byStatus.overdue?.bottles, dashboard.summary.overdueBottles)
    assert.equal(cellar.data.byStatus.soon?.bottles, dashboard.summary.soonBottles)
    assert.deepEqual(dashboard.drinkNow.map((item) => item.name), ["Prêt"])
    assert.deepEqual(dashboard.watch.map((item) => item.name), ["Bientôt"])
    assert.deepEqual(dashboard.tooYoung.map((item) => item.name), ["Trop jeune"])
    assert.deepEqual(dashboard.allBottles.map((item) => [item.name, item.drinkStatus]), [
      ["Bientôt", "soon"],
      ["Prêt", "mature"],
      ["Trop jeune", "too_young"],
      ["Dernière année", "overdue"],
    ])
  } finally {
    await app.close()
  }
})

test("modifie une fiche sans réécrire les achats et archive même avec du stock", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("edit-bottle@example.test")
    const locationResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Casier à vins", kind: "rack" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const createResponse = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Nom provisoire",
        color: "white",
        wineType: "still",
        drinkFromYear: 2025,
        drinkToYear: 2030,
        openingPurchase: { purchasedOn: "2026-03-01", quantity: 2, unitPriceCents: 2500, locationId: location.id },
      }),
    })
    const bottle = await createResponse.json() as { id: number }
    const update = await request(app.baseUrl, token, `/bottles/${bottle.id}`, {
      method: "PUT",
      body: JSON.stringify({ name: "Nom corrigé", grapes: ["Chardonnay"] }),
    })
    assert.equal(update.status, 200)
    const updated = await update.json() as { name: string; quantityAvailable: number; grapes: Array<{ name: string }>; purchaseHistory: Array<{ unitPriceCents: number }> }
    assert.equal(updated.name, "Nom corrigé")
    assert.equal(updated.quantityAvailable, 2)
    assert.equal(updated.grapes[0]?.name, "Chardonnay")
    assert.equal(updated.purchaseHistory[0]?.unitPriceCents, 2500)

    const archive = await request(app.baseUrl, token, `/bottles/${bottle.id}`, { method: "DELETE" })
    assert.equal(archive.status, 204)
    assert.ok(app.db.get("SELECT archived_at FROM wines WHERE id = ?", [bottle.id])?.archived_at)
    const remaining = app.db.get("SELECT COALESCE(sum(quantity_on_hand), 0) AS quantity FROM stock_positions WHERE wine_id = ?", [bottle.id]) as { quantity: number }
    assert.equal(remaining.quantity, 0)
    const archivedMovements = app.db.get("SELECT count(*) AS count FROM stock_movements WHERE wine_id = ? AND reason = ?", [bottle.id, "Archivage de la référence"]) as { count: number }
    assert.equal(archivedMovements.count, 1)
  } finally {
    await app.close()
  }
})

test("sort une quantité de la cave en tracant le mouvement sans supprimer la référence", async () => {
  const app = await setup()
  try {
    const owner = await app.tokenFor("exit-owner@example.test")
    const other = await app.tokenFor("exit-other@example.test")
    const locationResponse = await request(app.baseUrl, owner, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Casier sortie", kind: "rack" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const created = await request(app.baseUrl, owner, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Sortie de test",
        color: "red",
        wineType: "still",
        drinkFromYear: 2025,
        drinkToYear: 2030,
        openingPurchase: { purchasedOn: "2026-02-01", quantity: 3, unitPriceCents: 1200, locationId: location.id },
      }),
    })
    const bottle = await created.json() as { id: number }

    const exit = await request(app.baseUrl, owner, `/bottles/${bottle.id}/exit`, {
      method: "POST",
      headers: { "Idempotency-Key": "bottle-exit-test-0001" },
      body: JSON.stringify({ quantity: 2, reason: "gifted", note: "Cadeau" }),
    })
    assert.equal(exit.status, 201)
    const body = await exit.json() as { quantityRemoved: number; quantityAvailable: number }
    assert.equal(body.quantityRemoved, 2)
    assert.equal(body.quantityAvailable, 1)

    const detailResponse = await request(app.baseUrl, owner, `/bottles/${bottle.id}`)
    const detail = await detailResponse.json() as { quantityAvailable: number; movements: Array<{ type: string; quantityDelta: number; reason: string | null }> }
    assert.equal(detail.quantityAvailable, 1)
    assert.equal(detail.movements[0]?.type, "adjustment")
    assert.equal(detail.movements[0]?.quantityDelta, -2)
    assert.ok(detail.movements[0]?.reason?.includes("Offerte"))
    assert.ok(detail.movements[0]?.reason?.includes("Cadeau"))

    const replay = await request(app.baseUrl, owner, `/bottles/${bottle.id}/exit`, {
      method: "POST",
      headers: { "Idempotency-Key": "bottle-exit-test-0001" },
      body: JSON.stringify({ quantity: 2, reason: "gifted", note: "Cadeau" }),
    })
    assert.equal(replay.status, 200)
    const afterReplay = await request(app.baseUrl, owner, `/bottles/${bottle.id}`)
    assert.equal((await afterReplay.json() as { quantityAvailable: number }).quantityAvailable, 1)

    const tooMany = await request(app.baseUrl, owner, `/bottles/${bottle.id}/exit`, {
      method: "POST",
      headers: { "Idempotency-Key": "bottle-exit-test-0002" },
      body: JSON.stringify({ quantity: 2, reason: "drunk" }),
    })
    assert.equal(tooMany.status, 409)

    const forbidden = await request(app.baseUrl, other, `/bottles/${bottle.id}/exit`, {
      method: "POST",
      headers: { "Idempotency-Key": "bottle-exit-test-0003" },
      body: JSON.stringify({ quantity: 1, reason: "drunk" }),
    })
    assert.equal(forbidden.status, 404)
  } finally {
    await app.close()
  }
})

test("corrige le prix du dernier achat lors de la modification d’une référence", async () => {
  const app = await setup()
  try {
    const owner = await app.tokenFor("price-edit-owner@example.test")
    const other = await app.tokenFor("price-edit-other@example.test")
    const locationResponse = await request(app.baseUrl, owner, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Casier prix", kind: "rack" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const created = await request(app.baseUrl, owner, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Prix à corriger",
        color: "red",
        wineType: "still",
        drinkFromYear: 2025,
        drinkToYear: 2030,
        openingPurchase: { purchasedOn: "2026-01-01", quantity: 2, unitPriceCents: 1500, locationId: location.id },
      }),
    })
    const bottle = await created.json() as { id: number }

    const secondPurchase = await request(app.baseUrl, owner, "/purchases", {
      method: "POST",
      headers: { "Idempotency-Key": "price-edit-second-purchase" },
      body: JSON.stringify({
        purchasedOn: "2026-05-01",
        lines: [{ wineId: bottle.id, quantity: 1, unitPriceCents: 2200, locationId: location.id }],
      }),
    })
    assert.equal(secondPurchase.status, 201)

    const update = await request(app.baseUrl, owner, `/bottles/${bottle.id}`, {
      method: "PUT",
      body: JSON.stringify({ unitPriceCents: 1875 }),
    })
    assert.equal(update.status, 200)
    const updated = await update.json() as { purchaseHistory: Array<{ unitPriceCents: number | null; quantityReceived: number }> }
    assert.equal(updated.purchaseHistory[0]?.unitPriceCents, 1875)
    assert.equal(updated.purchaseHistory[0]?.quantityReceived, 1)
    assert.equal(updated.purchaseHistory[1]?.unitPriceCents, 1500)

    const invalid = await request(app.baseUrl, owner, `/bottles/${bottle.id}`, {
      method: "PUT",
      body: JSON.stringify({ unitPriceCents: -1 }),
    })
    assert.equal(invalid.status, 400)

    const forbidden = await request(app.baseUrl, other, `/bottles/${bottle.id}`, {
      method: "PUT",
      body: JSON.stringify({ unitPriceCents: 1 }),
    })
    assert.equal(forbidden.status, 404)

    const cleared = await request(app.baseUrl, owner, `/bottles/${bottle.id}`, {
      method: "PUT",
      body: JSON.stringify({ unitPriceCents: null }),
    })
    assert.equal(cleared.status, 200)
    const clearedBody = await cleared.json() as { purchaseHistory: Array<{ unitPriceCents: number | null }> }
    assert.equal(clearedBody.purchaseHistory[0]?.unitPriceCents, null)
    assert.equal(clearedBody.purchaseHistory[1]?.unitPriceCents, 1500)
  } finally {
    await app.close()
  }
})

test("archive logiquement une référence sans stock et garde sa ligne en base", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("archive@example.test")
    const created = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({ name: "À archiver", color: "other", wineType: "still", drinkFromYear: 2025, drinkToYear: 2030 }),
    })
    const bottle = await created.json() as { id: number }
    const archived = await request(app.baseUrl, token, `/bottles/${bottle.id}`, { method: "DELETE" })
    assert.equal(archived.status, 204)
    assert.ok(app.db.get("SELECT archived_at FROM wines WHERE id = ?", [bottle.id])?.archived_at)
    const hidden = await request(app.baseUrl, token, `/bottles/${bottle.id}`)
    assert.equal(hidden.status, 404)
  } finally {
    await app.close()
  }
})

test("recherche un EAN via le service catalogue sans enregistrer automatiquement la référence", async () => {
  const queried: string[] = []
  const app = await setup(async (ean) => {
    queried.push(ean)
    return {
      found: true,
      ean,
      suggestions: { name: "Domaine suggéré", producer: "Producteur suggéré", originHint: "France", packagingHint: "750 ml" },
      source: "Open Food Facts",
    }
  })
  try {
    const token = await app.tokenFor("scanner@example.test")
    const response = await request(app.baseUrl, token, "/catalog/barcode-lookup", {
      method: "POST",
      body: JSON.stringify({ ean: "4006381333931" }),
    })
    assert.equal(response.status, 200)
    assert.equal((await response.json() as { suggestions: { name: string } }).suggestions.name, "Domaine suggéré")
    assert.deepEqual(queried, ["4006381333931"])
    assert.equal(app.db.get("SELECT count(*) AS count FROM wines")?.count, 0)

    const invalid = await request(app.baseUrl, token, "/catalog/barcode-lookup", {
      method: "POST",
      body: JSON.stringify({ ean: "4006381333932" }),
    })
    assert.equal(invalid.status, 400)
    assert.deepEqual(queried, ["4006381333931"])
  } finally {
    await app.close()
  }
})

test("l’ajout d’un achat est idempotent et ne réceptionne pas deux fois le stock", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("purchase-retry@example.test")
    const locationResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Casier achats", kind: "rack" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const bottleResponse = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({ name: "Achat répété", color: "red", wineType: "still", drinkFromYear: 2025, drinkToYear: 2030 }),
    })
    const bottle = await bottleResponse.json() as { id: number }
    const body = JSON.stringify({
      purchasedOn: "2026-03-20",
      supplier: "Caviste",
      lines: [{ wineId: bottle.id, quantity: 2, unitPriceCents: 2200, locationId: location.id }],
    })
    const headers = { "Idempotency-Key": "purchase-retry-0001" }
    const first = await request(app.baseUrl, token, "/purchases", { method: "POST", headers, body })
    assert.equal(first.status, 201)
    const firstResult = await first.json()
    const retry = await request(app.baseUrl, token, "/purchases", { method: "POST", headers, body })
    assert.equal(retry.status, 200)
    assert.deepEqual(await retry.json(), firstResult)
    assert.equal(app.db.get("SELECT count(*) AS count FROM purchases")?.count, 1)
    assert.equal(app.db.get("SELECT sum(quantity_on_hand) AS quantity FROM stock_positions")?.quantity, 2)

    const conflict = await request(app.baseUrl, token, "/purchases", {
      method: "POST",
      headers,
      body: JSON.stringify({ purchasedOn: "2026-03-20", lines: [{ wineId: bottle.id, quantity: 3, locationId: location.id }] }),
    })
    assert.equal(conflict.status, 409)
    assert.equal((await conflict.json() as { code: string }).code, "idempotency_conflict")
  } finally {
    await app.close()
  }
})

test("transfère un lot atomiquement sans changer le stock total et rejoue sans doublon", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("transfer@example.test")
    const locationAResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Casier source", kind: "rack" }),
    })
    const locationBResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Casier destination", kind: "rack" }),
    })
    const { location: source } = await locationAResponse.json() as { location: { id: number } }
    const { location: destination } = await locationBResponse.json() as { location: { id: number } }
    const bottleResponse = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "À déplacer",
        color: "red",
        wineType: "still",
        drinkFromYear: 2025,
        drinkToYear: 2030,
        openingPurchase: { purchasedOn: "2026-02-01", quantity: 3, locationId: source.id },
      }),
    })
    const bottle = await bottleResponse.json() as { positions: Array<{ id: number }> }
    const body = JSON.stringify({ sourcePositionId: bottle.positions[0]!.id, targetLocationId: destination.id, quantity: 1 })
    const headers = { "Idempotency-Key": "stock-transfer-0001" }
    const first = await request(app.baseUrl, token, "/stock/transfers", { method: "POST", headers, body })
    assert.equal(first.status, 201)
    const result = await first.json() as { transferId: string; targetPositionId: number }
    assert.equal(app.db.get("SELECT sum(quantity_on_hand) AS count FROM stock_positions")?.count, 3)
    assert.equal(app.db.get("SELECT count(*) AS count FROM stock_movements WHERE transfer_id = ?", [result.transferId])?.count, 2)

    const retry = await request(app.baseUrl, token, "/stock/transfers", { method: "POST", headers, body })
    assert.equal(retry.status, 200)
    assert.deepEqual(await retry.json(), result)
    assert.equal(app.db.get("SELECT sum(quantity_on_hand) AS count FROM stock_positions")?.count, 3)
    assert.equal(app.db.get("SELECT count(*) AS count FROM stock_movements WHERE transfer_id = ?", [result.transferId])?.count, 2)
  } finally {
    await app.close()
  }
})

test("corrige le stock avec motif obligatoire et empêche le stock négatif", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("adjustment@example.test")
    const locationResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Cave correction", kind: "cellar" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const bottleResponse = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "À compter",
        color: "white",
        wineType: "still",
        drinkFromYear: 2025,
        drinkToYear: 2030,
        openingPurchase: { purchasedOn: "2026-02-01", quantity: 2, locationId: location.id },
      }),
    })
    const bottle = await bottleResponse.json() as { positions: Array<{ id: number }> }
    const positionId = bottle.positions[0]!.id
    const adjusted = await request(app.baseUrl, token, "/stock/adjustments", {
      method: "POST",
      headers: { "Idempotency-Key": "stock-adjust-0001" },
      body: JSON.stringify({ stockPositionId: positionId, delta: -1, reason: "Comptage physique" }),
    })
    assert.equal(adjusted.status, 201)
    assert.equal((await adjusted.json() as { quantityAvailable: number }).quantityAvailable, 1)

    const underflow = await request(app.baseUrl, token, "/stock/adjustments", {
      method: "POST",
      headers: { "Idempotency-Key": "stock-adjust-0002" },
      body: JSON.stringify({ stockPositionId: positionId, delta: -2, reason: "Correction test" }),
    })
    assert.equal(underflow.status, 409)
    assert.equal(app.db.get("SELECT quantity_on_hand FROM stock_positions WHERE id = ?", [positionId])?.quantity_on_hand, 1)
    assert.equal(app.db.get("SELECT count(*) AS count FROM stock_movements WHERE movement_type = 'adjustment'")?.count, 1)
  } finally {
    await app.close()
  }
})

test("maintient l’arbre d’emplacements sans cycle et archive uniquement les lieux vides", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("locations@example.test")
    const rootResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Cave principale", kind: "cellar" }),
    })
    const { location: root } = await rootResponse.json() as { location: { id: number } }
    const childResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Étagère haute", kind: "shelf", parentId: root.id }),
    })
    const { location: child } = await childResponse.json() as { location: { id: number } }

    const cycle = await request(app.baseUrl, token, `/locations/${root.id}`, {
      method: "PUT",
      body: JSON.stringify({ parentId: child.id }),
    })
    assert.equal(cycle.status, 400)
    assert.equal((await cycle.json() as { code: string }).code, "location_cycle")

    const rootDelete = await request(app.baseUrl, token, `/locations/${root.id}`, { method: "DELETE" })
    assert.equal(rootDelete.status, 409)
    const childDelete = await request(app.baseUrl, token, `/locations/${child.id}`, { method: "DELETE" })
    assert.equal(childDelete.status, 204)
    const rootDeleteAfterChild = await request(app.baseUrl, token, `/locations/${root.id}`, { method: "DELETE" })
    assert.equal(rootDeleteAfterChild.status, 204)
    assert.equal(app.db.get("SELECT count(*) AS count FROM locations WHERE archived_at IS NOT NULL")?.count, 2)
  } finally {
    await app.close()
  }
})

test("statistiques agrègent dépenses, stock, dégustations et distributions par propriétaire", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("stats@example.test")
    const currentYear = new Date().getFullYear()
    const locationResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Casier stats", kind: "rack" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const bottleResponse = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Vin statistique",
        domaine: "Domaine stats",
        region: "Bordeaux",
        color: "red",
        wineType: "still",
        vintageYear: 2020,
        drinkFromYear: currentYear - 1,
        drinkToYear: currentYear + 5,
        openingPurchase: { purchasedOn: `${currentYear}-02-01`, quantity: 2, unitPriceCents: 3000, locationId: location.id },
      }),
    })
    const bottle = await bottleResponse.json() as { id: number; positions: Array<{ id: number }> }
    const tasting = await request(app.baseUrl, token, "/tastings", {
      method: "POST",
      headers: { "Idempotency-Key": "stats-tasting-0001" },
      body: JSON.stringify({ wineId: bottle.id, stockPositionId: bottle.positions[0]!.id, ratingTenths: 85 }),
    })
    assert.equal(tasting.status, 201)

    const statsResponse = await request(app.baseUrl, token, `/statistics?from=${currentYear}-01-01&to=${currentYear}-12-31`)
    assert.equal(statsResponse.status, 200)
    const stats = await statsResponse.json() as {
      stock: { referencesCount: number; bottlesCount: number; purchaseValueCents: number }
      spend: { spendCents: number }
      spendByYear: Array<{ year: string; bottlesPurchased: number; spendCents: number }>
      tastingSummary: { bottlesConsumed: number; averageRatingTenths: number; tastingCount: number }
      byRegion: Array<{ region: string; bottles: number }>
      byVintage: Array<{ vintage: string; bottles: number }>
      topDomains: Array<{ domaine: string; bottles: number }>
    }
    assert.equal(stats.stock.referencesCount, 1)
    assert.equal(stats.stock.bottlesCount, 1)
    assert.equal(stats.stock.purchaseValueCents, 3000)
    assert.equal(stats.spend.spendCents, 6000)
    assert.deepEqual(stats.spendByYear[0], { year: String(currentYear), spendCents: 6000, bottlesPurchased: 2 })
    assert.equal(stats.tastingSummary.bottlesConsumed, 1)
    assert.equal(stats.tastingSummary.averageRatingTenths, 85)
    assert.equal(stats.tastingSummary.tastingCount, 1)
    assert.equal(stats.byRegion[0]?.region, "Bordeaux")
    assert.equal(stats.byVintage[0]?.vintage, "2020")
    assert.equal(stats.topDomains[0]?.domaine, "Domaine stats")
  } finally {
    await app.close()
  }
})

test("upload d’étiquette valide le contenu réel et sert l’image uniquement au propriétaire", async () => {
  const mediaDirectory = mkdtempSync(join(tmpdir(), "vinora-media-test-"))
  const app = await setup(undefined, mediaDirectory)
  try {
    const token = await app.tokenFor("media@example.test")
    const otherToken = await app.tokenFor("other-media@example.test")
    const validImage = await sharp({
      create: { width: 640, height: 480, channels: 3, background: { r: 110, g: 35, b: 55 } },
    }).jpeg().toBuffer()
    const form = new FormData()
    form.set("photo", new Blob([validImage], { type: "image/jpeg" }), "etiquette.jpg")
    const upload = await fetch(`${app.baseUrl}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    })
    assert.equal(upload.status, 201)
    const { asset } = await upload.json() as { asset: { id: number; mimeType: string; width: number; height: number } }
    assert.equal(asset.mimeType, "image/webp")

    const imageResponse = await fetch(`${app.baseUrl}/media/${asset.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    assert.equal(imageResponse.status, 200)
    assert.match(imageResponse.headers.get("content-type") ?? "", /image\/webp/)
    const served = Buffer.from(await imageResponse.arrayBuffer())
    const metadata = await sharp(served).metadata()
    assert.equal(metadata.format, "webp")

    const forbidden = await fetch(`${app.baseUrl}/media/${asset.id}`, {
      headers: { Authorization: `Bearer ${otherToken}` },
    })
    assert.equal(forbidden.status, 404)

    const badForm = new FormData()
    badForm.set("photo", new Blob(["<script>alert(1)</script>"], { type: "image/jpeg" }), "faux.jpg")
    const rejected = await fetch(`${app.baseUrl}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: badForm,
    })
    assert.equal(rejected.status, 400)
    assert.equal((await rejected.json() as { code: string }).code, "invalid_image")
    assert.equal(readdirSync(mediaDirectory).filter((name) => name.endsWith(".webp")).length, 1)
  } finally {
    await app.close()
    rmSync(mediaDirectory, { recursive: true, force: true })
  }
})

test("conseiller classe le stock disponible et signale les fenêtres fermées", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("advisor@example.test")
    const locationResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Casier conseil", kind: "rack" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const currentYear = new Date().getFullYear()
    const wines = [
      { name: "Blanc mûr", color: "white", from: currentYear - 1, to: currentYear + 5, quantity: 2 },
      { name: "Rouge bientôt", color: "red", from: currentYear - 1, to: currentYear + 1, quantity: 1 },
      { name: "Blanc trop jeune", color: "white", from: currentYear + 3, to: currentYear + 8, quantity: 1 },
    ] as const
    for (const wine of wines) {
      const response = await request(app.baseUrl, token, "/bottles", {
        method: "POST",
        body: JSON.stringify({
          name: wine.name,
          color: wine.color,
          wineType: "still",
          drinkFromYear: wine.from,
          drinkToYear: wine.to,
          openingPurchase: { purchasedOn: `${currentYear}-01-01`, quantity: wine.quantity, locationId: location.id },
        }),
      })
      assert.equal(response.status, 201)
    }
    await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({ name: "Épuisé", color: "red", wineType: "still", drinkFromYear: currentYear - 1, drinkToYear: currentYear + 2 }),
    })

    const response = await request(app.baseUrl, token, "/recommendations", {
      method: "POST",
      body: JSON.stringify({ occasion: "Plateau de fromages" }),
    })
    assert.equal(response.status, 200)
    const result = await response.json() as {
      occasion: string
      ideal: { dish: string; title: string; tags: string[]; matched: boolean }
      discoveries: Array<{ name: string; reason: string; ownedWineId: number | null }>
      ranked: Array<{ name: string; quantityAvailable: number; drinkStatus: string; score: number; matchTier: string; reason: string }>
    }
    assert.equal(result.occasion, "Plateau de fromages")
    assert.equal(result.ideal.dish, "plateau")
    assert.equal(result.ideal.matched, true)
    assert.ok(result.ideal.tags.length >= 3)
    assert.ok(result.discoveries.length >= 3)
    assert.ok(result.discoveries.every((wine) => wine.reason.length))
    assert.deepEqual(result.ranked.map((wine) => wine.name), ["Blanc mûr", "Blanc trop jeune", "Rouge bientôt"])
    assert.ok(result.ranked.every((wine) => wine.quantityAvailable > 0 && typeof wine.score === "number"))
    assert.ok(result.ranked[0]?.reason.length)
    assert.equal(result.ranked.at(-1)?.matchTier, "possible")
  } finally {
    await app.close()
  }
})

test("recherche de vins et fenêtre de garde exigent une session et renvoient les suggestions", async () => {
  const candidates: WineCandidate[] = [{
    id: 106636,
    displayName: "Clos des Tests",
    color: "red",
    producerName: "Domaine Exemple",
    residualSugar: null,
  }]
  const app = await setup(undefined, undefined, {
    searchWineCatalog: async (query) => {
      assert.equal(query, "Clos des Tests")
      return candidates
    },
    getWineCatalogDetails: async (wineId, vintageYear) => {
      assert.equal(wineId, 106636)
      assert.equal(vintageYear, 2020)
      return {
        wineId,
        displayName: "Clos des Tests",
        color: "red",
        producer: "Domaine Exemple",
        region: "Bordeaux",
        country: "FR",
        grapes: ["Merlot"],
        drinkingWindow: { fromYear: 2025, toYear: 2038 },
        generationPending: false,
      }
    },
  })
  try {
    const unauthorized = await fetch(`${app.baseUrl}/catalog/wine-search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "Clos des Tests" }),
    })
    assert.equal(unauthorized.status, 401)

    const token = await app.tokenFor("wine-catalog@example.test")
    const search = await request(app.baseUrl, token, "/catalog/wine-search", {
      method: "POST",
      body: JSON.stringify({ query: "Clos des Tests" }),
    })
    assert.equal(search.status, 200)
    assert.deepEqual((await search.json() as { candidates: WineCandidate[] }).candidates, candidates)

    const details = await request(app.baseUrl, token, "/catalog/wine-details", {
      method: "POST",
      body: JSON.stringify({ wineId: 106636, vintageYear: 2020 }),
    })
    assert.equal(details.status, 200)
    const result = await details.json() as { drinkingWindow: { fromYear: number; toYear: number }; generationPending: boolean }
    assert.deepEqual(result.drinkingWindow, { fromYear: 2025, toYear: 2038 })
    assert.equal(result.generationPending, false)

    const invalid = await request(app.baseUrl, token, "/catalog/wine-search", {
      method: "POST",
      body: JSON.stringify({ query: "ab" }),
    })
    assert.equal(invalid.status, 400)
  } finally {
    await app.close()
  }
})

function readStoredZip(buffer: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>()
  let offset = 0
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const compression = buffer.readUInt16LE(offset + 8)
    const size = buffer.readUInt32LE(offset + 18)
    const nameLength = buffer.readUInt16LE(offset + 26)
    const extraLength = buffer.readUInt16LE(offset + 28)
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString("utf8")
    const dataStart = offset + 30 + nameLength + extraLength
    if (compression !== 0) throw new Error("ZIP de test non stocké")
    entries.set(name, buffer.subarray(dataStart, dataStart + size))
    offset = dataStart + size
  }
  return entries
}

function datasetSampleForm(options: {
  kind?: string
  photo?: Buffer
  fields?: Record<string, string>
} = {}) {
  const form = new FormData()
  const photo = options.photo ?? Buffer.from("fake")
  form.set("photo", new Blob([Uint8Array.from(photo)], { type: "image/png" }), "echantillon.png")
  if (options.kind !== undefined) form.set("kind", options.kind)
  for (const [key, value] of Object.entries(options.fields ?? {})) form.set(key, value)
  return form
}

test("collecte dataset : auth, pré-label auto sans vin créé, isolation, confirmation, suppression et export", async () => {
  const mediaDirectory = mkdtempSync(join(tmpdir(), "vinora-dataset-test-"))
  const embedder: ImageEmbedder = {
    modelId: "test-visual",
    dimensions: 4,
    async embed() { return Float32Array.from([1, 0, 0, 0]) },
  }
  const app = await setup(
    async (ean) => ({
      found: true,
      ean,
      suggestions: { name: "Nom Open Food Facts", producer: "Producteur OFF", originHint: "France", packagingHint: "75 cl" },
      source: "Open Food Facts",
    }),
    mediaDirectory,
    undefined,
    embedder,
    {
      extractLabel: async () => ({
        winery: "Domaine Collecte",
        name: "Cuvée Dataset",
        appellation: "Margaux",
        vintage: 2021,
        color: "RED",
        alcoholByVolume: 13.5,
      }),
    },
  )
  try {
    const owner = await app.tokenFor("dataset-owner@example.test")
    const other = await app.tokenFor("dataset-other@example.test")
    const photo = await sharp({ create: { width: 96, height: 128, channels: 3, background: { r: 120, g: 35, b: 50 } } }).png().toBuffer()

    const anonymous = await fetch(`${app.baseUrl}/dataset/sessions`)
    assert.equal(anonymous.status, 401)

    const sessionKey = "dataset-session-test-0001"
    const sessionResponse = await fetch(`${app.baseUrl}/dataset/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner}`, "Idempotency-Key": sessionKey },
      body: JSON.stringify({ storeLabel: "Magasin Test", notes: "Rayon rouge" }),
    })
    assert.equal(sessionResponse.status, 201)
    const { session } = await sessionResponse.json() as { session: { id: number; storeLabel: string; endedAt: string | null; sampleCount: number } }
    assert.equal(session.storeLabel, "Magasin Test")
    assert.equal(session.endedAt, null)
    const replaySession = await fetch(`${app.baseUrl}/dataset/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner}`, "Idempotency-Key": sessionKey },
      body: JSON.stringify({ storeLabel: "Magasin Test", notes: "Rayon rouge" }),
    })
    assert.equal(replaySession.status, 200)
    assert.equal((await replaySession.json() as { session: { id: number } }).session.id, session.id)

    const upload = (fields: Record<string, string>, key?: string) => fetch(`${app.baseUrl}/dataset/sessions/${session.id}/samples`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${owner}`,
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body: datasetSampleForm({ photo, fields }),
    })

    const sampleKey = "dataset-sample-test-0001"
    const first = await upload({ kind: "label", autoLabel: "true", ean: "4006381333931" }, sampleKey)
    assert.equal(first.status, 201)
    const firstBody = await first.json() as {
      sample: { id: number; mediaAssetId: number; labelStatus: string; winery: string; name: string; appellation: string; vintage: number; color: string; kind: string }
      autoLabeled: boolean
    }
    assert.equal(firstBody.sample.labelStatus, "auto")
    assert.equal(firstBody.sample.winery, "Domaine Collecte")
    assert.equal(firstBody.sample.name, "Cuvée Dataset")
    assert.equal(firstBody.sample.appellation, "Margaux")
    assert.equal(firstBody.sample.vintage, 2021)
    assert.equal(firstBody.sample.color, "RED")
    assert.equal(firstBody.autoLabeled, true)
    assert.equal(app.db.get("SELECT count(*) AS count FROM wines")?.count, 0)
    assert.equal(app.db.get("SELECT count(*) AS count FROM shared_visual_embeddings")?.count, 0)
    const storedFiles = readdirSync(mediaDirectory).filter((name) => name.endsWith(".webp"))
    assert.equal(storedFiles.length, 1)
    const storedImage = await sharp(await readFile(join(mediaDirectory, storedFiles[0]!))).metadata()
    assert.equal(storedImage.format, "webp")
    assert.equal(storedImage.exif, undefined)

    const retry = await upload({ kind: "label", autoLabel: "true", ean: "4006381333931" }, sampleKey)
    assert.equal(retry.status, 200)
    assert.equal((await retry.json() as { sample: { id: number } }).sample.id, firstBody.sample.id)
    assert.equal(app.db.get("SELECT count(*) AS count FROM dataset_samples")?.count, 1)

    const shelf = await upload({
      kind: "shelf",
      boxes: JSON.stringify([{ x: 0.1, y: 0.2, width: 0.3, height: 0.4, label: "bottle", score: 0.9 }]),
      quality: JSON.stringify({ width: 96, height: 128, laplacianVariance: 120.5 }),
    })
    assert.equal(shelf.status, 201)
    const shelfBody = await shelf.json() as { sample: { id: number; labelStatus: string; boxes: Array<{ x: number; y: number; width: number; height: number; label: string }> } }
    assert.equal(shelfBody.sample.labelStatus, "unlabeled")
    assert.equal(shelfBody.sample.boxes[0]?.label, "bottle")
    assert.ok(Math.abs(shelfBody.sample.boxes[0]!.x - 0.1) < 1e-9)

    const missingKind = await upload({})
    assert.equal(missingKind.status, 400)
    const invalidEan = await upload({ kind: "label", ean: "123" })
    assert.equal(invalidEan.status, 400)
    const invalidBoxes = await upload({ kind: "shelf", boxes: "[{\"x\":2}]" })
    assert.equal(invalidBoxes.status, 400)
    const badPhoto = await fetch(`${app.baseUrl}/dataset/sessions/${session.id}/samples`, {
      method: "POST",
      headers: { Authorization: `Bearer ${owner}` },
      body: datasetSampleForm({ photo: Buffer.from("<script>alert(1)</script>"), fields: { kind: "label" } }),
    })
    assert.equal(badPhoto.status, 400)
    assert.equal((await badPhoto.json() as { code: string }).code, "invalid_image")
    const invalidBody = await fetch(`${app.baseUrl}/dataset/sessions/${session.id}/samples`, {
      method: "POST",
      headers: { Authorization: `Bearer ${owner}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    })
    assert.equal(invalidBody.status, 415)

    const corrected = await request(app.baseUrl, owner, `/dataset/samples/${firstBody.sample.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: "Cuvée corrigée",
        appellation: "Margaux",
        color: "RED",
        vintage: 2020,
        labelStatus: "confirmed",
      }),
    })
    assert.equal(corrected.status, 200)
    const correctedBody = await corrected.json() as { sample: { name: string; vintage: number; labelStatus: string } }
    assert.equal(correctedBody.sample.name, "Cuvée corrigée")
    assert.equal(correctedBody.sample.vintage, 2020)
    assert.equal(correctedBody.sample.labelStatus, "confirmed")
    // Seul un échantillon confirmé alimente le catalogue visuel partagé anonyme.
    assert.equal(app.db.get("SELECT count(*) AS count FROM shared_visual_embeddings")?.count, 3)
    assert.equal(app.db.get("SELECT count(*) AS count FROM shared_visual_references")?.count, 1)
    assert.equal(app.db.get("SELECT user_id FROM dataset_samples WHERE id = ?", [firstBody.sample.id])?.user_id != null, true)

    const confirmed = await request(app.baseUrl, owner, `/dataset/samples/${shelfBody.sample.id}/confirm`, { method: "POST" })
    assert.equal(confirmed.status, 200)
    assert.equal((await confirmed.json() as { sample: { labelStatus: string } }).sample.labelStatus, "confirmed")
    assert.equal(app.db.get("SELECT count(*) AS count FROM shared_visual_references")?.count, 1)

    // L'index partagé est consultable par un autre utilisateur sans exposer sa cave.
    const sharedSearch = await fetch(`${app.baseUrl}/catalog/visual-search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${other}` },
      body: visualPhotoForm(photo),
    })
    assert.equal(sharedSearch.status, 200)
    const sharedBody = await sharedSearch.json() as {
      matched: boolean
      candidates: Array<{ source: string; wineId: number | null; sharedReferenceId: number; name: string; score: number }>
    }
    assert.equal(sharedBody.matched, true)
    assert.equal(sharedBody.candidates[0]?.source, "shared")
    assert.equal(sharedBody.candidates[0]?.wineId, null)
    assert.equal(sharedBody.candidates[0]?.name, "Cuvée corrigée")
    assert.ok(sharedBody.candidates[0]?.score > 0.99)

    const emptyPatch = await request(app.baseUrl, owner, `/dataset/samples/${shelfBody.sample.id}`, { method: "PATCH", body: JSON.stringify({}) })
    assert.equal(emptyPatch.status, 400)
    const massAssignment = await request(app.baseUrl, owner, `/dataset/samples/${shelfBody.sample.id}`, {
      method: "PATCH",
      body: JSON.stringify({ userId: 2 }),
    })
    assert.equal(massAssignment.status, 400)

    // Isolation : l'autre propriétaire ne voit ni ne modifie rien et son export est vide.
    const otherList = await request(app.baseUrl, other, "/dataset/samples")
    assert.deepEqual(await otherList.json(), { data: [] })
    const otherPatch = await request(app.baseUrl, other, `/dataset/samples/${firstBody.sample.id}`, {
      method: "PATCH",
      body: JSON.stringify({ name: "Piraté" }),
    })
    assert.equal(otherPatch.status, 404)
    const otherUpload = await fetch(`${app.baseUrl}/dataset/sessions/${session.id}/samples`, {
      method: "POST",
      headers: { Authorization: `Bearer ${other}` },
      body: datasetSampleForm({ photo, fields: { kind: "label" } }),
    })
    assert.equal(otherUpload.status, 404)
    const otherDelete = await request(app.baseUrl, other, `/dataset/samples/${firstBody.sample.id}`, { method: "DELETE" })
    assert.equal(otherDelete.status, 404)
    const otherExport = await fetch(`${app.baseUrl}/dataset/export`, { headers: { Authorization: `Bearer ${other}` } })
    assert.equal(otherExport.status, 200)
    const otherZip = readStoredZip(Buffer.from(await otherExport.arrayBuffer()))
    assert.equal(otherZip.get("manifest.jsonl")?.toString("utf8"), "")

    const ownerList = await request(app.baseUrl, owner, `/dataset/samples?sessionId=${session.id}`)
    assert.equal(ownerList.status, 200)
    assert.equal((await ownerList.json() as { data: unknown[] }).data.length, 2)
    const confirmedOnly = await request(app.baseUrl, owner, "/dataset/samples?status=confirmed")
    assert.equal((await confirmedOnly.json() as { data: unknown[] }).data.length, 2)
    const unknownSession = await request(app.baseUrl, owner, "/dataset/samples?sessionId=99999")
    assert.equal(unknownSession.status, 404)

    const exportCoco = await fetch(`${app.baseUrl}/dataset/export?annotations=coco`, { headers: { Authorization: `Bearer ${owner}` } })
    assert.equal(exportCoco.status, 200)
    assert.match(exportCoco.headers.get("content-type") ?? "", /application\/zip/)
    const zip = readStoredZip(Buffer.from(await exportCoco.arrayBuffer()))
    const manifestLines = zip.get("manifest.jsonl")!.toString("utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>)
    assert.equal(manifestLines.length, 2)
    for (const line of manifestLines) {
      for (const field of ["imagePath", "ean", "winery", "name", "appellation", "vintage", "color", "boxes", "split"]) {
        assert.ok(field in line, `champ ${field} manquant dans le manifeste`)
      }
      assert.ok(zip.has(String(line.imagePath)))
    }
    const coco = JSON.parse(zip.get("annotations/coco.json")!.toString("utf8")) as {
      images: Array<{ file_name: string; width: number; height: number }>
      annotations: Array<{ bbox: number[]; category_id: number }>
      categories: Array<{ name: string }>
    }
    assert.equal(coco.images.length, 2)
    assert.equal(coco.annotations.length, 1)
    assert.equal(coco.categories[0]?.name, "bottle")
    assert.equal(coco.images[0]?.width, 96)

    const exportYolo = await fetch(`${app.baseUrl}/dataset/export?annotations=yolo&status=confirmed`, { headers: { Authorization: `Bearer ${owner}` } })
    const yoloZip = readStoredZip(Buffer.from(await exportYolo.arrayBuffer()))
    assert.match(yoloZip.get("labels/classes.txt")!.toString("utf8"), /bottle/)
    const labelFile = [...yoloZip.entries()].find(([name, data]) => (
      name.startsWith("labels/") && name.endsWith(".txt") && !name.endsWith("classes.txt") && data.toString("utf8").trim().length > 0
    ))
    assert.ok(labelFile)
    assert.match(labelFile![1].toString("utf8"), /^0 \d\.\d{6} \d\.\d{6} \d\.\d{6} \d\.\d{6}/)

    const closed = await request(app.baseUrl, owner, `/dataset/sessions/${session.id}/close`, { method: "PATCH" })
    assert.equal(closed.status, 200)
    assert.ok((await closed.json() as { session: { endedAt: string | null } }).session.endedAt)

    const deleted = await request(app.baseUrl, owner, `/dataset/samples/${shelfBody.sample.id}`, { method: "DELETE" })
    assert.equal(deleted.status, 204)
    assert.equal(app.db.get("SELECT count(*) AS count FROM dataset_samples")?.count, 1)
    assert.equal(readdirSync(mediaDirectory).filter((name) => name.endsWith(".webp")).length, 1)
    const deletedAgain = await request(app.baseUrl, owner, `/dataset/samples/${shelfBody.sample.id}`, { method: "DELETE" })
    assert.equal(deletedAgain.status, 404)
  } finally {
    await app.close()
    rmSync(mediaDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})

function visualPhotoForm(buffer: Buffer, type = "image/png") {
  const form = new FormData()
  form.set("photo", new Blob([Uint8Array.from(buffer)], { type }), "etiquette.png")
  return form
}

test("recherche visuelle : indexe les photos, reconnaît une bouteille et isole les caves", async () => {
  const mediaDirectory = mkdtempSync(join(tmpdir(), "vinora-visual-test-"))
  const embedder: ImageEmbedder = {
    modelId: "test-visual",
    dimensions: 4,
    async embed(buffer) {
      const { data } = await sharp(buffer).removeAlpha().resize(1, 1, { fit: "cover" }).raw().toBuffer({ resolveWithObject: true })
      return data[0]! < 160
        ? Float32Array.from([1, 0, 0, 0])
        : Float32Array.from([0, 1, 0, 0])
    },
  }
  const app = await setup(undefined, mediaDirectory, undefined, embedder)
  try {
    const token = await app.tokenFor("visual@example.test")
    const otherToken = await app.tokenFor("other-visual@example.test")
    const imageA = await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: 110, g: 35, b: 55 } } }).png().toBuffer()
    const imageB = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 230, g: 220, b: 200 } } }).png().toBuffer()

    const upload = await fetch(`${app.baseUrl}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: visualPhotoForm(imageA),
    })
    assert.equal(upload.status, 201)
    const uploaded = await upload.json() as { asset: { id: number }; visualIndexed: boolean; visualEmbeddingsCount: number }
    assert.equal(uploaded.visualIndexed, true)
    assert.equal(uploaded.visualEmbeddingsCount, 3)
    assert.equal(app.db.get("SELECT count(*) AS count FROM visual_embeddings WHERE media_asset_id = ?", [uploaded.asset.id])?.count, 3)
    const embeddingRow = app.db.get(
      "SELECT user_id, media_asset_id, wine_id, dimensions, model FROM visual_embeddings WHERE media_asset_id = ?",
      [uploaded.asset.id],
    )
    assert.equal(embeddingRow?.dimensions, 4)
    assert.equal(embeddingRow?.model, "test-visual")
    assert.equal(embeddingRow?.wine_id, null)

    const created = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Cuvée visuelle",
        color: "red",
        wineType: "still",
        vintageYear: 2020,
        drinkFromYear: 2024,
        drinkToYear: 2030,
        labelAssetId: uploaded.asset.id,
      }),
    })
    assert.equal(created.status, 201)
    const bottle = await created.json() as { id: number }

    const statusResponse = await fetch(`${app.baseUrl}/catalog/visual-search/status`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    assert.equal(statusResponse.status, 200)
    const status = await statusResponse.json() as {
      available: boolean; threshold: number; indexedPhotos: number; indexedWines: number; pendingPhotos: number
    }
    assert.equal(status.available, true)
    assert.equal(status.threshold, 0.95)
    assert.equal(status.indexedPhotos, 1)
    assert.equal(status.indexedWines, 1)
    assert.equal(status.pendingPhotos, 0)

    const search = await fetch(`${app.baseUrl}/catalog/visual-search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: visualPhotoForm(imageA),
    })
    assert.equal(search.status, 200)
    const matched = await search.json() as {
      available: boolean; matched: boolean; threshold: number;
      candidates: Array<{ wineId: number; name: string; labelAssetId: number | null; score: number }>
    }
    assert.equal(matched.available, true)
    assert.equal(matched.matched, true)
    assert.equal(matched.candidates[0]?.wineId, bottle.id)
    assert.equal(matched.candidates[0]?.name, "Cuvée visuelle")
    assert.equal(matched.candidates[0]?.labelAssetId, uploaded.asset.id)
    assert.ok(matched.candidates[0]!.score > 0.99)

    const unknown = await fetch(`${app.baseUrl}/catalog/visual-search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: visualPhotoForm(imageB),
    })
    const unknownBody = await unknown.json() as { matched: boolean; candidates: Array<{ score: number }> }
    assert.equal(unknownBody.matched, false)
    assert.ok(unknownBody.candidates[0]!.score < 0.95)

    const otherSearch = await fetch(`${app.baseUrl}/catalog/visual-search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${otherToken}` },
      body: visualPhotoForm(imageA),
    })
    const otherBody = await otherSearch.json() as { matched: boolean; candidates: unknown[] }
    assert.equal(otherBody.matched, false)
    assert.equal(otherBody.candidates.length, 0)

    const crossConfirm = await fetch(`${app.baseUrl}/catalog/visual-search/confirm?wineId=${bottle.id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${otherToken}` },
      body: visualPhotoForm(imageB),
    })
    assert.equal(crossConfirm.status, 404)

    const confirm = await fetch(`${app.baseUrl}/catalog/visual-search/confirm?wineId=${bottle.id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: visualPhotoForm(imageB),
    })
    assert.equal(confirm.status, 201)
    // Une photo confirmée alimente l'index avec l'image entière et deux zones.
    assert.equal(app.db.get("SELECT count(*) AS count FROM visual_embeddings WHERE wine_id = ?", [bottle.id])?.count, 3)

    const searchAfterConfirm = await fetch(`${app.baseUrl}/catalog/visual-search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: visualPhotoForm(imageB),
    })
    const afterConfirm = await searchAfterConfirm.json() as { matched: boolean; candidates: Array<{ wineId: number; score: number }> }
    assert.equal(afterConfirm.matched, true)
    assert.equal(afterConfirm.candidates[0]?.wineId, bottle.id)
    assert.ok(afterConfirm.candidates[0]!.score > 0.99)
  } finally {
    await app.close()
    rmSync(mediaDirectory, { recursive: true, force: true })
  }
})

test("recherche visuelle : décrit un repli propre quand le modèle est indisponible", async () => {
  const mediaDirectory = mkdtempSync(join(tmpdir(), "vinora-visual-off-test-"))
  const embedder: ImageEmbedder = {
    modelId: "test-visual",
    dimensions: 4,
    async embed() {
      throw new VisualModelUnavailableError()
    },
    async checkAvailability() {
      throw new VisualModelUnavailableError()
    },
  }
  const app = await setup(undefined, mediaDirectory, undefined, embedder)
  try {
    const token = await app.tokenFor("visual-off@example.test")
    const image = await sharp({ create: { width: 48, height: 48, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toBuffer()
    const upload = await fetch(`${app.baseUrl}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: visualPhotoForm(image),
    })
    assert.equal(upload.status, 201)
    const uploaded = await upload.json() as { asset: { id: number }; visualIndexed: boolean }
    assert.equal(uploaded.visualIndexed, false)

    const statusResponse = await fetch(`${app.baseUrl}/catalog/visual-search/status`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    assert.equal(statusResponse.status, 200)
    const status = await statusResponse.json() as { available: boolean; threshold: number; pendingPhotos: number }
    assert.equal(status.available, false)
    assert.equal(status.threshold, 0.95)
    assert.equal(status.pendingPhotos, 1)

    const search = await fetch(`${app.baseUrl}/catalog/visual-search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: visualPhotoForm(image),
    })
    assert.equal(search.status, 200)
    assert.deepEqual(await search.json(), { available: false, matched: false, threshold: 0.95, candidates: [] })

    const bottle = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({ name: "Sans modèle", color: "white", wineType: "still", drinkFromYear: 2025, drinkToYear: 2030 }),
    })
    const { id } = await bottle.json() as { id: number }
    const confirm = await fetch(`${app.baseUrl}/catalog/visual-search/confirm?wineId=${id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: visualPhotoForm(image),
    })
    assert.equal(confirm.status, 503)
  } finally {
    await app.close()
    rmSync(mediaDirectory, { recursive: true, force: true })
  }
})

test("configuration de cave persistée par propriétaire avec affectations par étagère", async () => {
  const app = await setup()
  try {
    const alice = await app.tokenFor("cellar-alice@example.test")
    const bob = await app.tokenFor("cellar-bob@example.test")
    const initial = await request(app.baseUrl, alice, "/cellar-config")
    assert.equal(initial.status, 200)
    const defaults = await initial.json() as { type: string; capacity: number; shelves: number; assignments: string[] }
    assert.deepEqual(
      { type: defaults.type, capacity: defaults.capacity, shelves: defaults.shelves },
      { type: "classique", capacity: 50, shelves: 5 },
    )
    assert.equal(defaults.assignments.length, 5)

    const saved = await request(app.baseUrl, alice, "/cellar-config", {
      method: "PUT",
      body: JSON.stringify({ type: "service", capacity: 60, shelves: 3, temperature: 11, assignments: ["Rouge", "Blanc", "Bulles"] }),
    })
    assert.equal(saved.status, 200)
    const reloaded = await (await request(app.baseUrl, alice, "/cellar-config")).json() as {
      type: string; capacity: number; shelves: number; temperature: number; assignments: string[]
    }
    assert.equal(reloaded.type, "service")
    assert.equal(reloaded.capacity, 60)
    assert.equal(reloaded.shelves, 3)
    assert.equal(reloaded.temperature, 11)
    assert.deepEqual(reloaded.assignments, ["Rouge", "Blanc", "Bulles"])

    const other = await (await request(app.baseUrl, bob, "/cellar-config")).json() as { type: string; shelves: number }
    assert.deepEqual({ type: other.type, shelves: other.shelves }, { type: "classique", shelves: 5 })

    const invalid = await request(app.baseUrl, alice, "/cellar-config", {
      method: "PUT", body: JSON.stringify({ shelves: 99 }),
    })
    assert.equal(invalid.status, 400)
    const mismatch = await request(app.baseUrl, alice, "/cellar-config", {
      method: "PUT", body: JSON.stringify({ assignments: ["Rouge"] }),
    })
    assert.equal(mismatch.status, 400)
  } finally {
    await app.close()
  }
})

test("stock de la cave regroupe les bouteilles par couleur pour la vue 3D", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("cellar-stock@example.test")
    const locationResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Casier 3D", kind: "rack" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const bottle = (color: string, wineType: string, name: string) => ({
      name, color, wineType, drinkFromYear: 2026, drinkToYear: 2032,
      openingPurchase: {
        purchasedOn: "2026-04-10", supplier: "Caviste", quantity: color === "red" ? 3 : 2,
        unitPriceCents: 1500, locationId: location.id,
      },
    })
    const red = await request(app.baseUrl, token, "/bottles", {
      method: "POST", body: JSON.stringify(bottle("red", "still", "Rouge de test")),
    })
    assert.equal(red.status, 201)
    const bubbles = await request(app.baseUrl, token, "/bottles", {
      method: "POST", body: JSON.stringify(bottle("white", "sparkling", "Bulles de test")),
    })
    assert.equal(bubbles.status, 201)

    const stock = await (await request(app.baseUrl, token, "/cellar-stock")).json() as {
      buckets: { rouge: number; blanc: number; rose: number; bulles: number; autre: number }
      total: number
    }
    assert.deepEqual(stock.buckets, { rouge: 3, blanc: 0, rose: 0, bulles: 2, autre: 0 })
    assert.equal(stock.total, 5)
  } finally {
    await app.close()
  }
})

test("résumé de la cave : totaux, couleurs et garde", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("bottles-summary@example.test")
    const locationResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Casier résumé", kind: "rack" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const create = (color: string, name: string, quantity: number, from: number, to: number) => request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name, color, wineType: "still", drinkFromYear: from, drinkToYear: to,
        openingPurchase: { purchasedOn: "2026-04-10", supplier: "Caviste", quantity, unitPriceCents: 1500, locationId: location.id },
      }),
    })
    assert.equal((await create("red", "Rouge jeune", 3, 2090, 2100)).status, 201)
    assert.equal((await create("white", "Blanc dépassé", 2, 1990, 2000)).status, 201)

    const summary = await (await request(app.baseUrl, token, "/bottles-summary")).json() as {
      data: {
        references: number; bottles: number
        byColor: Record<string, { references: number; bottles: number }>
        byStatus: Record<string, { references: number; bottles: number }>
      }
    }
    assert.equal(summary.data.references, 2)
    assert.equal(summary.data.bottles, 5)
    assert.deepEqual(summary.data.byColor.red, { references: 1, bottles: 3 })
    assert.deepEqual(summary.data.byStatus.too_young, { references: 1, bottles: 3 })
    assert.deepEqual(summary.data.byStatus.overdue, { references: 1, bottles: 2 })
  } finally {
    await app.close()
  }
})

test("cave : tri par urgence paginé et famille des bulles", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("urgency@example.test")
    const { location } = await (await request(app.baseUrl, token, "/locations", {
      method: "POST", body: JSON.stringify({ name: "Étagère 1", kind: "shelf" }),
    })).json() as { location: { id: number } }
    const create = (name: string, color: string, wineType: string, to: number, quantity: number) => request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name, color, wineType, drinkFromYear: 2020, drinkToYear: to,
        ...(quantity > 0 ? { openingPurchase: { purchasedOn: "2026-01-02", quantity, locationId: location.id } } : {}),
      }),
    })
    assert.equal((await create("Épuisé", "red", "still", 2021, 0)).status, 201)
    assert.equal((await create("Tardif", "red", "still", 2095, 1)).status, 201)
    assert.equal((await create("Urgent", "white", "still", 2024, 2)).status, 201)
    assert.equal((await create("Fines bulles", "white", "champagne", 2040, 3)).status, 201)

    const names: string[] = []
    let cursor = ""
    do {
      const page = await (await request(app.baseUrl, token, `/bottles?sort=urgency&limit=1${cursor}`)).json() as {
        data: Array<{ name: string }>; page: { nextCursor: string | null }
      }
      names.push(...page.data.map((item) => item.name))
      cursor = page.page.nextCursor ? `&cursor=${encodeURIComponent(page.page.nextCursor)}` : ""
    } while (cursor && names.length < 10)
    assert.deepEqual(names, ["Urgent", "Fines bulles", "Tardif", "Épuisé"])

    const list = async (family: string) => ((await (await request(app.baseUrl, token, `/bottles?family=${family}`)).json()) as { data: Array<{ name: string }> }).data.map((item) => item.name)
    assert.deepEqual(await list("sparkling"), ["Fines bulles"])
    assert.deepEqual(await list("white"), ["Urgent"])

    const summary = await (await request(app.baseUrl, token, "/bottles-summary")).json() as { data: { byFamily: Record<string, { references: number; bottles: number }> } }
    assert.deepEqual(summary.data.byFamily, {
      red: { references: 2, bottles: 1 }, white: { references: 1, bottles: 2 }, sparkling: { references: 1, bottles: 3 },
    })
    const dashboard = await (await request(app.baseUrl, token, "/dashboard")).json() as {
      byFamily: Array<{ family: string; bottles: number }>; allBottles: Array<{ name: string; locationName: string | null }>
    }
    assert.deepEqual(dashboard.byFamily, [{ family: "red", bottles: 1 }, { family: "sparkling", bottles: 3 }, { family: "white", bottles: 2 }])
    assert.equal(dashboard.allBottles.find((item) => item.name === "Urgent")?.locationName, "Étagère 1")
  } finally {
    await app.close()
  }
})

test("dégustation : les notes nez, bouche et finale sont enregistrées et relues", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("tasting-notes@example.test")
    const locationResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Casier notes", kind: "rack" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const created = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Blanc de notes", color: "white", wineType: "still", drinkFromYear: 2024, drinkToYear: 2030,
        openingPurchase: { purchasedOn: "2026-01-02", quantity: 3, locationId: location.id },
      }),
    })
    const bottle = await created.json() as { id: number; positions: Array<{ id: number }> }
    const base = { wineId: bottle.id, stockPositionId: bottle.positions[0]!.id, quantityConsumed: 1, ratingTenths: 90 }

    const saved = await request(app.baseUrl, token, "/tastings", {
      method: "POST",
      headers: { "Idempotency-Key": "tasting-notes-0001" },
      body: JSON.stringify({ ...base, notes: { nose: ["Agrumes", "Pierre à fusil"], palate: ["Vif"] } }),
    })
    assert.equal(saved.status, 201)
    const body = await saved.json() as { tasting: { notes: { nose: string[]; palate: string[]; finish: string[] } | null } }
    assert.deepEqual(body.tasting.notes, { nose: ["Agrumes", "Pierre à fusil"], palate: ["Vif"], finish: [] })

    const withoutNotes = await request(app.baseUrl, token, "/tastings", {
      method: "POST",
      headers: { "Idempotency-Key": "tasting-notes-0002" },
      body: JSON.stringify(base),
    })
    assert.equal(withoutNotes.status, 201)
    assert.equal(((await withoutNotes.json()) as { tasting: { notes: unknown } }).tasting.notes, null)

    const invalid = await request(app.baseUrl, token, "/tastings", {
      method: "POST",
      headers: { "Idempotency-Key": "tasting-notes-0003" },
      body: JSON.stringify({ ...base, notes: { nose: [""] } }),
    })
    assert.equal(invalid.status, 400)

    const list = await (await request(app.baseUrl, token, "/tastings")).json() as { data: Array<{ notes: { nose: string[] } | null }> }
    assert.equal(list.data.filter((entry) => entry.notes?.nose.includes("Agrumes")).length, 1)
  } finally {
    await app.close()
  }
})

test("l'atlas des régions débloque des badges par quantité et filtre la cave", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("atlas@example.test")
    const empty = await (await request(app.baseUrl, token, "/badges")).json() as {
      data: { unlockedCount: number; regions: Array<{ id: string; tier: number; unlocked: boolean }> }
    }
    assert.equal(empty.data.unlockedCount, 0)
    assert.equal(empty.data.regions.length, 15)
    assert.equal(empty.data.regions.every((region) => region.tier === 0 && !region.unlocked), true)

    const locationResponse = await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Cave", kind: "cellar" }),
    })
    const { location } = await locationResponse.json() as { location: { id: number } }
    const currentYear = new Date().getFullYear()
    const bottles = [
      { name: "Médoc", region: "Médoc Grand vin de Bordeaux", appellation: "Médoc", qty: 3 },
      { name: "Bordeaux en réserve", region: "Bordeaux", appellation: "Saint-Émilion", qty: 3 },
      { name: "Chablis", region: "Bourgogne", appellation: "Chablis", qty: 1 },
      { name: "Hors catalogue", region: "Patagonie", appellation: null, qty: 2 },
    ]
    for (const bottle of bottles) {
      const created = await request(app.baseUrl, token, "/bottles", {
        method: "POST",
        body: JSON.stringify({
          name: bottle.name,
          region: bottle.region,
          appellation: bottle.appellation,
          color: "red",
          wineType: "still",
          drinkFromYear: currentYear - 1,
          drinkToYear: currentYear + 4,
          openingPurchase: {
            purchasedOn: `${currentYear}-01-01`,
            quantity: bottle.qty,
            unitPriceCents: 1000,
            locationId: location.id,
          },
        }),
      })
      assert.equal(created.status, 201)
    }

    const atlas = await (await request(app.baseUrl, token, "/badges")).json() as {
      data: {
        unlockedCount: number
        regions: Array<{ id: string; bottles: number; tier: number; unlocked: boolean; appellations: string[] }>
        collections: Array<{ id: string; required: number; progress: number; unlocked: boolean }>
        tiers: { bronze: number; silver: number; gold: number }
        unmatched: { references: number; bottles: number }
      }
    }
    assert.equal(atlas.data.unlockedCount, 2)
    const bordeaux = atlas.data.regions.find((region) => region.id === "bordeaux")
    assert.deepEqual([bordeaux?.bottles, bordeaux?.tier, bordeaux?.unlocked], [6, 3, true])
    assert.deepEqual(bordeaux?.appellations, ["Médoc", "Saint-Émilion"])
    assert.equal(atlas.data.regions.find((region) => region.id === "bourgogne")?.tier, 1)
    assert.equal(atlas.data.regions.find((region) => region.id === "champagne")?.tier, 0)
    assert.deepEqual(atlas.data.tiers, { bronze: 1, silver: 0, gold: 1 })
    assert.deepEqual(atlas.data.unmatched, { references: 1, bottles: 2 })
    assert.deepEqual(atlas.data.collections.map((badge) => [badge.id, badge.progress, badge.unlocked]), [
      ["first-vignoble", 1, true],
      ["explorateur", 2, false],
      ["grand-tour", 2, false],
      ["tour-de-france", 2, false],
    ])

    const filtered = await (await request(app.baseUrl, token, "/bottles?badge=bordeaux")).json() as {
      data: Array<{ name: string }>
    }
    assert.deepEqual(filtered.data.map((bottle) => bottle.name), ["Bordeaux en réserve", "Médoc"])
    const invalid = await request(app.baseUrl, token, "/bottles?badge=inconnu")
    assert.equal(invalid.status, 400)
  } finally {
    await app.close()
  }
})

test("chaque badge n'est annoncé qu'une fois, sans rafale pour une cave existante", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("fete@example.test")
    const other = await app.tokenFor("voisin@example.test")
    const pending = async (who = token) => (await (await request(app.baseUrl, who, "/badges/pending")).json() as {
      data: { unlockedCount: number; regions: Array<{ id: string; previousTier: number; tier: number }>; collections: Array<{ id: string }> }
    }).data
    const seen = (badges: unknown, who = token) => request(app.baseUrl, who, "/badges/seen", { method: "POST", body: JSON.stringify({ badges }) })
    const { location } = await (await request(app.baseUrl, token, "/locations", {
      method: "POST",
      body: JSON.stringify({ name: "Cave", kind: "cellar" }),
    })).json() as { location: { id: number } }
    const year = new Date().getFullYear()
    const add = async (region: string, quantity: number) => {
      const created = await request(app.baseUrl, token, "/bottles", {
        method: "POST",
        body: JSON.stringify({
          name: `${region} ${quantity}`, region, color: "red", wineType: "still", drinkFromYear: year, drinkToYear: year + 4,
          openingPurchase: { purchasedOn: `${year}-01-01`, quantity, unitPriceCents: 1000, locationId: location.id },
        }),
      })
      assert.equal(created.status, 201)
    }

    // Cave remplie avant la première visite : rien à annoncer.
    await add("Bordeaux", 1)
    assert.deepEqual(await pending(), { unlockedCount: 1, regions: [], collections: [] })

    await add("Bordeaux", 2)
    await add("Jura", 1)
    const news = await pending()
    assert.deepEqual(news.regions.map(({ id, previousTier, tier }) => [id, previousTier, tier]), [["bordeaux", 1, 2], ["jura", 0, 1]])
    assert.deepEqual((await pending()).regions.length, 2)

    assert.equal((await seen([{ id: "region:bordeaux", tier: 2 }])).status, 204)
    assert.deepEqual((await pending()).regions.map(({ id }) => id), ["jura"])
    // Un marquage plus ancien ne fait pas revenir le badge.
    assert.equal((await seen([{ id: "region:bordeaux", tier: 1 }, { id: "region:jura", tier: 1 }])).status, 204)
    assert.deepEqual((await pending()).regions, [])

    assert.equal((await seen([{ id: "region:patagonie", tier: 1 }])).status, 400)
    assert.equal((await seen([])).status, 400)

    // Un nouveau compte part d'une cave vide : sa première bouteille sera fêtée.
    assert.deepEqual(await pending(other), { unlockedCount: 0, regions: [], collections: [] })
  } finally {
    await app.close()
  }
})

test("le tutoriel Premiers pas suit la cave, la bouteille, le stock et la garde", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("onboarding@example.test")
    const initial = await (await request(app.baseUrl, token, "/onboarding")).json() as { welcomeSeen: boolean; dismissed: boolean; steps: Record<string, boolean>; completed: boolean }
    assert.equal(initial.welcomeSeen, false)
    assert.equal(initial.dismissed, false)
    assert.deepEqual(initial.steps, { cellar: false, bottle: false, placed: false, guard: false })

    const seen = await (await request(app.baseUrl, token, "/onboarding", { method: "PATCH", body: JSON.stringify({ welcomeSeen: true }) })).json() as { welcomeSeen: boolean }
    assert.equal(seen.welcomeSeen, true)

    const cellar = await request(app.baseUrl, token, "/onboarding/cellar", {
      method: "POST",
      body: JSON.stringify({ type: "vieillissement", capacity: 60, shelves: 3, temperature: 13 }),
    })
    assert.equal(cellar.status, 201)
    const cellarBody = await cellar.json() as { steps: { cellar: boolean }; createdLocations: number; cellar: { shelves: number; type: string } }
    assert.equal(cellarBody.steps.cellar, true)
    assert.equal(cellarBody.createdLocations, 4)
    assert.equal(cellarBody.cellar.shelves, 3)
    assert.equal(cellarBody.cellar.type, "vieillissement")

    const locations = await (await request(app.baseUrl, token, "/locations")).json() as { data: Array<{ id: number; name: string; kind: string; parentId: number | null }> }
    const root = locations.data.find((location) => location.kind === "cellar")
    const shelves = locations.data.filter((location) => location.kind === "shelf")
    assert.equal(root?.name, "Ma cave")
    assert.deepEqual(shelves.map((shelf) => shelf.name), ["Étagère 1 · Rouge", "Étagère 2 · Rouge", "Étagère 3 · Blanc"])
    assert.ok(shelves.every((shelf) => shelf.parentId === root?.id))

    const again = await (await request(app.baseUrl, token, "/onboarding/cellar", {
      method: "POST",
      body: JSON.stringify({ type: "service", capacity: 48, shelves: 4, temperature: 10 }),
    })).json() as { createdLocations: number }
    assert.equal(again.createdLocations, 0, "les emplacements existants ne sont pas dupliqués")

    const bottle = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({
        name: "Clos du Tutoriel", color: "red", wineType: "still", vintageYear: 2019, drinkFromYear: 2022, drinkToYear: 2029,
        openingPurchase: { purchasedOn: "2026-12-19", quantity: 3, locationId: shelves[0]!.id },
      }),
    })
    assert.equal(bottle.status, 201)
    const { id: bottleId } = await bottle.json() as { id: number }

    const stocked = await (await request(app.baseUrl, token, "/onboarding")).json() as { steps: Record<string, boolean>; completed: boolean; bottleId: number }
    assert.deepEqual(stocked.steps, { cellar: true, bottle: true, placed: true, guard: false })
    assert.equal(stocked.completed, false)
    assert.equal(stocked.bottleId, bottleId)

    const finished = await (await request(app.baseUrl, token, "/onboarding", { method: "PATCH", body: JSON.stringify({ guardSeen: true }) })).json() as { completed: boolean }
    assert.equal(finished.completed, true)

    const hidden = await (await request(app.baseUrl, token, "/onboarding", { method: "PATCH", body: JSON.stringify({ dismissed: true }) })).json() as { dismissed: boolean }
    assert.equal(hidden.dismissed, true)

    const restarted = await (await request(app.baseUrl, token, "/onboarding", { method: "PATCH", body: JSON.stringify({ restart: true }) })).json() as { welcomeSeen: boolean; dismissed: boolean; steps: Record<string, boolean> }
    assert.equal(restarted.welcomeSeen, false)
    assert.equal(restarted.dismissed, false)
    assert.equal(restarted.steps.guard, false)
    assert.equal(restarted.steps.placed, true)

    const invalid = await request(app.baseUrl, token, "/onboarding", { method: "PATCH", body: JSON.stringify({ welcomeSeen: false }) })
    assert.equal(invalid.status, 400)
  } finally {
    await app.close()
  }
})

test("un compte qui a déjà des bouteilles ne voit pas le tutoriel", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("veteran@example.test")
    const created = await request(app.baseUrl, token, "/bottles", {
      method: "POST",
      body: JSON.stringify({ name: "Ancienne référence", color: "white", wineType: "still", drinkFromYear: 2024, drinkToYear: 2030 }),
    })
    assert.equal(created.status, 201)
    const state = await (await request(app.baseUrl, token, "/onboarding")).json() as { welcomeSeen: boolean; dismissed: boolean }
    assert.equal(state.welcomeSeen, true)
    assert.equal(state.dismissed, true)
  } finally {
    await app.close()
  }
})
