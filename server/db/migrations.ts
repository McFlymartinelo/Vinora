import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { createSqliteDb } from "../../src/aura/auth/server/adapters/sqlite.mjs"

type Database = ReturnType<typeof createSqliteDb>

const MIGRATION_NAME = /^\d{4}_[a-z0-9_]+\.sql$/

export interface RunMigrationsOptions {
  directory?: string
  now?: () => string
}

export function runMigrations(db: Database, options: RunMigrationsOptions = {}) {
  const directory = resolve(options.directory ?? "server/db/migrations")
  const now = options.now ?? (() => new Date().toISOString())
  const files = readdirSync(directory)
    .filter((name) => MIGRATION_NAME.test(name))
    .sort((left, right) => left.localeCompare(right))

  if (files.length === 0) throw new Error(`Aucune migration SQL trouvée dans ${directory}.`)

  // Les migrations peuvent reconstruire une table référencée par des clés
  // étrangères. PRAGMA foreign_keys étant ignoré dans une transaction, on le
  // désactive le temps des migrations puis on le rétablit systématiquement.
  db.exec("PRAGMA foreign_keys = OFF")
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        checksum_sha256 TEXT NOT NULL CHECK (length(checksum_sha256) = 64),
        applied_at TEXT NOT NULL
      )
    `)

    let applied = 0
    for (const file of files) {
      const sql = readFileSync(resolve(directory, file), "utf8")
      // Normalise les fins de ligne avant l'empreinte : sur Windows, un
      // checkout Git (core.autocrlf) peut passer le même fichier en CRLF alors
      // que la migration a été appliquée avec des LF.
      const normalizedSql = sql.replace(/\r\n/g, "\n")
      const checksum = createHash("sha256").update(normalizedSql).digest("hex")
      const existing = db.get(
        "SELECT checksum_sha256 FROM schema_migrations WHERE version = ?",
        [file],
      ) as { checksum_sha256: string } | undefined

      if (existing) {
        if (existing.checksum_sha256 !== checksum) {
          throw new Error(`Migration déjà appliquée puis modifiée : ${file}. Ajouter une nouvelle migration.`)
        }
        continue
      }

      db.exec("BEGIN IMMEDIATE")
      try {
        db.exec(normalizedSql)
        db.run(
          "INSERT INTO schema_migrations (version, checksum_sha256, applied_at) VALUES (?, ?, ?)",
          [file, checksum, now()],
        )
        db.exec("COMMIT")
        applied += 1
      } catch (error) {
        db.exec("ROLLBACK")
        throw new Error(`Échec de la migration ${file}; transaction annulée.`, { cause: error })
      }
    }

    return { applied, total: files.length }
  } finally {
    db.exec("PRAGMA foreign_keys = ON")
  }
}

export interface OpenDatabaseOptions {
  file: string
  migrationsDirectory?: string
}

export function openDatabase({ file, migrationsDirectory }: OpenDatabaseOptions) {
  const databaseFile = file === ":memory:" ? file : resolve(file)
  const db = createSqliteDb({ file: databaseFile, migrate: false })
  try {
    const migrations = runMigrations(db, { directory: migrationsDirectory })
    return { db, migrations }
  } catch (error) {
    db.close()
    throw error
  }
}
