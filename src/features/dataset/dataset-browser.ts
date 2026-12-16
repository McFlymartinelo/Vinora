/**
 * Outils navigateur de la collecte dataset : lecture de code-barres sur une
 * photo et pré-remplissage des boîtes d'un rayon par le détecteur COCO-SSD
 * existant. Toutes les erreurs sont non bloquantes (retour null / []).
 */
import { clampBox, normalizeDatasetEan, type DatasetBox } from "./dataset-model"

export async function readBarcodeFromFile(file: File): Promise<string | null> {
  if (typeof document === "undefined") return null
  const host = document.createElement("div")
  host.id = `vinora-dataset-barcode-${Date.now()}-${Math.random().toString(36).slice(2)}`
  host.setAttribute("aria-hidden", "true")
  Object.assign(host.style, { position: "fixed", left: "-10000px", top: "0", width: "640px", height: "480px" })
  document.body.appendChild(host)
  let scanner: import("html5-qrcode").Html5Qrcode | null = null
  try {
    const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode")
    scanner = new Html5Qrcode(host.id, {
      verbose: false,
      formatsToSupport: [
        Html5QrcodeSupportedFormats.EAN_13,
        Html5QrcodeSupportedFormats.EAN_8,
        Html5QrcodeSupportedFormats.UPC_A,
        Html5QrcodeSupportedFormats.UPC_E,
      ],
      useBarCodeDetectorIfSupported: true,
    })
    const decoded = await scanner.scanFile(file, false)
    return normalizeDatasetEan(decoded)
  } catch {
    return null
  } finally {
    try { scanner?.clear() } catch { /* ignore */ }
    host.remove()
  }
}

/** Détecte les bouteilles sur une photo et normalise les boîtes en 0..1. */
export async function detectBoxesFromFile(file: File): Promise<DatasetBox[]> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return []
  let bitmap: ImageBitmap | null = null
  try {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
    } catch {
      bitmap = await createImageBitmap(file)
    }
    const maxEdge = 1280
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")
    if (!context) return []
    context.drawImage(bitmap, 0, 0, width, height)
    const detectorModule = await import("../scanner/bottle-detector")
    const detected = await detectorModule.detectBottles(canvas)
    return detected
      .filter((box) => box.width / width >= 0.03 && box.height / height >= 0.05)
      .map((box) => clampBox({
        x: box.x / width,
        y: box.y / height,
        width: box.width / width,
        height: box.height / height,
        score: Math.min(1, Math.max(0, box.score)),
        label: "bottle",
      }))
  } catch {
    return []
  } finally {
    bitmap?.close()
  }
}
