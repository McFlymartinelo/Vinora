import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import express from "express"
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
      appName: "VINORA insights tests",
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
    res.status(status).json({ error: details.message ?? "Erreur serveur.", code: details.code ?? "server_error" })
  })
  const server = app.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Serveur de test indisponible")
  const baseUrl = `http://127.0.0.1:${address.port}/api`
  const tokenFor = async (email: string, displayName?: string) => {
    const result = await auth.register({ email, password: "TastingPassword!234", code: registrationCode, displayName })
    const issued = result as { session?: { token: string } }
    if (!issued.session) throw new Error("Session absente")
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

function seedCellar(db: ReturnType<typeof openDatabase>["db"], email: string) {
  const owner = db.get("SELECT id FROM aura_users WHERE email = ?", [email]) as { id: number }
  const now = new Date().toISOString()
  const wineId = db.run(
    `INSERT INTO wines (user_id, name, region, color, wine_type, vintage_year, drink_from_year, drink_to_year, created_at, updated_at)
     VALUES (?, ?, ?, 'red', 'still', 2020, 2020, 2030, ?, ?)`,
    [owner.id, "Château Test 2020", "Bordeaux", now, now],
  ).lastInsertRowid
  db.run("INSERT INTO wine_grapes (wine_id, user_id, grape_name) VALUES (?, ?, 'Merlot')", [wineId, owner.id])
  const otherId = db.run(
    `INSERT INTO wines (user_id, name, region, color, wine_type, vintage_year, drink_from_year, drink_to_year, created_at, updated_at)
     VALUES (?, ?, ?, 'white', 'still', 2022, 2023, 2032, ?, ?)`,
    [owner.id, "Domaine Blanc 2022", "Loire", now, now],
  ).lastInsertRowid
  db.run("INSERT INTO wine_grapes (wine_id, user_id, grape_name) VALUES (?, ?, 'Chenin Blanc')", [otherId, owner.id])
  const purchaseId = db.run(
    "INSERT INTO purchases (user_id, purchased_on, created_at) VALUES (?, '2024-02-01', ?)",
    [owner.id, now],
  ).lastInsertRowid
  const lineId = db.run(
    `INSERT INTO purchase_lines (user_id, purchase_id, wine_id, quantity_received, unit_price_cents, created_at)
     VALUES (?, ?, ?, 2, 1500, ?)`,
    [owner.id, purchaseId, wineId, now],
  ).lastInsertRowid
  const locationId = db.run(
    "INSERT INTO locations (user_id, name, kind, created_at, updated_at) VALUES (?, 'Casier', 'rack', ?, ?)",
    [owner.id, now, now],
  ).lastInsertRowid
  const positionId = db.run(
    `INSERT INTO stock_positions (user_id, purchase_line_id, wine_id, location_id, quantity_on_hand, created_at, updated_at)
     VALUES (?, ?, ?, ?, 2, ?, ?)`,
    [owner.id, lineId, wineId, locationId, now, now],
  ).lastInsertRowid
  db.run(
    `INSERT INTO tastings (user_id, wine_id, stock_position_id, quantity_consumed, tasted_at, rating_tenths, created_at)
     VALUES (?, ?, ?, 1, ?, 82, ?)`,
    [owner.id, wineId, positionId, now, now],
  )
  return { ownerId: owner.id, wineId: Number(wineId) }
}

test("quiz, bingo, calendrier et bilan dérivent de la cave réelle", async () => {
  const app = await setup()
  try {
    const ownerToken = await app.tokenFor("insights@example.test", "Camille")
    const { wineId } = seedCellar(app.db, "insights@example.test")

    const quiz = await request(app.baseUrl, ownerToken, "/games/quiz")
    assert.equal(quiz.status, 200)
    const quizPayload = await quiz.json() as { questions: Array<{ choices: string[]; answerIndex: number; explanation: string }> }
    assert.ok(quizPayload.questions.length > 0)
    for (const question of quizPayload.questions) {
      assert.equal(question.choices.length, 4)
      assert.ok(question.answerIndex >= 0 && question.answerIndex < 4)
      assert.equal(new Set(question.choices).size, 4)
      assert.ok(question.explanation.length > 0)
    }
    assert.ok(quizPayload.questions.some((question) => question.choices.some((choice) => ["Merlot", "Bordeaux", "2020", "Loire", "Chenin Blanc"].includes(choice))))

    const bingo = await request(app.baseUrl, ownerToken, "/games/bingo")
    assert.equal(bingo.status, 200)
    const bingoPayload = await bingo.json() as { cells: Array<{ label: string; done: boolean }>; completedCount: number; total: number }
    assert.equal(bingoPayload.total, 16)
    assert.equal(bingoPayload.cells.length, 16)
    assert.ok(bingoPayload.completedCount >= 1)
    assert.ok(bingoPayload.cells.find((cell) => cell.label === "Merlot")?.done)

    const calendar = await request(app.baseUrl, ownerToken, "/calendar")
    assert.equal(calendar.status, 200)
    const calendarPayload = await calendar.json() as { years: Array<{ year: number; events: Array<{ wineId: number; kind: string }> }> }
    assert.equal(calendarPayload.years.length, 8)
    assert.ok(calendarPayload.years.every((year) => year.year > 2010))
    assert.ok(calendarPayload.years.some((year) => year.events.some((event) => event.wineId === wineId && event.kind === "closing")))

    const health = await request(app.baseUrl, ownerToken, "/cellar-health")
    assert.equal(health.status, 200)
    const healthPayload = await health.json() as { score: number; dimensions: Array<{ key: string; score: number }> }
    assert.ok(healthPayload.score > 0 && healthPayload.score <= 100)
    assert.equal(healthPayload.dimensions.length, 6)
  } finally {
    await app.close()
  }
})

test("partage : invitation, lecture seule, révocation et isolation entre comptes", async () => {
  const app = await setup()
  try {
    const ownerToken = await app.tokenFor("owner@example.test", "Hôte")
    const guestToken = await app.tokenFor("guest@example.test", "Invité")
    const strangerToken = await app.tokenFor("stranger@example.test", "Intrus")
    const { wineId } = seedCellar(app.db, "owner@example.test")

    const inviteResponse = await request(app.baseUrl, ownerToken, "/friends/invites", {
      method: "POST", body: JSON.stringify({ label: "Famille" }),
    })
    assert.equal(inviteResponse.status, 201)
    const invite = await inviteResponse.json() as { code: string }
    assert.match(invite.code, /^[0-9A-F]{16}$/)

    const badJoin = await request(app.baseUrl, strangerToken, "/friends/join", {
      method: "POST", body: JSON.stringify({ code: "0000000000000000" }),
    })
    assert.equal(badJoin.status, 404)

    const selfJoin = await request(app.baseUrl, ownerToken, "/friends/join", {
      method: "POST", body: JSON.stringify({ code: invite.code }),
    })
    assert.equal(selfJoin.status, 400)

    const join = await request(app.baseUrl, guestToken, "/friends/join", {
      method: "POST", body: JSON.stringify({ code: invite.code }),
    })
    assert.equal(join.status, 201)
    const joined = await join.json() as { id: number; ownerId: number }
    assert.ok(joined.id > 0)

    const duplicate = await request(app.baseUrl, guestToken, "/friends/join", {
      method: "POST", body: JSON.stringify({ code: invite.code }),
    })
    assert.equal(duplicate.status, 409)

    const ownerList = await request(app.baseUrl, ownerToken, "/friends")
    assert.equal(ownerList.status, 200)
    const ownerPayload = await ownerList.json() as { outgoing: Array<{ friendId: number }>; incoming: unknown[]; invites: Array<{ code: string }> }
    assert.equal(ownerPayload.outgoing.length, 1)
    assert.equal(ownerPayload.incoming.length, 0)
    assert.equal(ownerPayload.invites.length, 1)
    assert.equal(ownerPayload.invites[0]?.code, invite.code)

    const guestList = await request(app.baseUrl, guestToken, "/friends")
    const guestPayload = await guestList.json() as { incoming: Array<{ friendId: number; displayName: string }> }
    assert.equal(guestPayload.incoming.length, 1)
    assert.equal(guestPayload.incoming[0]?.displayName, "Hôte")

    const forbidden = await request(app.baseUrl, strangerToken, `/friends/${joined.id}/summary`)
    assert.equal(forbidden.status, 404)

    const summary = await request(app.baseUrl, guestToken, `/friends/${joined.id}/summary`)
    assert.equal(summary.status, 200)
    const summaryPayload = await summary.json() as { displayName: string; bottlesCount: number; topWines: Array<{ id: number }> }
    assert.equal(summaryPayload.displayName, "Hôte")
    assert.equal(summaryPayload.bottlesCount, 2)
    assert.ok(summaryPayload.topWines.some((wine) => wine.id === wineId))

    const bottle = await request(app.baseUrl, guestToken, `/friends/${joined.id}/bottles/${wineId}`)
    assert.equal(bottle.status, 200)
    const bottlePayload = await bottle.json() as { name: string }
    assert.equal(bottlePayload.name, "Château Test 2020")

    const editAttempt = await request(app.baseUrl, guestToken, `/bottles/${wineId}`, {
      method: "PATCH", body: JSON.stringify({ name: "Piraté" }),
    })
    assert.equal(editAttempt.status, 404)

    const revoke = await request(app.baseUrl, guestToken, `/friends/${joined.id}`, { method: "DELETE" })
    assert.equal(revoke.status, 204)
    assert.equal((await request(app.baseUrl, guestToken, `/friends/${joined.id}/summary`)).status, 404)

    const rejoin = await request(app.baseUrl, guestToken, "/friends/join", {
      method: "POST", body: JSON.stringify({ code: invite.code }),
    })
    assert.equal(rejoin.status, 201)

    const revokeInvite = await request(app.baseUrl, ownerToken, `/friends/invites/${invite.code}`, { method: "DELETE" })
    assert.equal(revokeInvite.status, 204)
    assert.equal((await request(app.baseUrl, strangerToken, "/friends/join", {
      method: "POST", body: JSON.stringify({ code: invite.code }),
    })).status, 404)
  } finally {
    await app.close()
  }
})
