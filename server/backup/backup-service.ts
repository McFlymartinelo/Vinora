import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { backup, DatabaseSync } from "node:sqlite"

export interface BackupResult {
  file: string
  bytes: number
  sha256: string
  createdAt: string
}

export interface BackupOptions {
  databasePath: string
  mediaDirectory: string
  backupDirectory: string
  retention?: number
  now?: () => Date
}

export async function createBackup(options: BackupOptions): Promise<BackupResult> {
  const {
    databasePath,
    mediaDirectory,
    backupDirectory,
    retention = 14,
    now = () => new Date(),
  } = options
  const createdAt = now()
  const stamp = createdAt.toISOString().replace(/[:.]/g, "-")
  const directory = join(resolve(backupDirectory), stamp)
  await mkdir(directory, { recursive: true, mode: 0o700 })

  const databaseFile = resolve(databasePath)
  const snapshotPath = join(directory, "vinora.sqlite")
  const source = new DatabaseSync(databaseFile, { readOnly: true })
  try {
    await backup(source, snapshotPath)
  } finally {
    source.close()
  }

  const manifest = {
    createdAt: createdAt.toISOString(),
    database: "vinora.sqlite",
    photos: [] as string[],
  }
  if (existsSync(mediaDirectory)) {
    const files = (await readdir(mediaDirectory)).filter((name) => /^[0-9a-f-]{36}\.webp$/.test(name))
    const photoDirectory = join(directory, "photos")
    await mkdir(photoDirectory, { recursive: true, mode: 0o700 })
    for (const name of files) {
      await copyFile(join(mediaDirectory, name), join(photoDirectory, name))
      manifest.photos.push(name)
    }
  }

  const manifestPath = join(directory, "manifest.json")
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), { flag: "wx", mode: 0o600 })
  const bytes = (await stat(snapshotPath)).size
  const hash = createHash("sha256").update(await readFile(snapshotPath)).digest("hex")
  await writeFile(`${manifestPath}.sha256`, `${hash}  vinora.sqlite\n`, { flag: "wx", mode: 0o600 })

  await pruneBackups(resolve(backupDirectory), retention)
  return { file: directory, bytes, sha256: hash, createdAt: createdAt.toISOString() }
}

async function pruneBackups(root: string, retention: number) {
  if (!existsSync(root)) return
  const entries = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}T/.test(entry.name))
    .map((entry) => entry.name)
    .sort()
  while (entries.length > Math.max(1, retention)) {
    const oldest = entries.shift()
    if (!oldest) break
    await rm(join(root, oldest), { recursive: true, force: true })
  }
}
