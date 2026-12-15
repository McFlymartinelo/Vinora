/**
 * Télécharge le modèle de détection d'objets COCO-SSD (classe « bottle »)
 * utilisé par l'appareil photo du scanner. Les fichiers sont servis depuis la
 * même origine : aucun CDN n'est nécessaire en production.
 */
import { mkdir, stat, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const baseUrl = "https://storage.googleapis.com/tfjs-models/savedmodel/ssdlite_mobilenet_v2"
const destination = join(root, "public", "detection", "ssdlite_mobilenet_v2")
const files = ["model.json", ...Array.from({ length: 5 }, (_, index) => `group1-shard${index + 1}of5`)]

await mkdir(destination, { recursive: true })

let missing = 0
for (const file of files) {
  const target = join(destination, file)
  const minimum = file === "model.json" ? 1_000 : 100_000
  if (existsSync(target) && (await stat(target)).size >= minimum) continue
  try {
    const response = await fetch(`${baseUrl}/${file}`, { signal: AbortSignal.timeout(120_000) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length < minimum) throw new Error("Fichier trop court.")
    await writeFile(target, buffer)
    console.log(`Modèle de détection : ${file} (${(buffer.length / 1_000_000).toFixed(1)} Mo).`)
  } catch {
    missing += 1
    console.warn(`Téléchargement impossible pour ${file} : la détection automatique sera indisponible.`)
  }
}

if (missing === 0) console.log("Modèle de détection prêt dans public/detection.")
