/**
 * Lecture d'étiquette dans le navigateur via Tesseract.js (WASM, sans clé API).
 * Le texte reconnu reste une suggestion : l'utilisateur corrige toujours le nom
 * avant la recherche dans le catalogue de vins.
 */

export interface LabelReading {
  name: string | null
  vintageYear: number | null
  text: string
}

const WINE_HINT = /\b(domaine|château|chateau|clos|cuvée|cuvee|cru|grand vin|weingut|bodega|tenuta|wine|vino|wein)\b/i

export async function readWineLabel(
  file: File,
  onProgress?: (message: string) => void,
): Promise<LabelReading> {
  if (file.size > 12_000_000) throw new Error("Image trop volumineuse (12 Mo maximum).")

  const { createWorker } = await import("tesseract.js")
  // Tout est servi depuis le même origine : le CSP production reste strict.
  const worker = await createWorker(["fra", "eng"], 1, {
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract",
    langPath: "/tesseract",
    workerBlobURL: false,
    logger: (message) => {
      if (message.status === "recognizing text") {
        onProgress?.(`Lecture de l’étiquette : ${Math.round(message.progress * 100)} %`)
      }
    },
  })

  try {
    const result = await worker.recognize(file, { rotateAuto: true })
    const lines = result.data.text
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter((line) => line.length >= 3 && line.length <= 160)
      .slice(0, 20)

    const currentYear = new Date().getFullYear()
    const years = lines.join(" ").match(/\b(?:19\d{2}|20\d{2})\b/g) ?? []
    const vintageYear = years.map(Number).find((year) => year >= 1900 && year <= currentYear + 1) ?? null

    const usable = lines.filter((line) => !/^\d+$/.test(line))
    const hinted = usable.find((line) => WINE_HINT.test(line) && line.length >= 5)
    const longest = usable.reduce<string | null>((best, line) => best == null || line.length > best.length ? line : best, null)
    const name = (hinted ?? longest ?? null)
      ?.replace(/^[^A-Za-zÀ-ÿ0-9]+|[^A-Za-zÀ-ÿ0-9]+$/g, "")
      .slice(0, 120) ?? null

    return { name, vintageYear, text: lines.slice(0, 6).join(" / ") }
  } finally {
    await worker.terminate()
  }
}
