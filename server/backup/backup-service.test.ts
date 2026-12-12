import assert from "node:assert/strict"
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import test from "node:test"
import { createBackup } from "./backup-service.js"

test("sauvegarde SQLite de façon cohérente avec manifest, photos et rétention", async () => {
  const root = mkdtempSync(join(tmpdir(), "vinora-backup-test-"))
  const databasePath = join(root, "vinora.sqlite")
  const mediaDirectory = join(root, "uploads")
  const backupDirectory = join(root, "backups")
  const db = new DatabaseSync(databasePath)
  db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, note TEXT)")
  db.exec("INSERT INTO t (note) VALUES ('test stable')")
  db.close()
  mkdirSync(mediaDirectory)
  writeFileSync(join(mediaDirectory, "11111111-1111-4111-8111-111111111111.webp"), "photo")
  writeFileSync(join(mediaDirectory, "note.txt"), "ignore")

  try {
    const result = await createBackup({
      databasePath,
      mediaDirectory,
      backupDirectory,
      retention: 2,
      now: () => new Date("2026-03-01T10:00:00.000Z"),
    })
    assert.match(result.sha256, /^[0-9a-f]{64}$/)
    const manifest = JSON.parse(readFileSync(join(result.file, "manifest.json"), "utf8")) as { photos: string[] }
    assert.deepEqual(manifest.photos, ["11111111-1111-4111-8111-111111111111.webp"])
    const snapshot = new DatabaseSync(join(result.file, "vinora.sqlite"), { readOnly: true })
    assert.deepEqual(JSON.parse(JSON.stringify(snapshot.prepare("SELECT note FROM t").all())), [{ note: "test stable" }])
    snapshot.close()
    assert.equal(readFileSync(join(result.file, "manifest.json.sha256"), "utf8").trim().split("  ")[0], result.sha256)
    chmodSync(join(result.file, "vinora.sqlite"), 0o600)

    for (const stamp of ["2026-01-01T00-00-00-000Z", "2026-02-01T00-00-00-000Z", "2026-03-01T00-00-00-000Z"]) {
      const directory = join(backupDirectory, stamp)
      mkdirSync(directory, { recursive: true })
      writeFileSync(join(directory, "vinora.sqlite"), "old")
    }
    await createBackup({
      databasePath,
      mediaDirectory,
      backupDirectory,
      retention: 2,
      now: () => new Date("2026-04-01T10:00:00.000Z"),
    })
    assert.equal(readdirSync(backupDirectory).length, 2)
  } finally {
    makeWritable(root)
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        rmSync(root, { recursive: true, force: true })
        break
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    }
  }
})

function makeWritable(directory: string) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name)
    if (statSync(path).isDirectory()) makeWritable(path)
    else chmodSync(path, 0o600)
  }
  chmodSync(directory, 0o700)
}
