import assert from "node:assert/strict"
import express from "express"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import test from "node:test"
import { createAuthService } from "../../src/aura/auth/server/index.mjs"
import { openDatabase } from "../db/migrations.js"
import { createVinoraRouter } from "./vinora-router.js"

async function setup() {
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
  app.use("/api", createVinoraRouter({ db, auth }))
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const details = error && typeof error === "object" ? error as { status?: number; code?: string; message?: string } : {}
    const status = details.status ?? 500
    res.status(status).json({
      error: status === 500 ? "Erreur serveur." : details.message,
      code: details.code ?? (status === 500 ? "server_error" : "request_error"),
    })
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
  return { db, baseUrl, tokenFor, close }
}

function request(baseUrl: string, token: string, path: string, init: RequestInit = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      Authorization: `Bearer ${token}`,
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    },
  })
}

const LAGAVULIN = {
  name: "Lagavulin 16 ans",
  category: "whisky",
  spiritType: "Single malt",
  producer: "Distillerie Lagavulin",
  region: "Islay, Écosse",
  ageLabel: "16 ans",
  abvTenths: 430,
  volumeCl: 70,
  cask: "Ex-bourbon",
  bottledYear: 2022,
  locationLabel: "Bar · Étagère haute",
  priceCents: 8900,
  aromas: ["Tourbe", "Iode"],
  personalNotes: "Le classique tourbé.",
  initialSealedQuantity: 2,
}

async function createSpirit(baseUrl: string, token: string, overrides: Record<string, unknown> = {}) {
  return request(baseUrl, token, "/spirits", {
    method: "POST",
    body: JSON.stringify({ ...LAGAVULIN, ...overrides }),
  })
}

interface SpiritResponse {
  id: number
  name: string
  category: string
  spiritType: string | null
  producer: string | null
  region: string | null
  ageLabel: string | null
  abvTenths: number | null
  volumeCl: number
  cask: string | null
  bottledYear: number | null
  locationLabel: string | null
  priceCents: number | null
  personalNotes: string | null
  isGift: boolean
  giftFrom: string | null
  giftOccasion: string | null
  aromas: string[]
  sealedQuantity: number
  totalQuantity: number
  openBottles: Array<{ id: number; fillPercent: number; openedAt: string }>
  tastings: Array<{ id: number; source: string; openBottleId: number | null; ratingTenths: number | null; moment: string | null; comment: string | null }>
}

test("crée un spiritueux, expose résumé, liste filtrable et fiche détaillée", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("spirits-list@example.test")
    const created = await createSpirit(app.baseUrl, token)
    assert.equal(created.status, 201)
    const spirit = await created.json() as SpiritResponse
    assert.equal(spirit.name, "Lagavulin 16 ans")
    assert.equal(spirit.sealedQuantity, 2)
    assert.equal(spirit.totalQuantity, 2)
    assert.deepEqual(spirit.openBottles, [])
    assert.deepEqual(spirit.aromas, ["Tourbe", "Iode"])
    assert.deepEqual(spirit.tastings, [])

    const second = await createSpirit(app.baseUrl, token, {
      name: "Clément VSOP",
      category: "rhum",
      spiritType: "Rhum agricole vieux",
      producer: "Habitation Clément",
      region: "Martinique",
      ageLabel: "4 ans",
      abvTenths: 440,
      priceCents: 4200,
      aromas: [],
      initialSealedQuantity: 1,
    })
    assert.equal(second.status, 201)

    const summary = await request(app.baseUrl, token, "/spirits-summary")
    assert.equal(summary.status, 200)
    const summaryBody = await summary.json() as {
      data: { references: number; bottles: number; sealed: number; open: number; valueCents: number; byCategory: Record<string, { references: number; bottles: number }> }
    }
    assert.equal(summaryBody.data.references, 2)
    assert.equal(summaryBody.data.bottles, 3)
    assert.equal(summaryBody.data.sealed, 3)
    assert.equal(summaryBody.data.open, 0)
    assert.equal(summaryBody.data.valueCents, 17800 + 4200)
    assert.equal(summaryBody.data.byCategory.whisky?.references, 1)
    assert.equal(summaryBody.data.byCategory.rhum?.bottles, 1)

    const spiritOnly = await request(app.baseUrl, token, "/spirits?category=whisky")
    assert.equal(spiritOnly.status, 200)
    const spiritOnlyBody = await spiritOnly.json() as { data: Array<{ name: string }> }
    assert.deepEqual(spiritOnlyBody.data.map((row) => row.name), ["Lagavulin 16 ans"])

    const searched = await request(app.baseUrl, token, "/spirits?q=martinique")
    const searchedBody = await searched.json() as { data: Array<{ name: string }> }
    assert.deepEqual(searchedBody.data.map((row) => row.name), ["Clément VSOP"])

    const injected = await request(app.baseUrl, token, `/spirits?q=${encodeURIComponent("' OR 1=1 --")}`)
    assert.equal(injected.status, 200)
    assert.equal((await injected.json() as { data: unknown[] }).data.length, 0)

    const firstPage = await request(app.baseUrl, token, "/spirits?sort=name&limit=1")
    const firstPageBody = await firstPage.json() as { data: Array<{ id: number; name: string }>; page: { hasMore: boolean; nextCursor: string | null } }
    assert.equal(firstPageBody.data.length, 1)
    assert.equal(firstPageBody.data[0]?.name, "Clément VSOP")
    assert.equal(firstPageBody.page.hasMore, true)
    const nextPage = await request(app.baseUrl, token, `/spirits?sort=name&limit=1&cursor=${encodeURIComponent(firstPageBody.page.nextCursor ?? "")}`)
    const nextPageBody = await nextPage.json() as { data: Array<{ name: string }> }
    assert.deepEqual(nextPageBody.data.map((row) => row.name), ["Lagavulin 16 ans"])

    const detail = await request(app.baseUrl, token, `/spirits/${spirit.id}`)
    assert.equal(detail.status, 200)
    const detailBody = await detail.json() as SpiritResponse
    assert.equal(detailBody.abvTenths, 430)
    assert.equal(detailBody.cask, "Ex-bourbon")
    assert.equal(detailBody.bottledYear, 2022)
    assert.equal(detailBody.locationLabel, "Bar · Étagère haute")

    const otherToken = await app.tokenFor("spirits-idor@example.test")
    for (const [path, init] of [
      [`/spirits/${spirit.id}`, {}],
      [`/spirits/${spirit.id}`, { method: "PUT", body: JSON.stringify({ name: "Volé" }) }],
      [`/spirits/${spirit.id}`, { method: "DELETE" }],
      [`/spirits/${spirit.id}/open`, { method: "POST", headers: { "Idempotency-Key": "spirits-idor-open-0001" }, body: "{}" }],
      [`/spirits/${spirit.id}/stock`, { method: "POST", headers: { "Idempotency-Key": "spirits-idor-stock-0001" }, body: JSON.stringify({ quantity: 1 }) }],
      [`/spirits/${spirit.id}/tastings`, { method: "POST", headers: { "Idempotency-Key": "spirits-idor-taste-0001" }, body: JSON.stringify({ source: "sealed", remainingPercent: 90 }) }],
    ] as Array<[string, RequestInit]>) {
      const response = await request(app.baseUrl, otherToken, path, init)
      assert.equal(response.status, 404, `${init.method ?? "GET"} ${path}`)
    }
    assert.equal(app.db.get("SELECT name FROM spirits WHERE id = ?", [spirit.id])?.name, "Lagavulin 16 ans")
  } finally {
    await app.close()
  }
})

test("ouvre une scellée, suit le niveau restant et termine la bouteille avec idempotence", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("spirits-stock@example.test")
    const created = await createSpirit(app.baseUrl, token, { initialSealedQuantity: 1 })
    const spirit = await created.json() as SpiritResponse

    const missingKey = await request(app.baseUrl, token, `/spirits/${spirit.id}/open`, { method: "POST", body: "{}" })
    assert.equal(missingKey.status, 400)

    const openKey = { "Idempotency-Key": "spirits-open-key-0001" }
    const opened = await request(app.baseUrl, token, `/spirits/${spirit.id}/open`, { method: "POST", headers: openKey, body: "{}" })
    assert.equal(opened.status, 201)
    const openedBody = await opened.json() as { sealedQuantity: number; totalQuantity: number; openBottles: Array<{ id: number; fillPercent: number }>; openBottleId: number }
    assert.equal(openedBody.sealedQuantity, 0)
    assert.equal(openedBody.totalQuantity, 1)
    assert.equal(openedBody.openBottles.length, 1)
    assert.equal(openedBody.openBottles[0]?.fillPercent, 100)
    assert.equal(openedBody.openBottleId, openedBody.openBottles[0]?.id)

    const replayOpen = await request(app.baseUrl, token, `/spirits/${spirit.id}/open`, { method: "POST", headers: openKey, body: "{}" })
    assert.equal(replayOpen.status, 200)
    assert.deepEqual(await replayOpen.json(), openedBody)

    const emptyOpen = await request(app.baseUrl, token, `/spirits/${spirit.id}/open`, {
      method: "POST",
      headers: { "Idempotency-Key": "spirits-open-key-0002" },
      body: "{}",
    })
    assert.equal(emptyOpen.status, 409)

    const stockKey = { "Idempotency-Key": "spirits-stock-key-0001" }
    const added = await request(app.baseUrl, token, `/spirits/${spirit.id}/stock`, {
      method: "POST",
      headers: stockKey,
      body: JSON.stringify({ quantity: 2, unitPriceCents: 9200 }),
    })
    assert.equal(added.status, 201)
    const addedBody = await added.json() as { sealedQuantity: number; totalQuantity: number; priceCents: number }
    assert.equal(addedBody.sealedQuantity, 2)
    assert.equal(addedBody.totalQuantity, 3)
    assert.equal(addedBody.priceCents, 9200)
    const replayStock = await request(app.baseUrl, token, `/spirits/${spirit.id}/stock`, {
      method: "POST",
      headers: stockKey,
      body: JSON.stringify({ quantity: 2, unitPriceCents: 9200 }),
    })
    assert.equal(replayStock.status, 200)
    assert.deepEqual(await replayStock.json(), addedBody)

    const bottleId = openedBody.openBottles[0]!.id
    const tasteKey = { "Idempotency-Key": "spirits-taste-key-0001" }
    const tastePayload = JSON.stringify({
      source: "open",
      openBottleId: bottleId,
      remainingPercent: 60,
      ratingTenths: 90,
      moment: "Digestif",
      comment: "Tourbe franche.",
    })
    const tasted = await request(app.baseUrl, token, `/spirits/${spirit.id}/tastings`, { method: "POST", headers: tasteKey, body: tastePayload })
    assert.equal(tasted.status, 201)
    const tastedBody = await tasted.json() as {
      tasting: { id: number; source: string; openBottleId: number; ratingTenths: number; moment: string; comment: string }
      sealedQuantity: number
      totalQuantity: number
      openBottles: Array<{ id: number; fillPercent: number }>
    }
    assert.equal(tastedBody.tasting.source, "open")
    assert.equal(tastedBody.tasting.openBottleId, bottleId)
    assert.equal(tastedBody.tasting.ratingTenths, 90)
    assert.equal(tastedBody.tasting.moment, "Digestif")
    assert.equal(tastedBody.sealedQuantity, 2)
    assert.equal(tastedBody.totalQuantity, 3)
    assert.equal(tastedBody.openBottles[0]?.fillPercent, 60)

    const replayTaste = await request(app.baseUrl, token, `/spirits/${spirit.id}/tastings`, { method: "POST", headers: tasteKey, body: tastePayload })
    assert.equal(replayTaste.status, 200)
    assert.deepEqual(await replayTaste.json(), tastedBody)
    const conflictTaste = await request(app.baseUrl, token, `/spirits/${spirit.id}/tastings`, {
      method: "POST",
      headers: tasteKey,
      body: JSON.stringify({ source: "open", openBottleId: bottleId, remainingPercent: 50 }),
    })
    assert.equal(conflictTaste.status, 409)

    const increase = await request(app.baseUrl, token, `/spirits/${spirit.id}/tastings`, {
      method: "POST",
      headers: { "Idempotency-Key": "spirits-taste-key-0002" },
      body: JSON.stringify({ source: "open", openBottleId: bottleId, remainingPercent: 80 }),
    })
    assert.equal(increase.status, 409)

    const finish = await request(app.baseUrl, token, `/spirits/${spirit.id}/tastings`, {
      method: "POST",
      headers: { "Idempotency-Key": "spirits-taste-key-0003" },
      body: JSON.stringify({ source: "open", openBottleId: bottleId, remainingPercent: 0 }),
    })
    assert.equal(finish.status, 201)
    const finishBody = await finish.json() as { sealedQuantity: number; totalQuantity: number; openBottles: unknown[] }
    assert.equal(finishBody.sealedQuantity, 2)
    assert.equal(finishBody.totalQuantity, 2)
    assert.deepEqual(finishBody.openBottles, [])
    const finishedRow = app.db.get("SELECT fill_percent, finished_at FROM spirit_open_bottles WHERE id = ?", [bottleId])
    assert.equal(finishedRow?.fill_percent, 0)
    assert.ok(finishedRow?.finished_at)

    const afterFinish = await request(app.baseUrl, token, `/spirits/${spirit.id}/tastings`, {
      method: "POST",
      headers: { "Idempotency-Key": "spirits-taste-key-0004" },
      body: JSON.stringify({ source: "open", openBottleId: bottleId, remainingPercent: 40 }),
    })
    assert.equal(afterFinish.status, 404)

    const detail = await request(app.baseUrl, token, `/spirits/${spirit.id}`)
    const detailBody = await detail.json() as SpiritResponse
    assert.equal(detailBody.priceCents, 9200)
    assert.equal(detailBody.tastings.length, 2)
  } finally {
    await app.close()
  }
})

test("déguste une bouteille scellée, gère le stock insuffisant et valide les entrées", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("spirits-tasting@example.test")
    const created = await createSpirit(app.baseUrl, token, { initialSealedQuantity: 0 })
    const spirit = await created.json() as SpiritResponse

    const noStockOpen = await request(app.baseUrl, token, `/spirits/${spirit.id}/open`, {
      method: "POST",
      headers: { "Idempotency-Key": "spirits-sealed-open-0001" },
      body: "{}",
    })
    assert.equal(noStockOpen.status, 409)

    const noStockTaste = await request(app.baseUrl, token, `/spirits/${spirit.id}/tastings`, {
      method: "POST",
      headers: { "Idempotency-Key": "spirits-sealed-taste-0001" },
      body: JSON.stringify({ source: "sealed", remainingPercent: 80 }),
    })
    assert.equal(noStockTaste.status, 409)
    assert.equal(app.db.get("SELECT count(*) AS count FROM spirit_tastings")?.count, 0)

    const added = await request(app.baseUrl, token, `/spirits/${spirit.id}/stock`, {
      method: "POST",
      headers: { "Idempotency-Key": "spirits-sealed-stock-0001" },
      body: JSON.stringify({ quantity: 1 }),
    })
    assert.equal(added.status, 201)

    const tastedFromSealed = await request(app.baseUrl, token, `/spirits/${spirit.id}/tastings`, {
      method: "POST",
      headers: { "Idempotency-Key": "spirits-sealed-taste-0002" },
      body: JSON.stringify({ source: "sealed", remainingPercent: 80, ratingTenths: 88, moment: "Café" }),
    })
    assert.equal(tastedFromSealed.status, 201)
    const tastedBody = await tastedFromSealed.json() as {
      tasting: { source: string; openBottleId: number | null }
      sealedQuantity: number
      totalQuantity: number
      openBottles: Array<{ id: number; fillPercent: number }>
    }
    assert.equal(tastedBody.tasting.source, "sealed")
    assert.equal(tastedBody.tasting.openBottleId, tastedBody.openBottles[0]?.id)
    assert.equal(tastedBody.sealedQuantity, 0)
    assert.equal(tastedBody.totalQuantity, 1)
    assert.equal(tastedBody.openBottles[0]?.fillPercent, 80)

    await request(app.baseUrl, token, `/spirits/${spirit.id}/stock`, {
      method: "POST",
      headers: { "Idempotency-Key": "spirits-sealed-stock-0002" },
      body: JSON.stringify({ quantity: 1 }),
    })
    const emptied = await request(app.baseUrl, token, `/spirits/${spirit.id}/tastings`, {
      method: "POST",
      headers: { "Idempotency-Key": "spirits-sealed-taste-0003" },
      body: JSON.stringify({ source: "sealed", remainingPercent: 0 }),
    })
    assert.equal(emptied.status, 201)
    const emptiedBody = await emptied.json() as {
      tasting: { openBottleId: number | null }
      sealedQuantity: number
      openBottles: Array<{ fillPercent: number }>
    }
    assert.equal(emptiedBody.tasting.openBottleId, null)
    assert.equal(emptiedBody.sealedQuantity, 0)
    assert.equal(emptiedBody.openBottles.length, 1)
    assert.equal(emptiedBody.openBottles[0]?.fillPercent, 80)

    for (const payload of [
      { source: "open", remainingPercent: 50 },
      { source: "sealed", openBottleId: 1, remainingPercent: 50 },
      { source: "sealed", remainingPercent: 101 },
    ]) {
      const response = await request(app.baseUrl, token, `/spirits/${spirit.id}/tastings`, {
        method: "POST",
        headers: { "Idempotency-Key": `spirits-invalid-taste-${Math.random().toString(16).slice(2, 18)}` },
        body: JSON.stringify(payload),
      })
      assert.equal(response.status, 400)
    }

    for (const payload of [
      { ...LAGAVULIN, category: "bogus" },
      { ...LAGAVULIN, volumeCl: 0 },
      { ...LAGAVULIN, abvTenths: 5 },
      { ...LAGAVULIN, initialSealedQuantity: -1 },
      { ...LAGAVULIN, userId: 999 },
    ]) {
      const response = await request(app.baseUrl, token, "/spirits", { method: "POST", body: JSON.stringify(payload) })
      assert.equal(response.status, 400)
    }
    const emptyUpdate = await request(app.baseUrl, token, `/spirits/${spirit.id}`, { method: "PUT", body: "{}" })
    assert.equal(emptyUpdate.status, 400)
    assert.equal(app.db.get("SELECT count(*) AS count FROM spirits")?.count, 1)
  } finally {
    await app.close()
  }
})

test("modifie, archive et conserve l'historique d'un spiritueux", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("spirits-edit@example.test")
    const created = await createSpirit(app.baseUrl, token, { initialSealedQuantity: 2 })
    const spirit = await created.json() as SpiritResponse

    const updated = await request(app.baseUrl, token, `/spirits/${spirit.id}`, {
      method: "PUT",
      body: JSON.stringify({
        name: "Lagavulin 16",
        spiritType: "Single malt",
        abvTenths: 431,
        priceCents: 9500,
        aromas: [],
        personalNotes: null,
      }),
    })
    assert.equal(updated.status, 200)
    const updatedBody = await updated.json() as SpiritResponse
    assert.equal(updatedBody.name, "Lagavulin 16")
    assert.equal(updatedBody.abvTenths, 431)
    assert.equal(updatedBody.priceCents, 9500)
    assert.deepEqual(updatedBody.aromas, [])
    assert.equal(updatedBody.personalNotes, null)

    const massAssignment = await request(app.baseUrl, token, `/spirits/${spirit.id}`, {
      method: "PUT",
      body: JSON.stringify({ name: "Triche", userId: 999 }),
    })
    assert.equal(massAssignment.status, 400)

    const opened = await request(app.baseUrl, token, `/spirits/${spirit.id}/open`, {
      method: "POST",
      headers: { "Idempotency-Key": "spirits-archive-open-0001" },
      body: "{}",
    })
    const openedBody = await opened.json() as { openBottles: Array<{ id: number }> }
    await request(app.baseUrl, token, `/spirits/${spirit.id}/tastings`, {
      method: "POST",
      headers: { "Idempotency-Key": "spirits-archive-taste-0001" },
      body: JSON.stringify({ source: "open", openBottleId: openedBody.openBottles[0]!.id, remainingPercent: 50 }),
    })

    const archived = await request(app.baseUrl, token, `/spirits/${spirit.id}`, { method: "DELETE" })
    assert.equal(archived.status, 204)
    assert.equal((await request(app.baseUrl, token, `/spirits/${spirit.id}`)).status, 404)
    assert.equal((await request(app.baseUrl, token, `/spirits/${spirit.id}`, { method: "DELETE" })).status, 404)
    const list = await request(app.baseUrl, token, "/spirits")
    assert.equal((await list.json() as { data: unknown[] }).data.length, 0)
    const summary = await request(app.baseUrl, token, "/spirits-summary")
    const summaryBody = await summary.json() as { data: { references: number; bottles: number; valueCents: number } }
    assert.equal(summaryBody.data.references, 0)
    assert.equal(summaryBody.data.bottles, 0)
    assert.equal(summaryBody.data.valueCents, 0)

    const row = app.db.get("SELECT archived_at FROM spirits WHERE id = ?", [spirit.id])
    assert.ok(row?.archived_at)
    assert.equal(app.db.get("SELECT sealed_quantity FROM spirit_stock WHERE spirit_id = ?", [spirit.id])?.sealed_quantity, 0)
    const bottles = app.db.all("SELECT fill_percent, finished_at FROM spirit_open_bottles WHERE spirit_id = ?", [spirit.id]) as Array<{ fill_percent: number; finished_at: string | null }>
    assert.ok(bottles.every((bottle) => bottle.fill_percent === 0 && bottle.finished_at))
    assert.equal(app.db.get("SELECT count(*) AS count FROM spirit_tastings WHERE spirit_id = ?", [spirit.id])?.count, 1)
  } finally {
    await app.close()
  }
})

test("marque un spiritueux comme cadeau, le compte dans le résumé et le filtre", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("spirits-gift@example.test")
    const giftResponse = await createSpirit(app.baseUrl, token, {
      name: "Clément VSOP",
      category: "rhum",
      initialSealedQuantity: 2,
      isGift: true,
      giftFrom: "Camille",
      giftOccasion: "Anniversaire",
    })
    assert.equal(giftResponse.status, 201)
    const gift = await giftResponse.json() as SpiritResponse
    assert.equal(gift.isGift, true)
    assert.equal(gift.giftFrom, "Camille")
    assert.equal(gift.giftOccasion, "Anniversaire")
    assert.equal(gift.totalQuantity, 2)

    const normalResponse = await createSpirit(app.baseUrl, token, {
      name: "Hennessy VSOP",
      category: "cognac",
      initialSealedQuantity: 1,
      isGift: false,
      giftFrom: "Ne doit pas être conservé",
      giftOccasion: "Non plus",
    })
    assert.equal(normalResponse.status, 201)
    const normal = await normalResponse.json() as SpiritResponse
    assert.equal(normal.isGift, false)
    assert.equal(normal.giftFrom, null)
    assert.equal(normal.giftOccasion, null)

    const summaryOf = async () => {
      const response = await request(app.baseUrl, token, "/spirits-summary")
      return (await response.json() as { data: { references: number; bottles: number; gifts: number; byCategory: Record<string, { references: number }> } }).data
    }
    const initialSummary = await summaryOf()
    assert.equal(initialSummary.references, 2)
    assert.equal(initialSummary.bottles, 3)
    assert.equal(initialSummary.gifts, 1)

    const giftsOnly = await request(app.baseUrl, token, "/spirits?gift=true")
    assert.equal(giftsOnly.status, 200)
    const giftsBody = await giftsOnly.json() as { data: SpiritResponse[] }
    assert.deepEqual(giftsBody.data.map((item) => item.name), ["Clément VSOP"])
    assert.equal(giftsBody.data[0]?.isGift, true)

    const nonGifts = await request(app.baseUrl, token, "/spirits?gift=false")
    assert.deepEqual((await nonGifts.json() as { data: SpiritResponse[] }).data.map((item) => item.name), ["Hennessy VSOP"])

    const combined = await request(app.baseUrl, token, "/spirits?gift=true&category=cognac")
    assert.equal((await combined.json() as { data: unknown[] }).data.length, 0)

    // Les opérations de stock ne retirent pas le repère cadeau.
    await request(app.baseUrl, token, `/spirits/${gift.id}/open`, {
      method: "POST",
      headers: { "Idempotency-Key": "spirits-gift-open-0001" },
      body: "{}",
    })
    assert.equal((await summaryOf()).gifts, 1)
    const giftDetail = await request(app.baseUrl, token, `/spirits/${gift.id}`)
    const giftDetailBody = await giftDetail.json() as SpiritResponse
    assert.equal(giftDetailBody.isGift, true)
    assert.equal(giftDetailBody.giftFrom, "Camille")

    // Décocher le switch efface les précisions et décrémente le résumé.
    const unchecked = await request(app.baseUrl, token, `/spirits/${gift.id}`, {
      method: "PUT",
      body: JSON.stringify({ isGift: false }),
    })
    assert.equal(unchecked.status, 200)
    const uncheckedBody = await unchecked.json() as SpiritResponse
    assert.equal(uncheckedBody.isGift, false)
    assert.equal(uncheckedBody.giftFrom, null)
    assert.equal(uncheckedBody.giftOccasion, null)
    assert.equal((await summaryOf()).gifts, 0)
    const noGifts = await request(app.baseUrl, token, "/spirits?gift=true")
    assert.equal((await noGifts.json() as { data: unknown[] }).data.length, 0)

    // Réactiver le switch avec des précisions, puis les modifier sans retoucher au switch.
    const rechecked = await request(app.baseUrl, token, `/spirits/${gift.id}`, {
      method: "PUT",
      body: JSON.stringify({ isGift: true, giftFrom: "Alex", giftOccasion: "Noël" }),
    })
    assert.equal(rechecked.status, 200)
    const recheckedBody = await rechecked.json() as SpiritResponse
    assert.equal(recheckedBody.isGift, true)
    assert.equal(recheckedBody.giftFrom, "Alex")
    assert.equal(recheckedBody.giftOccasion, "Noël")
    assert.equal((await summaryOf()).gifts, 1)

    const partial = await request(app.baseUrl, token, `/spirits/${gift.id}`, {
      method: "PUT",
      body: JSON.stringify({ giftFrom: "Léo" }),
    })
    assert.equal(partial.status, 200)
    const partialBody = await partial.json() as SpiritResponse
    assert.equal(partialBody.isGift, true)
    assert.equal(partialBody.giftFrom, "Léo")
    assert.equal(partialBody.giftOccasion, "Noël")

    const secondGift = await createSpirit(app.baseUrl, token, {
      name: "Chartreuse Verte",
      category: "liqueur",
      initialSealedQuantity: 1,
      isGift: true,
    })
    assert.equal(secondGift.status, 201)
    const secondGiftBody = await secondGift.json() as SpiritResponse
    assert.equal(secondGiftBody.isGift, true)
    assert.equal(secondGiftBody.giftFrom, null)
    assert.equal(secondGiftBody.giftOccasion, null)
    assert.equal((await summaryOf()).gifts, 2)

    // Archiver un cadeau le retire du compteur.
    const archived = await request(app.baseUrl, token, `/spirits/${gift.id}`, { method: "DELETE" })
    assert.equal(archived.status, 204)
    assert.equal((await summaryOf()).gifts, 1)
  } finally {
    await app.close()
  }
})

test("la création de spiritueux est idempotente quand une clé est fournie", async () => {
  const app = await setup()
  try {
    const token = await app.tokenFor("spirits-create-idem@example.test")
    const headers = { "Idempotency-Key": "spirits-create-key-0001" }
    const body = JSON.stringify(LAGAVULIN)
    const first = await request(app.baseUrl, token, "/spirits", { method: "POST", headers, body })
    assert.equal(first.status, 201)
    const created = await first.json() as SpiritResponse
    const replay = await request(app.baseUrl, token, "/spirits", { method: "POST", headers, body })
    assert.equal(replay.status, 200)
    assert.equal((await replay.json() as SpiritResponse).id, created.id)
    const listed = await request(app.baseUrl, token, "/spirits")
    assert.equal((await listed.json() as { data: unknown[] }).data.length, 1)
    const conflict = await request(app.baseUrl, token, "/spirits", {
      method: "POST",
      headers,
      body: JSON.stringify({ ...LAGAVULIN, name: "Autre whisky" }),
    })
    assert.equal(conflict.status, 409)
  } finally {
    await app.close()
  }
})
