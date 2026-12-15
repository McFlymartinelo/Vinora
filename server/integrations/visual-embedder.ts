/**
 * Empreinte visuelle locale des photos d'étiquettes.
 *
 * Le modèle est l'encodeur d'image CLIP ViT-B/32 quantifié (ONNX, 512
 * dimensions). Il tourne sur le CPU du serveur via onnxruntime-node : aucune
 * photo n'est envoyée à un service tiers. Le fichier modèle est téléchargé par
 * `npm run vision:assets` et lu depuis VISION_MODEL_PATH.
 */
import { existsSync } from "node:fs"
import { resolve } from "node:path"
import sharp from "sharp"
import { normalizeVector } from "./visual-index.js"

export interface ImageEmbedder {
  readonly modelId: string
  readonly dimensions: number
  embed(image: Buffer): Promise<Float32Array>
  /** Vérifie que le modèle peut réellement être chargé (facultatif). */
  checkAvailability?(): Promise<void>
}

export class VisualModelUnavailableError extends Error {
  constructor(message = "Le modèle de recherche visuelle n’est pas disponible sur ce serveur.") {
    super(message)
    this.name = "VisualModelUnavailableError"
  }
}

// Le suffixe de version invalide automatiquement les empreintes calculées sur
// l'image entière d'une photo de bouteille (peu robustes face à un recadrage
// serré de l'étiquette) : elles sont recalculées avec les recadrages ci-dessous.
export const VISUAL_MODEL_ID = "clip-vit-base-patch32-vision-q8-crops3"
export const VISUAL_DIMENSIONS = 512
export const VISUAL_MODEL_FILE = "clip-vit-base-patch32-vision-quantized.onnx"
export const VISUAL_EMBEDDING_CROPS = 3

const INPUT_SIZE = 224
// Moyennes et écarts-types CLIP (RGB, ordre 0..1).
const MEAN = [0.48145466, 0.4578275, 0.40821073] as const
const STD = [0.26862954, 0.26130258, 0.27577711] as const

interface OrtSession {
  inputNames: readonly string[]
  outputNames: readonly string[]
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array | BigInt64Array | Int32Array | Uint8Array }>>
}

interface OrtModule {
  Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown
  InferenceSession: {
    create(path: string, options?: Record<string, unknown>): Promise<OrtSession>
  }
}

export function resolveVisionModelPath(): string {
  return resolve(process.env.VISION_MODEL_PATH ?? `./vision-assets/${VISUAL_MODEL_FILE}`)
}

/**
 * Produit les recadrages indexés pour une photo :
 * 1. l'image entière ;
 * 2. une zone centrale large (étiquette sur une photo d'étiquette) ;
 * 3. une zone centrale basse plus serrée (étiquette sur une photo de bouteille).
 *
 * Le scan, lui, envoie déjà l'étiquette recadrée : l'un des recadrages de
 * l'index correspond alors naturellement à la photo scannée.
 */
export async function extractVisualEmbeddingCrops(image: Buffer): Promise<Buffer[]> {
  const prepared = await sharp(image, { failOn: "error", limitInputPixels: 40_000_000 })
    .rotate()
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92 })
    .toBuffer()
  const metadata = await sharp(prepared).metadata()
  const width = metadata.width ?? 0
  const height = metadata.height ?? 0
  if (width < 1 || height < 1) throw new Error("Image inutilisable pour l’empreinte visuelle.")

  const crops: Buffer[] = [prepared]
  const regions = [
    { width: 0.72, height: 0.68, centerX: 0.5, centerY: 0.52 },
    { width: 0.55, height: 0.5, centerX: 0.5, centerY: 0.62 },
  ]
  for (const region of regions) {
    const cropWidth = Math.max(1, Math.min(width, Math.round(width * region.width)))
    const cropHeight = Math.max(1, Math.min(height, Math.round(height * region.height)))
    const left = Math.max(0, Math.min(width - cropWidth, Math.round(width * region.centerX - cropWidth / 2)))
    const top = Math.max(0, Math.min(height - cropHeight, Math.round(height * region.centerY - cropHeight / 2)))
    crops.push(
      await sharp(prepared)
        .extract({ left, top, width: cropWidth, height: cropHeight })
        .jpeg({ quality: 90 })
        .toBuffer(),
    )
  }
  return crops
}

async function preprocess(image: Buffer): Promise<Float32Array> {
  const { data, info } = await sharp(image, { failOn: "error", limitInputPixels: 40_000_000 })
    .rotate()
    .flatten({ background: "#ffffff" })
    .removeAlpha()
    .resize(INPUT_SIZE, INPUT_SIZE, { fit: "cover", position: "centre" })
    .toColorspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true })
  if (info.width !== INPUT_SIZE || info.height !== INPUT_SIZE || info.channels !== 3) {
    throw new Error("Image inutilisable pour l’empreinte visuelle.")
  }
  const plane = INPUT_SIZE * INPUT_SIZE
  const tensor = new Float32Array(plane * 3)
  for (let pixel = 0; pixel < plane; pixel += 1) {
    const source = pixel * 3
    for (let channel = 0; channel < 3; channel += 1) {
      tensor[channel * plane + pixel] = (data[source + channel]! / 255 - MEAN[channel]!) / STD[channel]!
    }
  }
  return tensor
}

async function createClipEmbedder(modelPath: string): Promise<ImageEmbedder> {
  const ort = await import("onnxruntime-node") as unknown as OrtModule & { default?: OrtModule }
  const runtime = ort.InferenceSession ? ort : ort.default
  if (!runtime) throw new VisualModelUnavailableError()
  const session = await runtime.InferenceSession.create(modelPath, {
    executionProviders: ["cpu"],
    graphOptimizationLevel: "all",
  })
  if (!session.inputNames.includes("pixel_values") || !session.outputNames.includes("image_embeds")) {
    throw new VisualModelUnavailableError("Le modèle visuel installé n’a pas le format attendu.")
  }

  return {
    modelId: VISUAL_MODEL_ID,
    dimensions: VISUAL_DIMENSIONS,
    async embed(image: Buffer): Promise<Float32Array> {
      const tensor = await preprocess(image)
      const input = new runtime.Tensor("float32", tensor, [1, 3, INPUT_SIZE, INPUT_SIZE])
      const outputs = await session.run({ pixel_values: input })
      const output = outputs.image_embeds
      if (!output || output.data.length !== VISUAL_DIMENSIONS) {
        throw new Error("Réponse inattendue du modèle visuel.")
      }
      return normalizeVector(output.data as Float32Array)
    },
  }
}

let embedderPromise: Promise<ImageEmbedder> | null = null

export function getVisionEmbedder(): Promise<ImageEmbedder> {
  if (!embedderPromise) {
    const modelPath = resolveVisionModelPath()
    embedderPromise = existsSync(modelPath)
      ? createClipEmbedder(modelPath).catch((error) => {
          embedderPromise = null
          throw error
        })
      : Promise.reject(new VisualModelUnavailableError())
    // Évite un rejet non géré si l'appelant n'attend pas immédiatement la promesse.
    embedderPromise.catch(() => {})
  }
  return embedderPromise
}

/**
 * Adaptateur utilisé par défaut par le routeur. Charge le modèle à la première
 * demande ; si le fichier est absent, lève VisualModelUnavailableError pour
 * que l'application se replie sur l'OCR sans échouer.
 */
export const defaultVisualEmbedder: ImageEmbedder = {
  modelId: VISUAL_MODEL_ID,
  dimensions: VISUAL_DIMENSIONS,
  async embed(image: Buffer): Promise<Float32Array> {
    const embedder = await getVisionEmbedder()
    return embedder.embed(image)
  },
  async checkAvailability(): Promise<void> {
    await getVisionEmbedder()
  },
}
