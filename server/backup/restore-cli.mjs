/**
 * Restauration exécutable dans l'image de production :
 *   node dist/server/backup/restore-cli.mjs <horodatage>
 *
 * Le nom doit correspondre exactement à un répertoire de BACKUP_DIR.
 * Le serveur doit être arrêté avant la restauration.
 */
import { createHash } from "node:crypto"
import { mkdir, copyFile, readFile, rename } from "node:fs/promises"
import { join, resolve } from "node:path"

const backupName = process.argv[2]
if (!backupName || !/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/.test(backupName)) {
  throw new Error("Usage : node dist/server/backup/restore-cli.mjs <horodatage>. Refuse tout chemin arbitraire.")
}

const backupRoot = resolve(process.env.BACKUP_DIR ?? "./backups")
const sourceDirectory = join(backupRoot, backupName)
const databasePath = resolve(process.env.DATABASE_PATH ?? "./data/vinora.sqlite")
const mediaDirectory = resolve(process.env.MEDIA_DIR ?? "./uploads")

const manifestPath = join(sourceDirectory, "manifest.json")
const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
const snapshotPath = join(sourceDirectory, manifest.database)
const expectedHash = (await readFile(`${manifestPath}.sha256`, "utf8")).trim().split(/\s+/)[0]
const actualHash = createHash("sha256").update(await readFile(snapshotPath)).digest("hex")
if (expectedHash !== actualHash) throw new Error("Empreinte de la sauvegarde invalide : restauration annulée.")
if (!Array.isArray(manifest.photos) || manifest.photos.some((name) => !/^[0-9a-f-]{36}\.webp$/.test(name))) {
  throw new Error("Liste de photos invalide : restauration annulée.")
}

await mkdir(resolve(databasePath, ".."), { recursive: true })
const temporaryDatabase = `${databasePath}.restore-${Date.now()}`
await copyFile(snapshotPath, temporaryDatabase)
await rename(temporaryDatabase, databasePath)

await mkdir(mediaDirectory, { recursive: true })
for (const name of manifest.photos) {
  const source = join(sourceDirectory, "photos", name)
  const target = join(mediaDirectory, `${name}.restore-${Date.now()}`)
  await copyFile(source, target)
  await rename(target, join(mediaDirectory, name))
}
console.log(`[vinora-restore] Restauration terminée depuis ${sourceDirectory}. Relance le serveur pour reprendre les migrations.`)
