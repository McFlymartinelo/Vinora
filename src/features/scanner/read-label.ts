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
const MAX_SIDE = 1600
const TIMEOUT_MS = 45_000

export async function readWineLabel(
  file: File,
  onProgress?: (message: string) => void,
): Promise<LabelReading> {
  if (file.size > 12_000_000) throw new Error("Image trop volumineuse (12 Mo maximum).")

  onProgress?.("Préparation de la photo…")
  const image = await prepareImage(file)

  const { createWorker, PSM } = await import("tesseract.js")
  onProgress?.("Chargement du moteur OCR…")
  // Tout est servi depuis le même origine : le CSP production reste strict.
  // Une seule langue (fr) : le modèle anglais ajoutait 2,8 Mo sans bénéfice
  // sur des étiquettes françaises.
  const workerPromise = createWorker("fra", 1, {
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract",
    langPath: "/tesseract",
    workerBlobURL: false,
    logger: (message) => {
      const percent = typeof message.progress === "number" ? ` ${Math.round(message.progress * 100)} %` : ""
      onProgress?.(`Lecture de l’étiquette : ${message.status}${percent}`)
    },
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  let worker: Awaited<typeof workerPromise> | undefined
  try {
    worker = await Promise.race([
      workerPromise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Le moteur OCR met trop de temps à charger. Vérifie ta connexion et réessaie.")), TIMEOUT_MS)
      }),
    ])
    if (timer) clearTimeout(timer)
    timer = undefined
    // Les étiquettes sont du texte épars : PSM 11 évite la segmentation auto,
    // qui est lente sur les photos haute résolution de téléphone.
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, preserve_interword_spaces: "1" })
    const recognition = worker.recognize(image)
    const result = await Promise.race([
      recognition,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Lecture trop longue. Photographie l’étiquette de plus près et réessaie.")), TIMEOUT_MS)
      }),
    ])
    if (timer) clearTimeout(timer)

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
    if (timer) clearTimeout(timer)
    await worker?.terminate().catch(() => {})
  }
}

/** Réduit la photo avant OCR : 12 Mpx prenaient plusieurs minutes sur mobile. */
async function prepareImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.type === "image/jpeg") return file

    const canvas = document.createElement("canvas")
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const context = canvas.getContext("2d")
    if (!context) return file
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Image illisible.")), "image/jpeg", 0.85)
    })
  } finally {
    bitmap.close()
  }
}
