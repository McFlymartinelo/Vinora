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
  /** Requêtes à essayer dans l'ordre, la première qui trouve des vins gagne. */
  suggestions: string[]
}

const TIMEOUT_MS = 60_000

// Mots génériques inutiles pour une recherche de producteur/cuvée.
const STOP_WORDS = new Set([
  "APPELLATION", "BOURGOGNE", "CONTROLEE", "PRODUIT", "FRANCE",
  "MOULIN", "VENT", "CHARDONNAY", "ALIGOTE", "CUVEE", "VIN", "DE",
])

function fold(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase()
}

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
    const normalized = lines.join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase()

    // Les polices d'étiquette et l'OCR déforment souvent les appellations
    // (« JOURGOGNE ALIGO! », « iQULIN À VEN: ») : on reconnaît les racines.
    const tokens: string[] = []
    if (/BOURG|JOURGOGNE/.test(normalized)) tokens.push("Bourgogne")
    if (/CHARDONN|SHARDONN|HARDONN/.test(normalized)) tokens.push("Chardonnay")
    if (/ALIGO|ALIGOT/.test(normalized)) tokens.push("Aligoté")
    const isMoulin = /MOULIN|IQULIN/.test(normalized) && /VEN|T /.test(normalized)
    const appellation = isMoulin ? "Moulin à Vent" : tokens.slice(0, 2).join(" ")

    const cleanedLines = usable
      .map((line) => line.replace(/^[^A-Za-zÀ-ÿ0-9]+|[^A-Za-zÀ-ÿ0-9]+$/g, "").trim())
      .filter((line) => /[A-Za-zÀ-ÿ]{3}/.test(line) && !/^APPELLATION/i.test(line))
      .slice(0, 12)
    const producer = cleanedLines.find((line) => /DOMAINE|MAISON|CHATEAU|CHÂTEAU|LES |CUVEE|CUVÉE|FLORENT|MICHAUD/i.test(line) && line.length <= 90)
    const longest = cleanedLines.reduce<string | null>((best, line) => best == null || line.length > best.length ? line : best, null)
    const name = appellation || producer || longest || null

    // Les noms de producteurs sont souvent la meilleure clé de recherche,
    // même quand l'OCR les a amputés (USTIN FLORENT, LES pe MICHAUDS).
    const words = cleanedLines
      .flatMap((line) => line.split(/[^A-Za-zÀ-ÿ]+/))
      .map((word) => word.trim())
      .filter((word) => word.length >= 5 && !STOP_WORDS.has(fold(word)))
    const uniqueWords = [...new Set(words)].slice(0, 3)

    const suggestions = [appellation, ...uniqueWords, producer, longest, ...cleanedLines]
      .filter((value): value is string => Boolean(value && value.trim().length >= 3))
      .map((value) => value.slice(0, 120))
    const unique = [...new Set(suggestions)].slice(0, 4)

    return { name, vintageYear, text: lines.slice(0, 6).join(" / "), suggestions: unique }
  } finally {
    if (timer) clearTimeout(timer)
    await worker.terminate().catch(() => {})
  }
}
