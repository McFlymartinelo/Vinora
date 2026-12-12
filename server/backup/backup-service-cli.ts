import { resolve } from "node:path"
import { createBackup } from "./backup-service.js"

const result = await createBackup({
  databasePath: resolve(process.env.DATABASE_PATH ?? "./data/vinora.sqlite"),
  mediaDirectory: resolve(process.env.MEDIA_DIR ?? "./uploads"),
  backupDirectory: resolve(process.env.BACKUP_DIR ?? "./backups"),
  retention: Number(process.env.BACKUP_RETENTION ?? 14),
})
console.log(`[vinora-backup] ${result.createdAt} ${result.file} sha256=${result.sha256}`)
