/**
 * Contrôle qualité des photos de bouteilles/étiquettes avant envoi.
 *
 * Module volontairement pur (aucune dépendance DOM) : les fonctions prennent
 * des pixels RGBA (ou niveaux de gris) et retournent des métriques testables.
 * Sont mesurés : résolution minimale, netteté (variance du Laplacien),
 * exposition moyenne, zones bouchées et reflets saturés.
 */

export interface QualityMetrics {
  width: number
  height: number
  laplacianVariance: number
  meanLuminance: number
  shadowRatio: number
  highlightRatio: number
  glareRatio: number
  score: number
}

export type QualityLevel = "ok" | "warn" | "reject"

export interface QualityResult {
  level: QualityLevel
  acceptable: boolean
  metrics: QualityMetrics
  warnings: string[]
  errors: string[]
  summary: string
}

export interface ImageQualityOptions {
  minWidth?: number
  minHeight?: number
  minPixels?: number
  blurThreshold?: number
  glareRatioThreshold?: number
}

export interface ImageLike {
  width: number
  height: number
  /** Tableau RGBA (4 canaux par défaut) ou niveaux de gris (1 canal). */
  data: ArrayLike<number>
  channels?: 1 | 3 | 4
}

const DEFAULTS = {
  minWidth: 480,
  minHeight: 480,
  minPixels: 300_000,
  blurThreshold: 35,
  glareRatioThreshold: 0.08,
} as const

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function evaluateImageQuality(image: ImageLike, options: ImageQualityOptions = {}): QualityResult {
  const width = Math.floor(image.width)
  const height = Math.floor(image.height)
  const channels = image.channels ?? 4
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("Dimensions d’image invalides.")
  }
  if (image.data.length < width * height * channels) {
    throw new Error("Tampon d’image incomplet.")
  }
  const minWidth = options.minWidth ?? DEFAULTS.minWidth
  const minHeight = options.minHeight ?? DEFAULTS.minHeight
  const minPixels = options.minPixels ?? DEFAULTS.minPixels
  const blurThreshold = options.blurThreshold ?? DEFAULTS.blurThreshold
  const glareThreshold = options.glareRatioThreshold ?? DEFAULTS.glareRatioThreshold

  const pixels = width * height
  const luminance = new Float32Array(pixels)
  let sumLuminance = 0
  let shadowCount = 0
  let highlightCount = 0
  let glareCount = 0

  for (let index = 0; index < pixels; index += 1) {
    let r: number
    let g: number
    let b: number
    if (channels === 1) {
      r = g = b = image.data[index] ?? 0
    } else {
      const offset = index * channels
      r = image.data[offset] ?? 0
      g = image.data[offset + 1] ?? r
      b = image.data[offset + 2] ?? r
    }
    const luma = 0.299 * r + 0.587 * g + 0.114 * b
    luminance[index] = luma
    sumLuminance += luma
    if (luma < 25) shadowCount += 1
    if (luma > 245) highlightCount += 1
    const maxChannel = Math.max(r, g, b)
    const minChannel = Math.min(r, g, b)
    if (luma > 235 && maxChannel - minChannel < 28) glareCount += 1
  }

  let laplacianMean = 0
  let laplacianSquareMean = 0
  let laplacianCount = 0
  if (width >= 3 && height >= 3) {
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const center = luminance[y * width + x]!
        const up = luminance[(y - 1) * width + x]!
        const down = luminance[(y + 1) * width + x]!
        const left = luminance[y * width + x - 1]!
        const right = luminance[y * width + x + 1]!
        const laplacian = 4 * center - up - down - left - right
        laplacianMean += laplacian
        laplacianSquareMean += laplacian * laplacian
        laplacianCount += 1
      }
    }
  }
  const meanLaplacian = laplacianCount > 0 ? laplacianMean / laplacianCount : 0
  const laplacianVariance = laplacianCount > 0
    ? Math.max(0, laplacianSquareMean / laplacianCount - meanLaplacian * meanLaplacian)
    : 0

  const meanLuminance = sumLuminance / pixels
  const shadowRatio = shadowCount / pixels
  const highlightRatio = highlightCount / pixels
  const glareRatio = glareCount / pixels

  const errors: string[] = []
  const warnings: string[] = []

  if (width < minWidth || height < minHeight || pixels < minPixels) {
    errors.push(`Résolution insuffisante (${width}×${height}) : rapproche-toi ou utilise une meilleure résolution.`)
  }
  const tooDark = meanLuminance < 18 || shadowRatio > 0.88
  const tooBright = meanLuminance > 245
  if (tooDark) errors.push("Photo trop sombre : ajoute de la lumière et évite les ombres.")
  else if (meanLuminance < 50) warnings.push("Photo un peu sombre : vérifie la lisibilité de l’étiquette.")

  if (tooBright) errors.push("Photo surexposée : éloigne la source de lumière ou baisse l’exposition.")
  else if (meanLuminance > 210) warnings.push("Photo très claire : attention à la lisibilité du texte.")

  if (!tooDark && !tooBright && laplacianVariance < blurThreshold) {
    warnings.push("Photo floue ou peu contrastée : stabilise le téléphone et rapproche-toi de l’étiquette.")
  }
  if (glareRatio > glareThreshold || highlightRatio > 0.18) {
    warnings.push("Reflets ou zones saturées détectés : incline légèrement la bouteille pour éviter l’éblouissement.")
  }

  let score = 100
  if (laplacianVariance < blurThreshold) score -= 30
  if (tooDark || tooBright) score -= 45
  else if (meanLuminance < 50 || meanLuminance > 210) score -= 15
  if (glareRatio > glareThreshold || highlightRatio > 0.18) score -= 20
  if (width < minWidth || height < minHeight || pixels < minPixels) score -= 35
  score = clamp(Math.round(score), 0, 100)

  const level: QualityLevel = errors.length > 0 ? "reject" : warnings.length > 0 ? "warn" : "ok"
  return {
    level,
    acceptable: errors.length === 0,
    metrics: {
      width,
      height,
      laplacianVariance,
      meanLuminance,
      shadowRatio,
      highlightRatio,
      glareRatio,
      score,
    },
    warnings,
    errors,
    summary: level === "ok"
      ? "Photo nette et bien exposée."
      : errors[0] ?? warnings[0] ?? "Qualité de photo moyenne.",
  }
}

/** Analyse une ImageData de canvas (RGBA). */
export function analyzeImageData(imageData: ImageData, options?: ImageQualityOptions): QualityResult {
  return evaluateImageQuality({
    width: imageData.width,
    height: imageData.height,
    data: imageData.data,
    channels: 4,
  }, options)
}

const FILE_ANALYSIS_MAX_EDGE = 1024

/**
 * Décode un fichier image dans un canvas réduit (≤ 1024 px) pour évaluer la
 * qualité sans bloquer le thread principal sur les photos 12 Mpx.
 * Nécessite un environnement navigateur ; retourne null si décodage impossible.
 */
export async function evaluateFileQuality(file: File | Blob): Promise<QualityResult | null> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return null
  let bitmap: ImageBitmap | null = null
  try {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
    } catch {
      bitmap = await createImageBitmap(file)
    }
    // La résolution réellement évaluée est celle de l'image d'origine afin de
    // refuser une photo trop petite même si le canvas d'analyse est réduit.
    const originalWidth = bitmap.width
    const originalHeight = bitmap.height
    const scale = Math.min(1, FILE_ANALYSIS_MAX_EDGE / Math.max(originalWidth, originalHeight))
    const width = Math.max(1, Math.round(originalWidth * scale))
    const height = Math.max(1, Math.round(originalHeight * scale))
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d", { willReadFrequently: true })
    if (!context) return null
    context.fillStyle = "#ffffff"
    context.fillRect(0, 0, width, height)
    context.drawImage(bitmap, 0, 0, width, height)
    const data = context.getImageData(0, 0, width, height).data
    const result = evaluateImageQuality({ width, height, data, channels: 4 }, {
      minWidth: Math.round(DEFAULTS.minWidth * scale),
      minHeight: Math.round(DEFAULTS.minHeight * scale),
      minPixels: Math.round(DEFAULTS.minPixels * scale * scale),
    })
    // Le contrôle de résolution porte sur les dimensions d'origine.
    result.metrics.width = originalWidth
    result.metrics.height = originalHeight
    return result
  } catch {
    return null
  } finally {
    bitmap?.close()
  }
}
