/**
 * Moteur de règles déterministe Vinora.
 *
 * Ce module est volontairement pur (aucune dépendance Node ou React) afin
 * d'être partagé entre le serveur (validation post-IA) et le client
 * (affichage du statut de garde et des conseils de service).
 */

export const WINE_COLORS = ["RED", "WHITE", "ROSE", "SPARKLING", "SWEET"] as const
export type WineColor = (typeof WINE_COLORS)[number]

export const WINE_TYPES = ["still", "sparkling", "champagne", "fortified", "sweet", "other"] as const
export type WineType = (typeof WINE_TYPES)[number]

export interface WineCatalogData {
  name: string
  winery: string
  appellation: string
  region: string
  country: string
  color: WineColor
  vintage: number | null
  grapes: string[]
  drinkFromYear: number
  peakStartYear: number
  peakEndYear: number
  drinkUntilYear: number
  servingTempC: number
  decantingMinutes: number
  foodPairings: string[]
  sommelierNote: string
  alcoholByVolume: number | null
}

export interface WineCatalogCandidate {
  name?: string | null
  winery?: string | null
  appellation?: string | null
  region?: string | null
  country?: string | null
  color?: string | null
  vintage?: number | null
  vintageYear?: number | null
  grapes?: string[] | string | null
  drinkFromYear?: number | null
  peakStartYear?: number | null
  peakEndYear?: number | null
  drinkUntilYear?: number | null
  drinkToYear?: number | null
  servingTempC?: number | null
  decantingMinutes?: number | null
  foodPairings?: string[] | string | null
  sommelierNote?: string | null
  alcoholByVolume?: number | null
  abv?: number | null
  wineType?: string | null
}

export interface WineRulesContext {
  currentYear: number
  purchaseYear?: number | null
  cellarTempC?: number | null
  wineType?: string | null
}

export interface WineRulesResult {
  catalog: WineCatalogData
  wineType: WineType
  corrections: string[]
}

export function foldWineText(value: unknown): string {
  if (typeof value !== "string") return ""
  return value
    .replace(/Œ/g, "OE")
    .replace(/œ/g, "oe")
    .replace(/Æ/g, "AE")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

export function normalizeWineColor(value: unknown, hintText = ""): WineColor {
  const folded = foldWineText(value)
  if (["red", "rouge", "rubis"].includes(folded)) return "RED"
  if (["white", "blanc", "blanc sec"].includes(folded)) return "WHITE"
  if (["rose", "rosé"].includes(folded) || folded.includes("rose")) return "ROSE"
  if (["sparkling", "effervescent", "champagne", "bulles", "mousseux", "petillant"].some((word) => folded === word || folded.includes(word))) {
    return "SPARKLING"
  }
  if (["sweet", "doux", "moelleux", "liquoreux", "sucré", "sucre"].includes(folded)) return "SWEET"

  const text = foldWineText(`${value ?? ""} ${hintText}`)
  if (/\b(champagne|cremant|sparkling|mousseux|petillant|effervescent)\b/.test(text)) return "SPARKLING"
  if (/\b(sauternes|barsac|monbazillac|liquoreux|vendanges tardives|coteaux du layon|quarts de chaume|sweet)\b/.test(text)) return "SWEET"
  if (/\b(rose|rosé)\b/.test(text)) return "ROSE"
  if (/\b(blanc|white|chardonnay|sauvignon|riesling|muscadet|aligote|chenin|viognier)\b/.test(text)) return "WHITE"
  return "RED"
}

export function normalizeAppellation(value: unknown): string {
  if (typeof value !== "string") return ""
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 180)
}

/**
 * Normalise un fragment de clé de cache : accents/casse/ponctuation via
 * `foldWineText`, puis abréviations fréquentes (« Ch. » → « chateau ») pour
 * éviter les doublons quand une étiquette écrit « Ch. Margaux » et une autre
 * « Château Margaux ».
 */
export function normalizeWineCacheText(value: unknown): string {
  return foldWineText(value)
    .split(" ")
    .filter(Boolean)
    .map((token) => {
      if (token === "ch" || token === "chateaux") return "chateau"
      if (token === "st") return "saint"
      if (token === "ste") return "sainte"
      return token
    })
    .join(" ")
}

export function buildWineCacheKey(input: {
  winery?: string | null
  name?: string | null
  appellation?: string | null
  vintage?: number | null
  color?: WineColor | string | null
}): string {
  const color = normalizeWineColor(input.color, `${input.name ?? ""} ${input.appellation ?? ""}`)
  const vintage = normalizeVintage(input.vintage)
  return [
    normalizeWineCacheText(input.winery) || "-",
    normalizeWineCacheText(input.name) || "-",
    normalizeWineCacheText(normalizeAppellation(input.appellation)) || "-",
    vintage == null ? "nv" : String(vintage),
    color,
  ].join("|")
}

interface CategoryRule {
  id:
    | "ROSE"
    | "ROSE_BANDOL"
    | "WHITE_LIGHT"
    | "WHITE_AGING"
    | "SWEET"
    | "SPARKLING_NV"
    | "SPARKLING"
    | "RED_LIGHT"
    | "RED_STRUCTURED"
    | "RED_GENERIC"
  aging: boolean
  prestige?: boolean
}

const PRESTIGE_RED_KEYWORDS = [
  "grand cru", "grand cru classe", "cru classe", "premier cru", "1er cru",
  "pomerol", "pauillac", "margaux", "saint julien",
  "chateauneuf du pape", "cote rotie", "hermitage",
  "latour", "lafite", "mouton rothschild", "haut brion", "cheval blanc",
  "ausone", "petrus", "clos de vougeot", "romanee conti", "chambertin",
  "musigny", "corton charlemagne", "montrachet",
]

const CRU_BEAUJOLAIS = [
  "morgon", "fleurie", "brouilly", "cote de brouilly", "chiroubles",
  "regnie", "julienas", "saint amour", "moulin a vent",
]

const STRUCTURED_RED_KEYWORDS = [
  "bordeaux", "medoc", "haut medoc", "graves", "pessac", "pessac leognan",
  "saint emilion", "pomerol", "pauillac", "margaux", "saint julien",
  "cotes de castillon", "fronsac", "lalande de pomerol", "montagne saint emilion",
  "rhone", "cotes du rhone", "chateauneuf", "gigondas", "vacqueyras",
  "cote rotie", "hermitage", "cornas", "saint joseph", "crozes hermitage",
  "bandol", "cahors", "madiran", "fronton", "gaillac",
  "saint chinian", "pic saint loup", "corbieres", "minervois", "faugeres",
  "languedoc", "roussillon", "cotes du roussillon", "jurancon",
  "gevrey", "nuits", "vosne", "pommard", "volnay", "corton", "beaune",
  "santenay", "fixin", "marsannay", "chambolle", "morey", "vougeot",
  "clos de",
]

const LIGHT_RED_KEYWORDS = [
  "gamay", "beaujolais", "pinot noir", "alsace pinot noir", "sancerre rouge",
  "valpolicella", "mondeuse", "poulsard", "trousseau",
]

const LIGHT_WHITE_KEYWORDS = [
  "aligote", "sauvignon", "muscadet", "pinot grigio", "pinot gris",
  "colombard", "ugni blanc", "vermentino", "picpoul", "viognier",
  "sancerre", "pouilly fume", "pouilly-fume", "entre deux mers",
  "cotes de gascogne", "vic bilh", "gros manseng", "petit manseng",
]

const AGING_WHITE_KEYWORDS = [
  "bourgogne", "chardonnay", "pessac", "pessac leognan", "chenin",
  "alsace grand cru", "chablis", "meursault", "puligny", "chassagne",
  "montrachet", "corton", "hermitage", "condrieu", "graves",
  "savennieres", "vouvray", "jura", "chateau chalon", "riesling",
  "grand cru", "premier cru", "1er cru", "bienvenues", "batard",
  "chevalier", "echezeaux", "mersault",
]

const SWEET_KEYWORDS = [
  "sauternes", "barsac", "monbazillac", "liquoreux", "vendanges tardives",
  "coteaux du layon", "quarts de chaume", "bonnezeaux", "sainte croix du mont",
  "cerons", "loupiac", "maury", "banyuls", "rivesaltes", "muscat de",
]

const FORTIFIED_KEYWORDS = ["porto", "port", "xeres", "sherry", "madère", "madeira", "banyuls", "maury", "rivesaltes"]

function normalizeVintage(value: unknown): number | null {
  const num = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN
  if (!Number.isSafeInteger(num) || num < 1800 || num > 2200) return null
  return num
}

function clampYear(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN
  const safeMin = Math.max(1800, Math.min(min, max))
  const safeMax = Math.min(2200, Math.max(min, max))
  const base = Number.isFinite(num) ? Math.round(num) : fallback
  return Math.max(safeMin, Math.min(safeMax, base))
}

function safeYearContext(value: unknown, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value)
  return Number.isSafeInteger(num) && num >= 1800 && num <= 2200 ? num : fallback
}

function sanitizeString(value: unknown, max: number): string {
  if (typeof value !== "string") return ""
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
}

function sanitizeList(value: unknown, maxItems: number, maxLength: number): string[] {
  const items = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,;/\n]/)
      : []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of items) {
    const clean = sanitizeString(item, maxLength)
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(clean)
    if (result.length >= maxItems) break
  }
  return result
}

function classifyWine(candidate: WineCatalogCandidate, color: WineColor): CategoryRule {
  const text = foldWineText([
    candidate.name,
    candidate.winery,
    candidate.appellation,
    candidate.region,
    candidate.grapes,
    candidate.wineType,
  ].filter(Boolean).join(" "))

  const prestige = PRESTIGE_RED_KEYWORDS.some((keyword) => text.includes(keyword))

  if (color === "ROSE") {
    if (text.includes("bandol")) return { id: "ROSE_BANDOL", aging: true }
    return { id: "ROSE", aging: false }
  }
  if (color === "SPARKLING") {
    const isNV = normalizeVintage(candidate.vintage ?? candidate.vintageYear) == null
    if (isNV) return { id: "SPARKLING_NV", aging: false }
    return { id: "SPARKLING", aging: true, prestige }
  }
  if (color === "SWEET") return { id: "SWEET", aging: true, prestige }

  if (color === "WHITE") {
    if (SWEET_KEYWORDS.some((keyword) => text.includes(keyword))) return { id: "SWEET", aging: true, prestige }
    const light = LIGHT_WHITE_KEYWORDS.some((keyword) => text.includes(keyword))
    const aging = AGING_WHITE_KEYWORDS.some((keyword) => text.includes(keyword))
    if (light && !prestige) return { id: "WHITE_LIGHT", aging: false }
    if (aging || prestige) return { id: "WHITE_AGING", aging: true, prestige }
    return { id: "WHITE_LIGHT", aging: false }
  }

  // RED
  const cruBeaujolais = CRU_BEAUJOLAIS.some((keyword) => text.includes(keyword))
  const structured = STRUCTURED_RED_KEYWORDS.some((keyword) => text.includes(keyword))
  const light = LIGHT_RED_KEYWORDS.some((keyword) => text.includes(keyword))
  if (cruBeaujolais || prestige) return { id: "RED_STRUCTURED", aging: true, prestige }
  if (light && !structured) return { id: "RED_LIGHT", aging: false }
  if (structured) return { id: "RED_STRUCTURED", aging: true, prestige: false }
  if (light) return { id: "RED_LIGHT", aging: false }
  return { id: "RED_GENERIC", aging: false }
}

function inferWineType(
  color: WineColor,
  category: CategoryRule,
  candidate: WineCatalogCandidate,
  context: WineRulesContext,
): WineType {
  const explicit = typeof candidate.wineType === "string"
    ? candidate.wineType
    : typeof context.wineType === "string"
      ? context.wineType
      : null
  if (explicit && (WINE_TYPES as readonly string[]).includes(explicit)) {
    if (explicit === "still" && color === "SPARKLING") return "sparkling"
    return explicit as WineType
  }
  const text = foldWineText(`${candidate.name ?? ""} ${candidate.appellation ?? ""} ${candidate.winery ?? ""}`)
  if (category.id === "SPARKLING" || category.id === "SPARKLING_NV") {
    return text.includes("champagne") ? "champagne" : "sparkling"
  }
  if (color === "SWEET" || category.id === "SWEET") return "sweet"
  if (FORTIFIED_KEYWORDS.some((keyword) => text.includes(keyword))) return "fortified"
  return "still"
}

function defaultServingTemp(color: WineColor, category: CategoryRule): number {
  if (color === "RED") return category.id === "RED_STRUCTURED" ? 17 : 16
  if (color === "WHITE") return category.id === "WHITE_AGING" ? 11 : 10
  if (color === "ROSE") return 9
  if (color === "SPARKLING") return 8
  return 10
}

function defaultDecanting(category: CategoryRule): number {
  switch (category.id) {
    case "RED_STRUCTURED": return 60
    case "RED_GENERIC": return 30
    case "RED_LIGHT": return 15
    case "WHITE_AGING": return 15
    default: return 0
  }
}

function defaultPairings(color: WineColor, category: CategoryRule): string[] {
  if (category.id === "RED_STRUCTURED") return ["Viandes rouges", "Gigot d’agneau", "Fromages affinés"]
  if (color === "RED") return ["Charcuterie", "Volailles rôties", "Pâtes au fromage"]
  if (color === "WHITE") return category.id === "WHITE_AGING" ? ["Poissons nobles", "Volailles à la crème", "Comté"] : ["Fruits de mer", "Poissons grillés", "Chèvre frais"]
  if (color === "ROSE") return ["Cuisine méditerranéenne", "Grillades", "Salades d’été"]
  if (color === "SPARKLING") return ["Apéritif", "Huîtres", "Fruits de mer"]
  return ["Foie gras", "Desserts aux fruits", "Roquefort"]
}

function defaultSommelierNote(category: CategoryRule, color: WineColor, vintage: number | null): string {
  const millesime = vintage ? `du millésime ${vintage}` : "sans millésime"
  switch (category.id) {
    case "RED_STRUCTURED":
      return `Vin ${color === "RED" ? "rouge" : "blanc"} de garde ${millesime} : ouvrir idéalement dans sa fenêtre d’apogée et carafer avant le service.`
    case "RED_LIGHT":
      return `Rouge léger ${millesime} : à boire sur le fruit dans les prochaines années, légèrement rafraîchi.`
    case "WHITE_LIGHT":
      return `Blanc vif ${millesime} : privilégier la fraîcheur et le service assez frais.`
    case "WHITE_AGING":
      return `Blanc de garde ${millesime} : laisser s’exprimer le gras et la minéralité, sans trop le rafraîchir.`
    case "ROSE":
      return `Rosé ${millesime} : à boire jeune et frais pour conserver sa vivacité.`
    case "ROSE_BANDOL":
      return `Rosé de garde de Bandol ${millesime} : gagne en complexité avec quelques années de cave.`
    case "SPARKLING_NV":
      return "Champagne ou effervescent sans millésime : à boire dans les trois ans suivant l’achat."
    case "SPARKLING":
      return `Effervescent millésimé ${millesime} : servir frais et ouvrir avec précaution.`
    case "SWEET":
      return `Vin doux ${millesime} : servir frais, idéalement sur un foie gras ou un dessert peu sucré.`
    default:
      return `Vin ${millesime} : respecter la fenêtre de garde indiquée.`
  }
}

/**
 * Corrige et borne une proposition (IA ou manuelle) selon les règles métier.
 */
export function applyWineRules(
  candidate: WineCatalogCandidate,
  context: WineRulesContext,
): WineRulesResult {
  const corrections: string[] = []
  const currentYear = safeYearContext(context.currentYear, new Date().getFullYear())
  const purchaseYear = safeYearContext(context.purchaseYear ?? currentYear, currentYear)
  const cellarTempC = typeof context.cellarTempC === "number" && Number.isFinite(context.cellarTempC)
    ? Math.round(context.cellarTempC)
    : 12

  const name = sanitizeString(candidate.name, 180) || "Vin sans nom"
  const winery = sanitizeString(candidate.winery, 180) || "Producteur non renseigné"
  const appellation = normalizeAppellation(candidate.appellation) || "Appellation non précisée"
  const region = sanitizeString(candidate.region, 120) || "Région non précisée"
  const country = sanitizeString(candidate.country, 100) || "Pays non précisé"
  const color = normalizeWineColor(candidate.color, `${name} ${appellation} ${candidate.wineType ?? ""}`)
  const rawVintage = candidate.vintage !== undefined ? candidate.vintage : candidate.vintageYear
  const vintage = normalizeVintage(rawVintage)
  if (rawVintage != null && vintage == null) corrections.push("Millésime invalide ignoré.")
  const category = classifyWine({ ...candidate, name, winery, appellation, region }, color)
  const wineType = inferWineType(color, category, { ...candidate, name, winery, appellation, region }, { ...context, currentYear })

  const rawFrom = candidate.drinkFromYear
  const rawUntil = candidate.drinkUntilYear ?? candidate.drinkToYear
  const rawPeakStart = candidate.peakStartYear
  const rawPeakEnd = candidate.peakEndYear
  const baseYear = vintage ?? purchaseYear

  let drinkFrom: number
  let drinkUntil: number
  let defaultPeakStart: number
  let defaultPeakEnd: number

  const clampUntil = (min: number, max: number, fallback: number) => {
    const next = clampYear(rawUntil, min, max, fallback)
    if (rawUntil != null && next !== Math.round(Number(rawUntil))) {
      corrections.push(`Fin de garde ajustée à ${next} (plafond/plancher métier).`)
    }
    return next
  }

  switch (category.id) {
    case "SPARKLING_NV": {
      const expectedUntil = Math.min(2200, purchaseYear + 3)
      drinkUntil = expectedUntil
      if (rawUntil != null && Math.round(Number(rawUntil)) !== expectedUntil) {
        corrections.push(`Effervescent sans millésime : fin de garde calée sur l’année d’achat + 3 (${expectedUntil}).`)
      }
      drinkFrom = clampYear(rawFrom, Math.min(purchaseYear, drinkUntil), drinkUntil, Math.min(purchaseYear, drinkUntil))
      defaultPeakStart = drinkFrom
      defaultPeakEnd = drinkUntil
      break
    }
    case "ROSE": {
      if (vintage != null) {
        drinkUntil = clampUntil(vintage + 1, vintage + 2, vintage + 2)
        drinkFrom = clampYear(rawFrom, vintage, Math.min(vintage + 2, drinkUntil), vintage)
        defaultPeakStart = Math.min(drinkUntil, vintage + 1)
        defaultPeakEnd = Math.min(drinkUntil, vintage + 2)
      } else {
        drinkUntil = clampUntil(baseYear, baseYear + 2, baseYear + 2)
        drinkFrom = clampYear(rawFrom, baseYear, drinkUntil, baseYear)
        defaultPeakStart = drinkFrom
        defaultPeakEnd = drinkUntil
      }
      break
    }
    case "ROSE_BANDOL": {
      if (vintage != null) {
        drinkUntil = clampUntil(vintage + 3, vintage + 6, vintage + 5)
        drinkFrom = clampYear(rawFrom, vintage, Math.min(vintage + 2, drinkUntil), vintage)
        defaultPeakStart = Math.min(drinkUntil, vintage + 2)
        defaultPeakEnd = Math.min(drinkUntil, vintage + 4)
      } else {
        drinkUntil = clampUntil(baseYear + 2, baseYear + 6, baseYear + 4)
        drinkFrom = clampYear(rawFrom, baseYear, drinkUntil, baseYear)
        defaultPeakStart = drinkFrom
        defaultPeakEnd = drinkUntil
      }
      break
    }
    case "WHITE_LIGHT": {
      if (vintage != null) {
        drinkUntil = clampUntil(vintage + 2, vintage + 3, vintage + 3)
        drinkFrom = clampYear(rawFrom, vintage, Math.min(vintage + 2, drinkUntil), vintage)
        defaultPeakStart = Math.min(drinkUntil, vintage + 1)
        defaultPeakEnd = Math.min(drinkUntil, vintage + 2)
      } else {
        drinkUntil = clampUntil(baseYear + 1, baseYear + 3, baseYear + 2)
        drinkFrom = clampYear(rawFrom, baseYear, drinkUntil, baseYear)
        defaultPeakStart = Math.min(drinkUntil, baseYear + 1)
        defaultPeakEnd = drinkUntil
      }
      break
    }
    case "WHITE_AGING": {
      if (vintage != null) {
        drinkUntil = clampUntil(vintage + 4, vintage + 8, vintage + 6)
        drinkFrom = clampYear(rawFrom, vintage, Math.min(vintage + 4, drinkUntil), vintage + 1)
        defaultPeakStart = Math.min(drinkUntil, vintage + 3)
        defaultPeakEnd = Math.min(drinkUntil, vintage + 6)
      } else {
        drinkUntil = clampUntil(baseYear + 3, baseYear + 6, baseYear + 5)
        drinkFrom = clampYear(rawFrom, baseYear, drinkUntil, baseYear)
        defaultPeakStart = Math.min(drinkUntil, baseYear + 2)
        defaultPeakEnd = Math.min(drinkUntil, baseYear + 5)
      }
      break
    }
    case "SWEET": {
      if (vintage != null) {
        drinkUntil = clampUntil(vintage + 6, vintage + 25, vintage + 12)
        drinkFrom = clampYear(rawFrom, vintage, Math.min(vintage + 6, drinkUntil), vintage + 1)
        defaultPeakStart = Math.min(drinkUntil, vintage + 4)
        defaultPeakEnd = Math.min(drinkUntil, vintage + 10)
      } else {
        drinkUntil = clampUntil(baseYear + 4, baseYear + 15, baseYear + 8)
        drinkFrom = clampYear(rawFrom, baseYear, drinkUntil, baseYear)
        defaultPeakStart = Math.min(drinkUntil, baseYear + 2)
        defaultPeakEnd = drinkUntil
      }
      break
    }
    case "SPARKLING": {
      if (vintage != null) {
        const minUntil = category.prestige ? vintage + 8 : vintage + 3
        const maxUntil = category.prestige ? vintage + 20 : vintage + 10
        drinkUntil = clampUntil(minUntil, maxUntil, category.prestige ? vintage + 12 : vintage + 6)
        drinkFrom = clampYear(rawFrom, vintage, Math.min(vintage + 3, drinkUntil), vintage + 1)
        defaultPeakStart = Math.min(drinkUntil, vintage + 4)
        defaultPeakEnd = Math.min(drinkUntil, vintage + 8)
      } else {
        drinkUntil = clampUntil(baseYear + 2, baseYear + 6, baseYear + 4)
        drinkFrom = clampYear(rawFrom, baseYear, drinkUntil, baseYear)
        defaultPeakStart = Math.min(drinkUntil, baseYear + 1)
        defaultPeakEnd = Math.min(drinkUntil, baseYear + 3)
      }
      break
    }
    case "RED_LIGHT": {
      if (vintage != null) {
        drinkUntil = clampUntil(vintage + 1, vintage + 3, vintage + 2)
        drinkFrom = clampYear(rawFrom, vintage, Math.min(vintage + 2, drinkUntil), vintage)
        defaultPeakStart = Math.min(drinkUntil, vintage + 1)
        defaultPeakEnd = Math.min(drinkUntil, vintage + 2)
      } else {
        drinkUntil = clampUntil(baseYear + 1, baseYear + 3, baseYear + 2)
        drinkFrom = clampYear(rawFrom, baseYear, drinkUntil, baseYear)
        defaultPeakStart = drinkFrom
        defaultPeakEnd = drinkUntil
      }
      break
    }
    case "RED_STRUCTURED": {
      if (vintage != null) {
        const minUntil = category.prestige ? vintage + 15 : vintage + 5
        const maxUntil = category.prestige ? vintage + 30 : vintage + 15
        drinkUntil = clampUntil(minUntil, maxUntil, category.prestige ? vintage + 18 : vintage + 10)
        drinkFrom = clampYear(rawFrom, vintage, Math.min(vintage + 5, drinkUntil), vintage + 1)
        defaultPeakStart = Math.min(drinkUntil, category.prestige ? vintage + 7 : vintage + 4)
        defaultPeakEnd = Math.min(drinkUntil, category.prestige ? vintage + 15 : vintage + 10)
      } else {
        const minUntil = category.prestige ? baseYear + 8 : baseYear + 3
        const maxUntil = category.prestige ? baseYear + 20 : baseYear + 10
        drinkUntil = clampUntil(minUntil, maxUntil, category.prestige ? baseYear + 12 : baseYear + 6)
        drinkFrom = clampYear(rawFrom, baseYear, drinkUntil, baseYear)
        defaultPeakStart = Math.min(drinkUntil, baseYear + 2)
        defaultPeakEnd = Math.min(drinkUntil, baseYear + 6)
      }
      break
    }
    case "RED_GENERIC":
    default: {
      if (vintage != null) {
        drinkUntil = clampUntil(vintage + 3, vintage + 8, vintage + 5)
        drinkFrom = clampYear(rawFrom, vintage, Math.min(vintage + 2, drinkUntil), vintage)
        defaultPeakStart = Math.min(drinkUntil, vintage + 2)
        defaultPeakEnd = Math.min(drinkUntil, vintage + 5)
      } else {
        drinkUntil = clampUntil(baseYear + 2, baseYear + 6, baseYear + 4)
        drinkFrom = clampYear(rawFrom, baseYear, drinkUntil, baseYear)
        defaultPeakStart = Math.min(drinkUntil, baseYear + 1)
        defaultPeakEnd = Math.min(drinkUntil, baseYear + 3)
      }
      break
    }
  }

  // Cave fraîche (≤ 10 °C) : +1 an sur les vins de garde.
  if (cellarTempC <= 10 && category.aging) {
    const extended = Math.min(2200, drinkUntil + 1)
    if (extended !== drinkUntil) {
      drinkUntil = extended
      corrections.push(`Cave fraîche (${cellarTempC} °C) : fin de garde prolongée d’un an (${drinkUntil}).`)
    }
  }
  if (drinkFrom > drinkUntil) {
    drinkFrom = drinkUntil
    corrections.push("Début de garde réaligné sur la fin de garde.")
  }

  const providedPeakStart = rawPeakStart == null ? null : normalizeVintage(rawPeakStart) ?? null
  const providedPeakEnd = rawPeakEnd == null ? null : normalizeVintage(rawPeakEnd) ?? null
  let peakStart = clampYear(providedPeakStart ?? defaultPeakStart, drinkFrom, drinkUntil, defaultPeakStart)
  let peakEnd = clampYear(providedPeakEnd ?? defaultPeakEnd, drinkFrom, drinkUntil, defaultPeakEnd)
  if (peakStart > peakEnd) {
    const swap = peakStart
    peakStart = peakEnd
    peakEnd = swap
    corrections.push("Apogée inversée remise dans l’ordre chronologique.")
  }
  if (peakStart < drinkFrom) peakStart = drinkFrom
  if (peakEnd > drinkUntil) peakEnd = drinkUntil
  if (peakEnd < peakStart) peakEnd = peakStart
  if (peakStart > peakEnd) peakStart = peakEnd
  if (
    (providedPeakStart != null && peakStart !== providedPeakStart)
    || (providedPeakEnd != null && peakEnd !== providedPeakEnd)
  ) {
    if (!corrections.some((entry) => entry.includes("Apogée"))) {
      corrections.push("Années d’apogée bornées à la fenêtre de garde.")
    }
  }

  const grapes = sanitizeList(candidate.grapes, 12, 80)
  const foodPairings = sanitizeList(candidate.foodPairings, 8, 120)
  const rawTemp = Number(candidate.servingTempC)
  const servingTempC = Number.isFinite(rawTemp) && rawTemp >= 4 && rawTemp <= 22
    ? Math.round(rawTemp)
    : defaultServingTemp(color, category)
  const rawDecanting = Number(candidate.decantingMinutes)
  const decantingMinutes = Number.isFinite(rawDecanting) && rawDecanting >= 0 && rawDecanting <= 240
    ? Math.round(rawDecanting)
    : defaultDecanting(category)
  const rawAbv = candidate.alcoholByVolume ?? candidate.abv
  const rawAbvNumber = rawAbv == null ? Number.NaN : Number(rawAbv)
  const alcoholByVolume = Number.isFinite(rawAbvNumber) && rawAbvNumber >= 0 && rawAbvNumber <= 30
    ? Math.round(rawAbvNumber * 10) / 10
    : null
  const sommelierNote = sanitizeString(candidate.sommelierNote, 600) || defaultSommelierNote(category, color, vintage)

  return {
    catalog: {
      name,
      winery,
      appellation,
      region,
      country,
      color,
      vintage,
      grapes,
      drinkFromYear: drinkFrom,
      peakStartYear: peakStart,
      peakEndYear: peakEnd,
      drinkUntilYear: drinkUntil,
      servingTempC,
      decantingMinutes,
      foodPairings: foodPairings.length > 0 ? foodPairings : defaultPairings(color, category),
      sommelierNote,
      alcoholByVolume,
    },
    wineType,
    corrections,
  }
}

export type CellarStatusCode = "URGENT" | "APEX" | "READY" | "TOO_YOUNG"

export interface CellarStatusInfo {
  code: CellarStatusCode
  status: CellarStatusCode
  label: string
  description: string
  tone: "danger" | "success" | "warn" | "neutral"
}

export function getCellarStatus(
  catalog: {
    drinkFromYear: number
    peakStartYear?: number | null
    peakEndYear?: number | null
    drinkUntilYear: number
  },
  currentYear: number,
): CellarStatusInfo {
  const from = catalog.drinkFromYear
  const peakStart = catalog.peakStartYear ?? from
  const peakEnd = catalog.peakEndYear ?? catalog.drinkUntilYear
  const until = catalog.drinkUntilYear

  if (currentYear < from) {
    return {
      code: "TOO_YOUNG",
      status: "TOO_YOUNG",
      label: "En garde / Trop jeune",
      description: `À laisser vieillir jusqu’à ${from}.`,
      tone: "neutral",
    }
  }
  if (currentYear >= until) {
    return {
      code: "URGENT",
      status: "URGENT",
      label: "À boire vite",
      description: "La fin de la fenêtre de garde est atteinte ou dépassée.",
      tone: "danger",
    }
  }
  if (currentYear >= peakStart && currentYear <= peakEnd) {
    return {
      code: "APEX",
      status: "APEX",
      label: "À son apogée",
      description: `Période d’apogée ${peakStart}–${peakEnd}.`,
      tone: "success",
    }
  }
  return {
    code: "READY",
    status: "READY",
    label: "Prêt à boire",
    description: `Fenêtre de dégustation ouverte jusqu’à ${until}.`,
    tone: "success",
  }
}

export interface PreparationAdvice {
  cellarExitMinutes: number
  decantingMinutes: number
  totalLeadMinutes: number
  text: string
  shortText: string
}

/**
 * Calcule le temps de sortie de cave avant le service :
 * Math.max(0, (servingTempC - cellarTempC) * 15) minutes.
 */
export function getPreparationAdvice(
  servingTempC: number,
  cellarTempC: number,
  decantingMinutes: number = 0,
): PreparationAdvice {
  const exitValue = (Number(servingTempC) - Number(cellarTempC)) * 15
  const cellarExitMinutes = Number.isFinite(exitValue) ? Math.max(0, Math.round(exitValue)) : 0
  const decanting = Number.isFinite(Number(decantingMinutes)) ? Math.max(0, Math.round(Number(decantingMinutes))) : 0
  const totalLeadMinutes = cellarExitMinutes + decanting
  const exitText = cellarExitMinutes > 0
    ? `Sortir la bouteille de la cave ${formatMinutes(cellarExitMinutes)} avant le service`
    : "Servir directement depuis la cave"
  const decantText = decanting > 0 ? ` · ${formatMinutes(decanting)} de carafe` : ""
  return {
    cellarExitMinutes,
    decantingMinutes: decanting,
    totalLeadMinutes,
    text: `${exitText}${decantText}.`,
    shortText: cellarExitMinutes > 0 ? `${formatMinutes(cellarExitMinutes)} avant le service` : "Prête à servir",
  }
}

export function getCellarExitMinutes(servingTempC: number, cellarTempC: number): number {
  return Math.max(0, Math.round((Number(servingTempC) - Number(cellarTempC)) * 15))
}

function formatMinutes(minutes: number): string {
  if (minutes < 120) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}
