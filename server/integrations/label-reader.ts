/**
 * Lecture d'étiquette exécutée côté serveur avec Tesseract.js.
 *
 * Le navigateur envoie seulement la photo : l'initialisation WASM se fait sur
 * le serveur, ce qui évite les blocages observés sur mobile (iOS notamment).
 * Les données de langue sont lues depuis TESSDATA_PATH, jamais depuis un CDN.
 */
import { resolve } from "node:path"
import sharp from "sharp"
import { createWorker, PSM } from "tesseract.js"

export interface LabelReading {
  name: string | null
  vintageYear: number | null
  text: string
  /** Requêtes à essayer dans l'ordre, la première qui trouve des vins gagne. */
  suggestions: string[]
  producer?: string | null
  cuvee?: string | null
  appellation?: string | null
  region?: string | null
}

const TIMEOUT_MS = 25_000

// Mots génériques inutiles pour une recherche de producteur/cuvée.
const STOP_WORDS = new Set([
  "APPELLATION", "BOURGOGNE", "CONTROLEE", "PRODUIT", "FRANCE",
  "MOULIN", "VENT", "CHARDONNAY", "ALIGOTE", "CUVEE", "VIN", "VINS", "DE", "DU", "DES", "LA", "LE", "LES",
  "DOMAINE", "CHATEAU", "MAISON", "CLOS", "GRAND", "GRANDE", "PROPRIETE", "VIGNOBLE", "VIGNERON", "VIGNERONS",
  "BOUTEILLE", "MIS", "MISE", "EMBOUTEILLE", "CONTIENT", "SULFITES", "SULFITE", "ALCOOL", "VOL", "LITRE",
  "MILLESIME", "ORIGINE", "CONTROLEE", "RECOLTE", "TERROIR", "CAVE", "CAVES", "EARL", "SCEA", "SAS", "SARL",
  "CONSOMMER", "CONSEIL", "SERVICE", "DEGUSTATION", "PRODUCT", "FRANCE",
])

const LEGAL_LINE = /^(?:APPELLATION|PRODUIT|CONTIENT|MIS\s+EN|MISE\s+EN|EMBOUTEILLE|L['’]ABUS|A\s+CONSOMMER|CONSEIL|SERVICE|RECOLTE)/i
const NOISE_LINE = [
  /PRODUIT\s+DE\s+FRANCE/i,
  /CONTIENT\s+DES?\s+SULFITES?/i,
  /\bSULFITES?\b/i,
  /MIS\s+EN\s+BOUTEILLE/i,
  /EMBOUTEILLE/i,
  /\b\d+(?:[.,]\d+)?\s*%\s*(?:VOL)?/i,
  /\b\d+\s*(?:CL|ML)\b/i,
  /L['’]ABUS\s+D/i,
  /\bALCOOL\b/i,
  /A\s+CONSOMMER/i,
  /APPELLATION\s+D['’]ORIGINE/i,
  /ORIGINE\s+CONTROLEE/i,
  /^(?:WWW\.|HTTPS?:\/\/)/i,
]

const PRODUCER_LINE = /\b(?:DOMAINE|MAISON|CHATEAU|CLOS|CUVEE|PROPRIETE|VIGNOBLE|VIGNERONS?|EARL|SCEA|SAS|SARL|EXPLOITATION|LES)\b/i

// Appellations et cépages fréquents, classés du plus spécifique au plus générique.
// Les motifs sont appliqués sur du texte replié (majuscules sans accents) et
// tolèrent quelques erreurs OCR classiques.
const APPELLATIONS: Array<{ label: string; pattern: RegExp }> = [
  { label: "Moulin à Vent", pattern: /\b(?:MOULIN|IQULIN|MOUL1N)\s+(?:A\s+)?(?:VENT|VEN)\b/ },
  { label: "Châteauneuf-du-Pape", pattern: /\bCHATEAUNEUF(?:\s+(?:DU\s+)?PAPE)?\b/ },
  { label: "Côtes du Rhône", pattern: /\bCOTES?\s+DU\s+RHONE\b/ },
  { label: "Hermitage", pattern: /\bHERMITAGE\b/ },
  { label: "Crozes-Hermitage", pattern: /\bCROZES\b/ },
  { label: "Saint-Joseph", pattern: /\bSAINT\s*[- ]?\s*JOSEPH\b/ },
  { label: "Cornas", pattern: /\bCORNAS\b/ },
  { label: "Gigondas", pattern: /\bGIGONDAS\b/ },
  { label: "Vacqueyras", pattern: /\bVACQUEYRAS\b/ },
  { label: "Haut-Médoc", pattern: /\bHAUT\s*[- ]?\s*MEDOC\b/ },
  { label: "Margaux", pattern: /\bMARGAUX\b/ },
  { label: "Pauillac", pattern: /\bPAUILLAC\b/ },
  { label: "Saint-Julien", pattern: /\bSAINT\s*[- ]?\s*JULIEN\b/ },
  { label: "Saint-Émilion", pattern: /\bSAINT\s*[- ]?\s*EMILION\b/ },
  { label: "Pomerol", pattern: /\bPOMEROL\b/ },
  { label: "Sauternes", pattern: /\bSAUTERNES\b/ },
  { label: "Barsac", pattern: /\bBARSAC\b/ },
  { label: "Graves", pattern: /\bGRAVES\b/ },
  { label: "Médoc", pattern: /\bMEDOC\b/ },
  { label: "Bordeaux", pattern: /\bBORDEAUX\b/ },
  { label: "Beaujolais", pattern: /\bBEAUJOLAIS\b/ },
  { label: "Bourgogne", pattern: /\b(?:BOURGOGNE|JOURGOGNE|BOURGOCNE)\b/ },
  { label: "Chardonnay", pattern: /\b(?:CHARDONNAY|SHARDONNAY|HARDONNAY)\b/ },
  { label: "Aligoté", pattern: /\bALIGOT?[EÉ]?\b/ },
  { label: "Pinot Noir", pattern: /\bPINOT\s+NOIR\b/ },
  { label: "Sancerre", pattern: /\bSANCERRE\b/ },
  { label: "Chinon", pattern: /\bCHINON\b/ },
  { label: "Bourgueil", pattern: /\bBOURGUEIL\b/ },
  { label: "Vouvray", pattern: /\bVOUVRAY\b/ },
  { label: "Muscadet", pattern: /\bMUSCADET\b/ },
  { label: "Anjou", pattern: /\bANJOU\b/ },
  { label: "Saumur", pattern: /\bSAUMUR\b/ },
  { label: "Champagne", pattern: /\bCHAMPAGNE\b/ },
  { label: "Alsace", pattern: /\bALSACE\b/ },
  { label: "Riesling", pattern: /\bRIESLING\b/ },
  { label: "Gewurztraminer", pattern: /\bGEWURZTRAMINER\b/ },
  { label: "Coteaux Varois en Provence", pattern: /\bCOTEAUX?\s+VARO(?:IS)?\b/ },
  { label: "Provence", pattern: /\bPROVENCE\b/ },
  { label: "Bandol", pattern: /\bBANDOL\b/ },
  { label: "Cassis", pattern: /\bCASSIS\b/ },
  { label: "Languedoc", pattern: /\bLANGUEDOC\b/ },
  { label: "Pic Saint-Loup", pattern: /\bPIC\s+SAINT\s*[- ]?\s*LOUP\b/ },
  { label: "Corbières", pattern: /\bCORBIERES?\b/ },
  { label: "Minervois", pattern: /\bMINERVOIS\b/ },
  { label: "Faugères", pattern: /\bFAUGERES?\b/ },
  { label: "Roussillon", pattern: /\bROUSSILLON\b/ },
  { label: "Cahors", pattern: /\bCAHORS\b/ },
  { label: "Madiran", pattern: /\bMADIRAN\b/ },
  { label: "Gaillac", pattern: /\bGAILLAC\b/ },
  { label: "Jura", pattern: /\bJURA\b/ },
  { label: "Savoie", pattern: /\bSAVOIE\b/ },
  { label: "Corse", pattern: /\bCORSE\b/ },
  { label: "Côtes de Provence", pattern: /\bCOTES?\s+DE\s+PROVENCE\b/ },
  { label: "Côtes du Roussillon", pattern: /\bCOTES?\s+DU\s+ROUSSILLON\b/ },
]

const REGIONS: Array<{ label: string; pattern: RegExp }> = [
  { label: "Bourgogne", pattern: /\b(?:BOURGOGNE|JOURGOGNE)\b/ },
  { label: "Bordeaux", pattern: /\bBORDEAUX\b/ },
  { label: "Provence", pattern: /\bPROVENCE\b/ },
  { label: "Rhône", pattern: /\bRHONE\b/ },
  { label: "Loire", pattern: /\bLOIRE\b/ },
  { label: "Alsace", pattern: /\bALSACE\b/ },
  { label: "Languedoc", pattern: /\bLANGUEDOC\b/ },
  { label: "Roussillon", pattern: /\bROUSSILLON\b/ },
  { label: "Champagne", pattern: /\bCHAMPAGNE\b/ },
  { label: "Jura", pattern: /\bJURA\b/ },
  { label: "Savoie", pattern: /\bSAVOIE\b/ },
  { label: "Corse", pattern: /\bCORSE\b/ },
]

export function fold(value: string): string {
  return value
    .replace(/Œ/g, "OE")
    .replace(/œ/g, "oe")
    .replace(/Æ/g, "AE")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
}

function cleanLine(line: string): string {
  return line.replace(/\s+/g, " ").trim().replace(/^[^A-Za-zÀ-ÿ0-9]+|[^A-Za-zÀ-ÿ0-9]+$/g, "").trim()
}

function isNoiseLine(line: string): boolean {
  if (LEGAL_LINE.test(line)) return true
  return NOISE_LINE.some((pattern) => pattern.test(line))
}

function isUsefulLine(line: string): boolean {
  if (line.length < 3 || line.length > 160) return false
  return /[A-Za-zÀ-ÿ]{3}/.test(line) || /^[0-9OQ]{4}$/.test(line)
}

function findAppellations(foldedText: string): string[] {
  const matches: string[] = []
  let remaining = foldedText
  for (const { label, pattern } of APPELLATIONS) {
    if (!pattern.test(remaining)) continue
    matches.push(label)
    remaining = remaining.replace(pattern, " ")
    if (matches.length >= 2) break
  }
  if (matches.length <= 1) return matches
  // Deux appellations ne sont utiles ensemble que si la première est une
  // région large suivie d'un cépage ou d'une sous-appellation (Bourgogne
  // Chardonnay), sinon on garde la plus spécifique.
  const broad = new Set(["Bourgogne", "Bordeaux", "Loire", "Alsace", "Provence", "Languedoc", "Roussillon", "Rhône", "Jura", "Savoie", "Champagne", "Corse"])
  if (broad.has(matches[0]!) && /^(?:Chardonnay|Aligoté|Pinot Noir|Riesling|Gewurztraminer|Beaujolais|Médoc)$/.test(matches[1]!)) {
    return matches
  }
  return [matches[0]!]
}

function extractVintage(foldedText: string, currentYear: number): number | null {
  // Corrige les O/Q confondus avec des 0 dans les millésimes (2O19, 1Q98).
  const fixed = foldedText.replace(/\b[12][90OQ][0-9O]{2}\b/g, (value) => value.replace(/[OQ]/g, "0"))
  const years = [...fixed.matchAll(/\b(?:19|20)\d{2}\b/g)]
    .map((match) => Number(match[0]))
    .filter((year) => year >= 1900 && year <= currentYear + 1)
  return years.find((year) => year >= 1950) ?? years[0] ?? null
}

function scoreReading(reading: LabelReading): number {
  const words = reading.text
    .split(/[^A-Za-zÀ-ÿ0-9]+/)
    .filter((word) => word.length >= 3)
  let score = words.length
  if (reading.vintageYear != null) score += 3
  if (reading.name) score += 2
  if (reading.suggestions.some((value) => /\s/.test(value))) score += 2
  return score
}

/**
 * Transforme le texte brut Tesseract en propositions exploitables.
 * Exporté pour être testé sans lancer le moteur OCR.
 */
export function parseLabelText(rawText: string, now: number = Date.now()): Omit<LabelReading, "text"> & { lines: string[] } {
  const lines = rawText
    .split(/\r?\n/)
    .map(cleanLine)
    .filter(isUsefulLine)
    .slice(0, 40)

  const foldedText = fold(lines.join(" "))
  const currentYear = new Date(now).getFullYear()
  const vintageYear = extractVintage(foldedText, currentYear)
  const appellations = findAppellations(foldedText)
  const appellation = appellations.join(" ")
  const region = REGIONS.find(({ pattern }) => pattern.test(foldedText))?.label ?? null

  const usableLines = lines.filter((line) => !/^\d+$/.test(line))
  const readableLines = usableLines.filter((line) => !isNoiseLine(line))
  const candidateLines = readableLines.filter((line) => !/^[0-9OQ]{4}$/.test(line) && line.length >= 3)
  // Une ligne qui n'est que l'appellation (« MARGAUX », « COTEAUX VARO »)
  // fait doublon avec la requête d'appellation normalisée. Les régions sont
  // écartées pour la même raison : ce ne sont pas des noms de producteur.
  const queryLines = candidateLines.filter((line) => {
    if (PRODUCER_LINE.test(line)) return true
    const folded = fold(line)
    return !APPELLATIONS.some(({ pattern }) => pattern.test(folded))
      && !REGIONS.some(({ pattern }) => pattern.test(folded))
  })

  const ranked = queryLines
    .map((line, index) => ({
      line,
      index,
      score: (PRODUCER_LINE.test(line) ? 3 : 0)
        + (line.length >= 6 && line.length <= 80 ? 1 : 0)
        + (appellations.some((value) => fold(line).includes(fold(value))) ? 1 : 0)
        + Math.max(0, 4 - index) / 4,
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)

  // Un domaine se reconnaît à son préfixe, mais beaucoup d'étiquettes
  // n'en ont pas : on accepte alors la première ligne « marque » haute.
  const producer = (ranked.find((entry) => PRODUCER_LINE.test(entry.line))
    ?? ranked.find((entry) => entry.index <= 8 && entry.line.length >= 4 && /\p{L}{4}/u.test(entry.line)))?.line ?? null
  const producerIndex = producer ? queryLines.indexOf(producer) : -1
  const cuvee = queryLines
    .map((line, index) => ({ line, index }))
    .filter(({ line, index }) => index > producerIndex && index - producerIndex <= 4
      && line !== producer && line.length >= 3 && line.length <= 28 && !/\d/.test(line))
    .sort((a, b) => a.index - b.index)[0]?.line ?? null

  const longest = queryLines.reduce<string | null>((best, line) => best == null || line.length > best.length ? line : best, null)

  const words = queryLines
    .flatMap((line) => line.split(/[^A-Za-zÀ-ÿ]+/))
    .map((word) => word.trim())
    .filter((word) => word.length >= 5 && !STOP_WORDS.has(fold(word)))
  const uniqueWords = [...new Set(words)].slice(0, 3)

  const name = producer
    ? [producer, cuvee && !fold(producer).includes(fold(cuvee)) ? cuvee : null].filter(Boolean).join(" ")
    : appellation || longest || null

  const suggestions = [
    name,
    producer,
    cuvee,
    longest,
    appellation,
    region,
    ...uniqueWords,
    ...queryLines,
  ]
    .filter((value): value is string => Boolean(value && value.trim().length >= 3))
    .map((value) => value.slice(0, 120))

  const unique: string[] = []
  const seen = new Set<string>()
  for (const suggestion of suggestions) {
    const key = fold(suggestion)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(suggestion)
    if (unique.length >= 4) break
  }

  const textLines = lines.slice(0, 8)

  return {
    name,
    vintageYear,
    suggestions: unique,
    producer,
    cuvee,
    appellation: appellation || null,
    region,
    lines: textLines,
  }
}

type OcrWorker = Awaited<ReturnType<typeof createWorker>>

let workerPromise: Promise<OcrWorker> | null = null
let workQueue: Promise<unknown> = Promise.resolve()
let idleTimer: ReturnType<typeof setTimeout> | null = null
const IDLE_SHUTDOWN_MS = 60_000

function langPath(): string {
  return resolve(process.env.TESSDATA_PATH ?? "./public/tesseract")
}

function clearIdleShutdown(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
}

function scheduleIdleShutdown(): void {
  clearIdleShutdown()
  idleTimer = setTimeout(() => {
    idleTimer = null
    if (!workerPromise) return
    const pending = workerPromise
    workerPromise = null
    void pending.then((worker) => resetWorkerInstance(worker)).catch(() => {})
  }, IDLE_SHUTDOWN_MS)
  idleTimer.unref?.()
}

function getWorker(): Promise<OcrWorker> {
  if (!workerPromise) {
    const created = createWorker("fra+eng", 1, { langPath: langPath(), cacheMethod: "none" })
    workerPromise = created.catch((error) => {
      workerPromise = null
      throw error
    })
  }
  return workerPromise
}

async function resetWorkerInstance(worker: OcrWorker | null): Promise<void> {
  if (!worker) return
  await Promise.race([
    worker.terminate().catch(() => {}),
    new Promise<void>((resolveReset) => setTimeout(resolveReset, 5_000)),
  ])
}

async function resetWorker(worker: OcrWorker | null): Promise<void> {
  workerPromise = null
  await resetWorkerInstance(worker)
}

function withOcrWorker<T>(operation: (worker: OcrWorker) => Promise<T>): Promise<T> {
  const run = workQueue.then(async () => {
    clearIdleShutdown()
    let worker: OcrWorker | null = null
    try {
      worker = await getWorker()
      return await operation(worker)
    } catch (error) {
      await resetWorker(worker)
      throw error
    } finally {
      scheduleIdleShutdown()
    }
  })
  workQueue = run.then(() => undefined, () => undefined)
  return run
}

async function recognizeWithTimeout(worker: OcrWorker, image: Buffer, psm: PSM) {
  await worker.setParameters({ tessedit_pageseg_mode: psm })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      worker.recognize(image),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Lecture d’étiquette trop longue.")), TIMEOUT_MS)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Agrandit, redresse et augmente le contraste avant Tesseract. Sur une photo
 * de bouteille entière, le texte de l'étiquette occupe peu de pixels : ce
 * prétraitement améliore nettement la lecture des caractères.
 */
async function prepareOcrImage(image: Buffer): Promise<Buffer> {
  try {
    return await sharp(image, { failOn: "error", limitInputPixels: 40_000_000 })
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize({ width: 2400, fit: "inside", withoutEnlargement: false })
      .greyscale()
      .normalise()
      .sharpen()
      .png()
      .toBuffer()
  } catch {
    return image
  }
}

export async function readLabelImage(image: Buffer): Promise<LabelReading> {
  const prepared = await prepareOcrImage(image)
  return withOcrWorker(async (worker) => {
    // Deux modes de segmentation : le texte dispersé (titres + mentions) et
    // la détection automatique de blocs. On garde la lecture la plus riche.
    const passes = [PSM.SPARSE_TEXT, PSM.AUTO] as const
    let best: LabelReading | null = null
    let lastError: unknown = null
    for (const psm of passes) {
      try {
        const result = await recognizeWithTimeout(worker, prepared, psm)
        const parsed = parseLabelText(result.data.text)
        const reading: LabelReading = {
          name: parsed.name,
          vintageYear: parsed.vintageYear,
          text: parsed.lines.join(" / "),
          suggestions: parsed.suggestions,
          producer: parsed.producer,
          cuvee: parsed.cuvee,
          appellation: parsed.appellation,
          region: parsed.region,
        }
        if (!best || scoreReading(reading) > scoreReading(best)) best = reading
      } catch (error) {
        lastError = error
        // Un timeout ou une erreur peut laisser le worker occupé : on le
        // remplace pour la requête suivante.
        await resetWorker(worker)
        break
      }
    }
    if (!best) throw lastError instanceof Error ? lastError : new Error("Lecture d’étiquette impossible.")
    return best
  })
}
