/**
 * Lecture de code-barres sur une image : `BarcodeDetector` quand le navigateur
 * le propose, sinon notre lecteur EAN. Tout se passe sur le téléphone.
 */
import { decodeEan, hasValidCheckDigit } from "./ean-decoder"

/** Une lecture en direct se trompe parfois d’un chiffre : la clé de contrôle l’écarte. */
export function normalizeGtin(raw: string): string | null {
  const digits = raw.replace(/\D/g, "")
  // UPC-A (12 chiffres) et GTIN-14 à préfixe 0 sont des EAN-13.
  const gtin = digits.length === 12 ? `0${digits}` : digits.length === 14 && digits.startsWith("0") ? digits.slice(1) : digits
  return /^(?:\d{8}|\d{13}|\d{14})$/.test(gtin) && hasValidCheckDigit(gtin) ? gtin : null
}

interface NativeDetector { detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>> }
type NativeDetectorCtor = { new (options: { formats: string[] }): NativeDetector; getSupportedFormats(): Promise<string[]> }

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"]
let nativeDetector: Promise<NativeDetector | null> | null = null

function getNativeDetector(): Promise<NativeDetector | null> {
  nativeDetector ??= (async () => {
    const ctor = (globalThis as unknown as { BarcodeDetector?: NativeDetectorCtor }).BarcodeDetector
    if (!ctor) return null
    try {
      const supported = await ctor.getSupportedFormats()
      const formats = FORMATS.filter((format) => supported.includes(format))
      return formats.includes("ean_13") ? new ctor({ formats }) : null
    } catch {
      return null
    }
  })()
  return nativeDetector
}

export async function readBarcodeFromCanvas(canvas: HTMLCanvasElement): Promise<string | null> {
  const native = await getNativeDetector()
  if (native) {
    try {
      const found = await native.detect(canvas)
      return found.map((item) => normalizeGtin(item.rawValue)).find((code) => code != null) ?? null
    } catch {
      return null
    }
  }
  const context = canvas.getContext("2d", { willReadFrequently: true })
  return context ? decodeEan(context.getImageData(0, 0, canvas.width, canvas.height)) : null
}

export async function readBarcodeFromFile(file: File): Promise<string | null> {
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(file)
    // Deux tailles : le code peut occuper toute la photo ou n’en être qu’un détail.
    for (const edge of [1600, 800]) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement("canvas")
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      canvas.getContext("2d", { willReadFrequently: true })?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const code = await readBarcodeFromCanvas(canvas)
      if (code) return code
    }
    return null
  } catch {
    return null
  } finally {
    bitmap?.close()
  }
}
