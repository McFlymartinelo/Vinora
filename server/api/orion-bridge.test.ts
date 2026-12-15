import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import express from "express"
import test from "node:test"
import { openDatabase } from "../db/migrations.js"
import { createOrionBridgeRouter } from "./orion-bridge.js"

async function setup(token = randomBytes(32).toString("base64url")) {
  const { db } = openDatabase({ file: ":memory:" })
  const app = express()
  app.use("/api/integrations/orion", createOrionBridgeRouter({ db, token }))
  const server = app.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Échec du démarrage du serveur de test")
  const baseUrl = `http://127.0.0.1:${address.port}/api/integrations/orion`
  const close = async () => {
    server.close()
    await once(server, "close")
    db.close()
  }
  return { db, token, baseUrl, close }
}

function seedStock(db: ReturnType<typeof openDatabase>["db"]) {
  const now = "2026-12-15T10:00:00.000Z"
  db.run(
    "INSERT INTO aura_users (email, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?)",
    ["owner@example.test", "x".repeat(30), now, now],
  )
  db.run(
    "INSERT INTO locations (user_id, name, kind, created_at, updated_at) VALUES (?, ?, 'cellar', ?, ?)",
    [1, "Cave", now, now],
  )
  const addWine = (name: string, quantity: number, archivedAt: string | null = null) => {
    const wine = db.run(
      `INSERT INTO wines
        (user_id, name, color, wine_type, drink_from_year, drink_to_year, created_at, updated_at, archived_at)
       VALUES (1, ?, 'red', 'still', 2025, 2032, ?, ?, ?)`,
      [name, now, now, archivedAt],
    )
    if (quantity <= 0) return
    const purchase = db.run(
      "INSERT INTO purchases (user_id, purchased_on, created_at) VALUES (1, '2026-12-15', ?)",
      [now],
    )
    const line = db.run(
      `INSERT INTO purchase_lines (user_id, purchase_id, wine_id, quantity_received, created_at)
       VALUES (1, ?, ?, ?, ?)`,
      [purchase.lastInsertRowid, wine.lastInsertRowid, quantity, now],
    )
    db.run(
      `INSERT INTO stock_positions
        (user_id, purchase_line_id, wine_id, location_id, quantity_on_hand, created_at, updated_at)
       VALUES (1, ?, ?, 1, ?, ?, ?)`,
      [line.lastInsertRowid, wine.lastInsertRowid, quantity, now, now],
    )
  }
  addWine("Vin A", 4)
  addWine("Vin B", 2)
  addWine("Vin archivé", 5, now)
}

test("refuse l’accès sans jeton ou avec un mauvais jeton", async () => {
  const app = await setup()
  try {
    const missing = await fetch(`${app.baseUrl}/summary`)
    assert.equal(missing.status, 401)
    const wrong = await fetch(`${app.baseUrl}/summary`, {
      headers: { Authorization: `Bearer ${randomBytes(32).toString("base64url")}` },
    })
    assert.equal(wrong.status, 401)
  } finally {
    await app.close()
  }
})

test("retourne le nombre de bouteilles et de références des vins actifs", async () => {
  const app = await setup()
  try {
    seedStock(app.db)
    const response = await fetch(`${app.baseUrl}/summary`, {
      headers: { Authorization: `Bearer ${app.token}` },
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("cache-control"), "no-store")
    const body = await response.json() as { bottlesCount: number; referenceCount: number; updatedAt: string }
    assert.equal(body.bottlesCount, 6)
    assert.equal(body.referenceCount, 2)
    assert.ok(Number.isFinite(Date.parse(body.updatedAt)))
  } finally {
    await app.close()
  }
})

test("retourne zéro sur une cave vide", async () => {
  const app = await setup()
  try {
    const response = await fetch(`${app.baseUrl}/summary`, {
      headers: { Authorization: `Bearer ${app.token}` },
    })
    assert.equal(response.status, 200)
    const body = await response.json() as { bottlesCount: number; referenceCount: number }
    assert.equal(body.bottlesCount, 0)
    assert.equal(body.referenceCount, 0)
  } finally {
    await app.close()
  }
})
