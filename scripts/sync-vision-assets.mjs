/**
 * Télécharge le modèle d'empreinte visuelle (encodeur d'image CLIP ViT-B/32
 * quantifié) utilisé pour reconnaître les étiquettes déjà présentes dans la
 * cave. Le fichier reste côté serveur, n'est jamais servi par le client et
 * n'est pas versionné (voir .gitignore).
 *
 * Le téléchargement n'a lieu qu'une fois ; si le fichier est déjà présent et
 * complet, le script ne fait rien.
 */
import { mkdir, stat, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const destination = join(root, "vision-assets")
const fileName = "clip-vit-base-patch32-vision-quantized.onnx"
const target = join(destination, fileName)
const expectedMinBytes = 50_000_000

const sources = [
  "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/onnx/vision_model_quantized.onnx",
  "https://hf-mirror.com/Xenova/clip-vit-base-patch32/resolve/main/onnx/vision_model_quantized.onnx",
]

await mkdir(destination, { recursive: true })

if (existsSync(target) && (await stat(target)).size > expectedMinBytes) {
  console.log("Modèle visuel déjà présent dans vision-assets.")
  process.exit(0)
}

let downloaded = false
for (const [index, url] of sources.entries()) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000), redirect: "follow" })
    if (!response.ok) continue
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length < expectedMinBytes) continue
    await writeFile(target, buffer)
    downloaded = true
    console.log(`Modèle visuel téléchargé (${(buffer.length / 1_000_000).toFixed(1)} Mo) : ${fileName}${index > 0 ? " (miroir)" : ""}.`)
    break
  } catch {
    // On essaie la source suivante.
  }
}

if (!downloaded) {
  console.warn("Modèle visuel non téléchargé : la recherche visuelle se repliera sur l’OCR.")
}
