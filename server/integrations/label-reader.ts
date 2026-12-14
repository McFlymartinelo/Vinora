/**
 * Lecture d'étiquette exécutée côté serveur avec Tesseract.js.
 *
 * Le navigateur envoie seulement la photo : l'initialisation WASM se fait sur
 * le serveur, ce qui évite les blocages observés sur mobile (iOS notamment).
 * Les données de langue sont lues depuis TESSDATA_PATH, jamais depuis un CDN.
 */
import { resolve } from "node:path"
import { createWorker, PSM } from "tesseract.js"

export interface LabelReading {
  name: string | null
  vintageYear: number | null
  text: string
}

const WINE_HINT = /\b(domaine|château|chateau|clos|cuvée|cuvee|cru|grand vin|weingut|bodega|tenuta|wine|vino|wein)\b/i
const TIMEOUT_MS = 60_000

export async function readLabelImage(image: Buffer): Promise<LabelReading> {
  const langPath = resolve(process.env.TESSDATA_PATH ?? "./public/tesseract")
  const worker = await createWorker("fra", 1, { langPath, cacheMethod: "none" })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
    const recognition = worker.recognize(image)
    const result = await Promise.race([
      recognition,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Lecture d’étiquette trop longue.")), TIMEOUT_MS)
      }),
    ])
    if (timer) clearTimeout(timer)

    const lines = result.data.text
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, " ").trim())
      // Une ligne sans au moins 3 lettres est du bruit (code-barres, tirets, ponctuation).
      .filter((line) => line.length >= 3 && line.length <= 160 && (/[A-Za-zÀ-ÿ]{3}/.test(line) || /^\d{4}$/.test(line)))
      .slice(0, 20)

    const currentYear = new Date().getFullYear()
    const years = lines.join(" ").match(/\b(?:19\d{2}|20\d{2})\b/g) ?? []
    const vintageYear = years.map(Number).find((year) => year >= 1900 && year <= currentYear + 1) ?? null

    const usable = lines.filter((line) => !/^\d+$/.test(line))
    const hinted = usable.find((line) => WINE_HINT.test(line) && line.length >= 5)
    const longest = usable.reduce<string | null>((best, line) => best == null || line.length > best.length ? line : best, null)
    const cleaned = (hinted ?? longest ?? null)
      ?.replace(/^[^A-Za-zÀ-ÿ0-9]+|[^A-Za-zÀ-ÿ0-9]+$/g, "")
      .slice(0, 120)
    const name = cleaned && /[A-Za-zÀ-ÿ]{3}/.test(cleaned) ? cleaned : null

    return { name, vintageYear, text: lines.slice(0, 6).join(" / ") }
  } finally {
    if (timer) clearTimeout(timer)
    await worker.terminate().catch(() => {})
  }
}
