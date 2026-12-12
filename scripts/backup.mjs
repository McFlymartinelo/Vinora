import { resolve } from "node:path"
import { existsSync } from "node:fs"
import { createBackup } from "../server/backup/backup-service.js"

if (existsSync(resolve(process.cwd(), ".env"))) process.loadEnvFile(resolve(process.cwd(), ".env"))

const result = await createBackup({
  databasePath: resolve(process.env.DATABASE_PATH ?? "./data/vinora.sqlite"),
  mediaDirectory: resolve(process.env.MEDIA_DIR ?? "./uploads"),
  backupDirectory: resolve(process.env.BACKUP_DIR ?? "./backups"),
  retention: Number(process.env.BACKUP_RETENTION ?? 14),
})
console.log(`Sauvegarde terminée : ${result.file}`)
console.log(`SHA-256 base : ${result.sha256}`)
