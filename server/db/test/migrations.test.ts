import assert from "node:assert/strict"
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import test from "node:test"
import { createSqliteDb } from "../../../src/aura/auth/server/adapters/sqlite.mjs"
import { openDatabase, runMigrations } from "../migrations.js"

const AUTH_SCHEMA = readFileSync(resolve("src/aura/auth/server/schema.sql"), "utf8")
const NOTIFY_SCHEMA = readFileSync(resolve("src/aura/notify/server/schema.sql"), "utf8")
const MIGRATIONS = resolve("server/db/migrations")
const TOTAL = readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql")).length

function temporaryDirectory() {
  return mkdtempSync(join(tmpdir(), "vinora-db-test-"))
}

function seedUser(db: ReturnType<typeof createSqliteDb>, email = "owner@example.test") {
  const result = db.run(
    `INSERT INTO aura_users (email, password_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?)`,
    [email, "scrypt$test-hash-long-enough", new Date().toISOString(), new Date().toISOString()],
  )
  return result.lastInsertRowid
}

test("applique les migrations une fois et garde les données à la réouverture", () => {
  const directory = temporaryDirectory()
  const file = join(directory, "vinora.sqlite")
  try {
    const first = openDatabase({ file, migrationsDirectory: MIGRATIONS })
    assert.deepEqual(first.migrations, { applied: TOTAL, total: TOTAL })
    const ownerId = seedUser(first.db)
    first.db.run(
      `INSERT INTO wines
         (user_id, name, color, wine_type, drink_from_year, drink_to_year, created_at, updated_at)
       VALUES (?, ?, 'red', 'still', 2025, 2032, ?, ?)`,
      [ownerId, "Cuvée de test", new Date().toISOString(), new Date().toISOString()],
    )
    first.db.close()

    const second = openDatabase({ file, migrationsDirectory: MIGRATIONS })
    assert.deepEqual(second.migrations, { applied: 0, total: TOTAL })
    assert.equal(second.db.get("SELECT count(*) AS count FROM aura_users")?.count, 1)
    assert.equal(second.db.get("SELECT name FROM wines WHERE user_id = ?", [ownerId])?.name, "Cuvée de test")
    assert.equal(second.db.all("SELECT version FROM schema_migrations ORDER BY version").length, TOTAL)
    second.db.close()
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("ajoute la catégorie champagne sans perdre les bouteilles existantes", () => {
  const directory = temporaryDirectory()
  const file = join(directory, "vinora.sqlite")
  const previousMigrations = join(directory, "previous-migrations")
  try {
    mkdirSync(previousMigrations)
    const files = readdirSync(MIGRATIONS).sort()
    for (const name of files.filter((name) => name < "0005")) {
      copyFileSync(join(MIGRATIONS, name), join(previousMigrations, name))
    }

    const now = new Date().toISOString()
    const before = openDatabase({ file, migrationsDirectory: previousMigrations })
    const ownerId = seedUser(before.db)
    before.db.run(
      `INSERT INTO wines
         (user_id, name, color, wine_type, drink_from_year, drink_to_year, created_at, updated_at)
       VALUES (?, ?, 'white', 'sparkling', 2025, 2032, ?, ?)`,
      [ownerId, "Cuvée existante", now, now],
    )
    before.db.run("INSERT INTO wine_grapes (wine_id, user_id, grape_name) VALUES (1, ?, 'Chardonnay')", [ownerId])
    before.db.close()

    const after = openDatabase({ file, migrationsDirectory: MIGRATIONS })
    assert.deepEqual(after.migrations, { applied: TOTAL - 4, total: TOTAL })
    assert.equal(after.db.get("SELECT wine_type FROM wines WHERE name = 'Cuvée existante'")?.wine_type, "sparkling")
    assert.equal(after.db.get("SELECT grape_name FROM wine_grapes WHERE wine_id = 1")?.grape_name, "Chardonnay")
    assert.deepEqual(
      after.db.all("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'wines' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .map((index: { name: string }) => index.name),
      ["idx_wines_catalog", "idx_wines_owner_color", "idx_wines_owner_drink_window", "idx_wines_owner_name"],
    )
    assert.ok(after.db.all("PRAGMA foreign_key_list(wine_grapes)").every((fk: { table: string }) => fk.table === "wines"))

    after.db.run(
      `INSERT INTO wines
         (user_id, name, color, wine_type, drink_from_year, drink_to_year, created_at, updated_at)
       VALUES (?, ?, 'white', 'champagne', 2025, 2032, ?, ?)`,
      [ownerId, "Champagne", now, now],
    )
    assert.equal(after.db.get("SELECT wine_type FROM wines WHERE name = 'Champagne'")?.wine_type, "champagne")
    assert.throws(() => after.db.run(
      `INSERT INTO wines
         (user_id, name, color, wine_type, drink_from_year, drink_to_year, created_at, updated_at)
       VALUES (?, ?, 'white', 'bogus', 2025, 2032, ?, ?)`,
      [ownerId, "Invalide", now, now],
    ), /CHECK constraint failed/)
    assert.deepEqual(after.db.all("PRAGMA foreign_key_check"), [])
    after.db.close()
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("importe sans perte un fichier créé par le bootstrap Aura précédent", () => {
  const directory = temporaryDirectory()
  const file = join(directory, "legacy.sqlite")
  const legacy = createSqliteDb({ file, migrate: false })
  try {
    legacy.exec(AUTH_SCHEMA)
    legacy.exec(NOTIFY_SCHEMA)
    const ownerId = seedUser(legacy, "legacy@example.test")
    legacy.run(
      `INSERT INTO aura_notification_schedule
         (user_id, key, at, title, body, attempts, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`,
      [ownerId, "legacy-reminder", new Date().toISOString(), "Rappel", "À voir", new Date().toISOString()],
    )
  } finally {
    legacy.close()
  }

  try {
    const migrated = openDatabase({ file, migrationsDirectory: MIGRATIONS })
    assert.equal(migrated.db.get("SELECT email FROM aura_users WHERE id = 1")?.email, "legacy@example.test")
    assert.equal(migrated.db.get("SELECT key FROM aura_notification_schedule WHERE user_id = 1")?.key, "legacy-reminder")
    assert.equal(migrated.db.get("SELECT count(*) AS count FROM wines")?.count, 0)
    migrated.db.close()
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("contraintes métier refusent les propriétaires croisés et les stocks négatifs", () => {
  const { db } = openDatabase({ file: ":memory:", migrationsDirectory: MIGRATIONS })
  try {
    const ownerId = seedUser(db)
    const otherOwnerId = seedUser(db, "other@example.test")
    const now = new Date().toISOString()
    const wineId = db.run(
      `INSERT INTO wines
         (user_id, name, color, wine_type, drink_from_year, drink_to_year, created_at, updated_at)
       VALUES (?, 'Vin rouge', 'red', 'still', 2024, 2030, ?, ?)`,
      [ownerId, now, now],
    ).lastInsertRowid
    const purchaseId = db.run(
      "INSERT INTO purchases (user_id, purchased_on, created_at) VALUES (?, '2026-01-01', ?)",
      [ownerId, now],
    ).lastInsertRowid
    const lineId = db.run(
      `INSERT INTO purchase_lines (user_id, purchase_id, wine_id, quantity_received, unit_price_cents, created_at)
       VALUES (?, ?, ?, 2, 1200, ?)`,
      [ownerId, purchaseId, wineId, now],
    ).lastInsertRowid
    const locationId = db.run(
      "INSERT INTO locations (user_id, name, kind, created_at, updated_at) VALUES (?, 'Casier A', 'rack', ?, ?)",
      [ownerId, now, now],
    ).lastInsertRowid

    assert.throws(() => db.run(
      `INSERT INTO stock_positions (user_id, purchase_line_id, wine_id, location_id, quantity_on_hand, created_at, updated_at)
       VALUES (?, ?, ?, ?, -1, ?, ?)`,
      [ownerId, lineId, wineId, locationId, now, now],
    ), /CHECK constraint failed/)

    const foreignLocationId = db.run(
      "INSERT INTO locations (user_id, name, kind, created_at, updated_at) VALUES (?, 'Casier B', 'rack', ?, ?)",
      [otherOwnerId, now, now],
    ).lastInsertRowid
    assert.throws(() => db.run(
      `INSERT INTO stock_positions (user_id, purchase_line_id, wine_id, location_id, quantity_on_hand, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [ownerId, lineId, wineId, foreignLocationId, now, now],
    ), /FOREIGN KEY constraint failed/)
  } finally {
    db.close()
  }
})

test("le journal de mouvements est append-only", () => {
  const { db } = openDatabase({ file: ":memory:", migrationsDirectory: MIGRATIONS })
  try {
    const ownerId = seedUser(db)
    const now = new Date().toISOString()
    const wineId = db.run(
      `INSERT INTO wines (user_id, name, color, wine_type, drink_from_year, drink_to_year, created_at, updated_at)
       VALUES (?, 'Vin témoin', 'white', 'still', 2024, 2030, ?, ?)`,
      [ownerId, now, now],
    ).lastInsertRowid
    const purchaseId = db.run(
      "INSERT INTO purchases (user_id, purchased_on, created_at) VALUES (?, '2026-02-01', ?)",
      [ownerId, now],
    ).lastInsertRowid
    const lineId = db.run(
      `INSERT INTO purchase_lines (user_id, purchase_id, wine_id, quantity_received, created_at)
       VALUES (?, ?, ?, 1, ?)`,
      [ownerId, purchaseId, wineId, now],
    ).lastInsertRowid
    const locationId = db.run(
      "INSERT INTO locations (user_id, name, kind, created_at, updated_at) VALUES (?, 'Étagère', 'shelf', ?, ?)",
      [ownerId, now, now],
    ).lastInsertRowid
    const positionId = db.run(
      `INSERT INTO stock_positions (user_id, purchase_line_id, wine_id, location_id, quantity_on_hand, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [ownerId, lineId, wineId, locationId, now, now],
    ).lastInsertRowid
    const movementId = db.run(
      `INSERT INTO stock_movements (user_id, wine_id, stock_position_id, movement_type, quantity_delta, created_at)
       VALUES (?, ?, ?, 'receipt', 1, ?)`,
      [ownerId, wineId, positionId, now],
    ).lastInsertRowid

    assert.throws(
      () => db.run("UPDATE stock_movements SET quantity_delta = 0 WHERE id = ?", [movementId]),
      /append-only/,
    )
    assert.throws(
      () => db.run("DELETE FROM stock_movements WHERE id = ?", [movementId]),
      /append-only/,
    )
  } finally {
    db.close()
  }
})

test("les spiritueux isolent les propriétaires et bornent stock et niveaux", () => {
  const { db } = openDatabase({ file: ":memory:", migrationsDirectory: MIGRATIONS })
  try {
    const ownerId = seedUser(db)
    const otherId = seedUser(db, "other-spirit@example.test")
    const now = new Date().toISOString()
    const spiritId = db.run(
      `INSERT INTO spirits (user_id, name, category, created_at, updated_at)
       VALUES (?, 'Lagavulin 16 ans', 'whisky', ?, ?)`,
      [ownerId, now, now],
    ).lastInsertRowid
    db.run(
      "INSERT INTO spirit_stock (spirit_id, user_id, sealed_quantity, updated_at) VALUES (?, ?, 2, ?)",
      [spiritId, ownerId, now],
    )
    assert.throws(
      () => db.run("UPDATE spirit_stock SET sealed_quantity = -1 WHERE spirit_id = ?", [spiritId]),
      /CHECK constraint failed/,
    )
    assert.throws(
      () => db.run("UPDATE spirits SET is_gift = 2 WHERE id = ?", [spiritId]),
      /CHECK constraint failed/,
    )
    assert.equal(db.get("SELECT is_gift FROM spirits WHERE id = ?", [spiritId])?.is_gift, 0)
    assert.throws(
      () => db.run(
        `INSERT INTO spirits (user_id, name, category, created_at, updated_at)
         VALUES (?, 'Catégorie libre', 'bogus', ?, ?)`,
        [ownerId, now, now],
      ),
      /CHECK constraint failed/,
    )
    const bottleId = db.run(
      `INSERT INTO spirit_open_bottles (user_id, spirit_id, fill_percent, opened_at, created_at, updated_at)
       VALUES (?, ?, 45, ?, ?, ?)`,
      [ownerId, spiritId, now, now, now],
    ).lastInsertRowid
    assert.throws(
      () => db.run(
        `INSERT INTO spirit_open_bottles (user_id, spirit_id, fill_percent, opened_at, created_at, updated_at)
         VALUES (?, ?, 0, ?, ?, ?)`,
        [ownerId, spiritId, now, now, now],
      ),
      /CHECK constraint failed/,
    )
    assert.throws(
      () => db.run(
        `INSERT INTO spirit_tastings (user_id, spirit_id, source, open_bottle_id, tasted_at, created_at)
         VALUES (?, ?, 'open', ?, ?, ?)`,
        [otherId, spiritId, bottleId, now, now],
      ),
      /FOREIGN KEY constraint failed/,
    )
    db.run(
      `INSERT INTO spirit_tastings (user_id, spirit_id, source, open_bottle_id, tasted_at, created_at)
       VALUES (?, ?, 'open', ?, ?, ?)`,
      [ownerId, spiritId, bottleId, now, now],
    )
    db.run(
      "UPDATE spirit_open_bottles SET fill_percent = 0, finished_at = ? WHERE id = ?",
      [now, bottleId],
    )
    assert.equal(db.get("SELECT fill_percent FROM spirit_open_bottles WHERE id = ?", [bottleId])?.fill_percent, 0)
    assert.deepEqual(db.all("PRAGMA foreign_key_check"), [])
  } finally {
    db.close()
  }
})

test("annule intégralement une migration qui échoue", () => {
  const directory = temporaryDirectory()
  const migrationsDirectory = join(directory, "migrations")
  mkdirSync(migrationsDirectory)
  writeFileSync(
    join(migrationsDirectory, "0001_broken.sql"),
    "CREATE TABLE should_rollback (id INTEGER PRIMARY KEY);\nINVALID SQL;\n",
  )
  const db = createSqliteDb({ file: ":memory:", migrate: false })
  try {
    assert.throws(() => runMigrations(db, { directory: migrationsDirectory }), /transaction annulée/)
    assert.equal(
      db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'should_rollback'"),
      undefined,
    )
    assert.equal(db.get("SELECT count(*) AS count FROM schema_migrations")?.count, 0)
  } finally {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test("accepte le même fichier de migration en LF puis en CRLF (checkout Windows)", () => {
  const directory = temporaryDirectory()
  const migrationsDirectory = join(directory, "migrations")
  mkdirSync(migrationsDirectory)
  const file = join(migrationsDirectory, "0001_line_endings.sql")
  writeFileSync(file, "CREATE TABLE test_line_endings (id INTEGER PRIMARY KEY);\n")
  const { db } = openDatabase({ file: ":memory:", migrationsDirectory })
  try {
    writeFileSync(file, "CREATE TABLE test_line_endings (id INTEGER PRIMARY KEY);\r\n")
    assert.deepEqual(runMigrations(db, { directory: migrationsDirectory }), { applied: 0, total: 1 })
    assert.equal(db.get("SELECT count(*) AS count FROM test_line_endings")?.count, 0)
  } finally {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test("refuse de réécrire un fichier de migration déjà appliqué", () => {
  const directory = temporaryDirectory()
  const migrationsDirectory = join(directory, "migrations")
  mkdirSync(migrationsDirectory)
  for (const file of readdirSync(MIGRATIONS)) {
    copyFileSync(join(MIGRATIONS, file), join(migrationsDirectory, file))
  }
  const { db } = openDatabase({ file: ":memory:", migrationsDirectory })
  try {
    appendFileSync(join(migrationsDirectory, "0001_aura_auth.sql"), "\n-- changed after application\n")
    assert.throws(
      () => runMigrations(db, { directory: migrationsDirectory }),
      /Migration déjà appliquée puis modifiée/,
    )
  } finally {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
