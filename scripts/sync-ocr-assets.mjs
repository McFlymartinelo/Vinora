/**
 * Copie les ressources Tesseract dans public/tesseract afin que l'OCR tourne
 * entièrement en same-origin (CSP connect-src 'self' en production).
 *
 * Les modèles de langue sont téléchargés une seule fois, puis réutilisés.
 * Les fichiers générés ne sont pas versionnés (voir .gitignore).
 */
import { copyFile, mkdir, stat, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const destination = join(root, "public", "tesseract")
await mkdir(destination, { recursive: true })

const localCopies = [
  ["node_modules/tesseract.js/dist/worker.min.js", "worker.min.js"],
  ["node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js"],
  ["node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm", "tesseract-core-simd-lstm.wasm"],
  ["node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js", "tesseract-core-lstm.wasm.js"],
  ["node_modules/tesseract.js-core/tesseract-core-lstm.wasm", "tesseract-core-lstm.wasm"],
]

for (const [source, name] of localCopies) {
  const from = join(root, source)
  if (!existsSync(from)) throw new Error(`Ressource OCR introuvable : ${source}. Lance npm ci.`)
  await copyFile(from, join(destination, name))
}

for (const lang of ["fra", "eng"]) {
  const target = join(destination, `${lang}.traineddata.gz`)
  if (existsSync(target) && (await stat(target)).size > 100_000) continue

  const urls = [
    `https://cdn.jsdelivr.net/npm/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`,
    `https://tessdata.projectnaptha.com/4.0.0/${lang}.traineddata.gz`,
  ]
  let downloaded = false
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      if (!response.ok) continue
      const buffer = Buffer.from(await response.arrayBuffer())
      if (buffer.length < 100_000) continue
      await writeFile(target, buffer)
      downloaded = true
      break
    } catch {
      // On essaie la source suivante.
    }
  }
  if (!downloaded) console.warn(`Modèle OCR ${lang} non téléchargé : l'échec sera signalé à l'utilisation.`)
}

console.log("Ressources OCR prêtes dans public/tesseract.")
