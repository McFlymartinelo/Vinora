/**
 * Lecture d'étiquette déléguée au serveur : le navigateur envoie seulement la
 * photo. Tesseract s'exécute côté serveur, ce qui évite les blocages d'initia-
 * lisation WASM observés sur mobile. Le texte renvoyé reste une suggestion.
 */

export interface LabelReading {
  name: string | null
  vintageYear: number | null
  text: string
  suggestions: string[]
  producer?: string | null
  cuvee?: string | null
  appellation?: string | null
  region?: string | null
}

const MAX_UPLOAD_BYTES = 12_000_000
const CLIENT_MAX_EDGE = 2000

/**
 * Réduit et recompresse la photo avant l'envoi (les photos mobiles dépassent
 * souvent 4 Mo pour une résolution inutilement élevée). En cas d'échec, la
 * photo d'origine est envoyée : le serveur la redimensionne de toute façon.
 */
export async function prepareImage(file: File): Promise<File> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return file
  let bitmap: ImageBitmap | null = null
  try {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
    } catch {
      bitmap = await createImageBitmap(file)
    }
    const scale = Math.min(1, CLIENT_MAX_EDGE / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size <= 1_500_000) return file

    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")
    if (!context) return file
    // Fond blanc pour les PNG transparents, sinon l'OCR voit du noir.
    context.fillStyle = "#ffffff"
    context.fillRect(0, 0, width, height)
    context.drawImage(bitmap, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolveBlob) => canvas.toBlob(resolveBlob, "image/jpeg", 0.88))
    if (!blob || blob.size >= file.size) return file
    const baseName = file.name.replace(/\.[^.]+$/, "") || "etiquette"
    return new File([blob], `${baseName}.jpg`, { type: "image/jpeg" })
  } catch {
    return file
  } finally {
    bitmap?.close()
  }
}

export async function readWineLabel(
  file: File,
  onProgress?: (message: string) => void,
): Promise<LabelReading> {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("Image trop volumineuse (12 Mo maximum).")

  onProgress?.("Préparation de la photo…")
  const prepared = await prepareImage(file)
  if (prepared.size > MAX_UPLOAD_BYTES) throw new Error("Image trop volumineuse (12 Mo maximum).")

  onProgress?.("Envoi de la photo…")
  const form = new FormData()
  form.set("photo", prepared)
  const response = await fetch("/api/catalog/label-reading", {
    method: "POST",
    credentials: "same-origin",
    body: form,
  })
  onProgress?.("Lecture de l’étiquette sur le serveur…")
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : "Lecture de l’étiquette impossible.")
  }
  return payload as LabelReading
}
