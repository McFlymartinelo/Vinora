import type { openDatabase } from "../db/migrations.js"
import type { DrinkStatus } from "../api/pairing-advisor.js"

type Database = ReturnType<typeof openDatabase>["db"]

/**
 * Fonctions pures de "couches utiles" au-dessus de la cave : jeux, calendrier de
 * garde, bilan de santé et aperçu d'une cave partagée. Aucune écriture, aucun
 * accès réseau : tout est dérivé des données du propriétaire.
 */

export interface QuizQuestion {
  id: string
  kind: "region" | "grape" | "vintage" | "culture"
  prompt: string
  subject: string
  choices: string[]
  answerIndex: number
  explanation: string
  wineId?: number
}

interface QuizSource {
  id: number
  name: string
  region: string | null
  vintageYear: number | null
  grapes: string | null
}

interface StaticQuestion {
  prompt: string
  subject: string
  choices: string[]
  answer: string
  explanation: string
}

const FALLBACK_REGIONS = ["Bourgogne", "Bordeaux", "Rhône", "Loire", "Alsace", "Champagne", "Provence", "Languedoc"]
const FALLBACK_GRAPES = ["Merlot", "Chardonnay", "Syrah", "Sauvignon Blanc", "Grenache", "Pinot Noir", "Riesling", "Cabernet Sauvignon"]

const STATIC_QUESTIONS: StaticQuestion[] = [
  { prompt: "Quel cépage est emblématique des vins rouges de Bourgogne ?", subject: "Culture générale", choices: ["Pinot Noir", "Merlot", "Syrah", "Malbec"], answer: "Pinot Noir", explanation: "Le Pinot Noir est le cépage rouge roi de la Bourgogne." },
  { prompt: "Quel cépage donne les grands blancs de Chablis ?", subject: "Culture générale", choices: ["Sauvignon Blanc", "Chardonnay", "Riesling", "Viognier"], answer: "Chardonnay", explanation: "Chablis est un Chardonnay sur sol calcaire, sans boisé dominant." },
  { prompt: "Dans quelle région française se trouve Châteauneuf-du-Pape ?", subject: "Culture générale", choices: ["Vallée du Rhône", "Bordeaux", "Loire", "Bourgogne"], answer: "Vallée du Rhône", explanation: "Châteauneuf-du-Pape est dans le sud de la Vallée du Rhône." },
  { prompt: "Que désigne le « millésime » d'une bouteille ?", subject: "Culture générale", choices: ["L'année de récolte des raisins", "L'année de mise en bouteille", "Le numéro de lot", "L'année d'achat"], answer: "L'année de récolte des raisins", explanation: "Le millésime est l'année où les raisins ont été récoltés." },
  { prompt: "Quel cépage blanc est emblématique de l'Alsace ?", subject: "Culture générale", choices: ["Riesling", "Sauvignon Blanc", "Chardonnay", "Muscat d'Auvergne"], answer: "Riesling", explanation: "Le Riesling est l'un des grands cépages blancs d'Alsace." },
  { prompt: "Comment appelle-t-on le dépôt naturel d'un vin vieux ?", subject: "Culture générale", choices: ["Un sédiment", "Une lie", "Un bouchon", "Un tanin"], answer: "Un sédiment", explanation: "Avec le temps, des sédiments se forment naturellement en bouteille." },
  { prompt: "Quel cépage est le plus planté en France ?", subject: "Culture générale", choices: ["Merlot", "Cabernet Sauvignon", "Pinot Noir", "Syrah"], answer: "Merlot", explanation: "Le Merlot est le cépage le plus cultivé en France, notamment à Bordeaux." },
  { prompt: "Quel mot décrit une bouteille qui sent le bouchon ?", subject: "Culture générale", choices: ["Bouchonnée", "Oxydée", "Réduite", "Plate"], answer: "Bouchonnée", explanation: "Un défaut de bouchon donne une odeur de moisi et de carton humide." },
]

function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("fr").replace(/[^a-z0-9]+/g, " ").trim()
}

function unique(values: string[]) {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    const key = normalize(value)
    if (!key || seen.has(key)) continue
    seen.add(key)
    result.push(value)
  }
  return result
}

function shuffle<T>(values: T[]): T[] {
  const result = [...values]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1))
    ;[result[index], result[swap]] = [result[swap]!, result[index]!]
  }
  return result
}

function pick(values: string[], count: number, fallback: string[]) {
  const chosen = shuffle(values).slice(0, count)
  if (chosen.length >= count) return chosen.slice(0, count)
  for (const candidate of shuffle(fallback)) {
    if (chosen.length >= count) break
    if (!chosen.some((value) => normalize(value) === normalize(candidate))) chosen.push(candidate)
  }
  return chosen.slice(0, count)
}

function displayName(name: string) {
  return name.replace(/\b(?:18|19|20)\d{2}\b/g, "").replace(/\s{2,}/g, " ").replace(/\s+[-–—]\s*$/, "").trim() || name
}

function makeQuestion(
  id: string,
  kind: QuizQuestion["kind"],
  prompt: string,
  subject: string,
  answer: string,
  distractors: string[],
  explanation: string,
  wineId?: number,
): QuizQuestion {
  const answerKey = normalize(answer)
  const choices = shuffle(unique([answer, ...distractors.filter((value) => normalize(value) !== answerKey)])).slice(0, 4)
  for (const candidate of shuffle([...FALLBACK_REGIONS, ...FALLBACK_GRAPES])) {
    if (choices.length >= 4) break
    if (choices.some((choice) => normalize(choice) === normalize(candidate))) continue
    choices.push(candidate)
  }
  if (!choices.some((choice) => normalize(choice) === answerKey)) choices[0] = answer
  const answerIndex = choices.findIndex((choice) => normalize(choice) === normalize(answer))
  const question: QuizQuestion = { id, kind, prompt, subject, choices, answerIndex: Math.max(0, answerIndex), explanation }
  if (wineId != null) question.wineId = wineId
  return question
}

export function buildQuiz(db: Database, userId: number, limit = 10): QuizQuestion[] {
  const rows = db.all(
    `SELECT w.id, w.name, w.region, w.vintage_year AS vintageYear,
            (SELECT group_concat(g.grape_name, ', ') FROM wine_grapes g
             WHERE g.wine_id = w.id AND g.user_id = w.user_id) AS grapes
     FROM wines w WHERE w.user_id = ? AND w.archived_at IS NULL
     ORDER BY w.updated_at DESC LIMIT 200`,
    [userId],
  ) as QuizSource[]

  const regions = unique(rows.map((row) => row.region).filter((value): value is string => Boolean(value)))
  const grapes = unique(rows.flatMap((row) => splitGrapes(row.grapes)))
  const vintages = unique(rows.map((row) => row.vintageYear).filter((value): value is number => value != null).map(String))

  const questions: QuizQuestion[] = []
  rows.forEach((row, index) => {
    const subject = displayName(row.name)
    if (row.region && regions.length > 1) {
      questions.push(makeQuestion(
        `region-${row.id}`, "region", `D’où vient « ${subject} » ?`, subject, row.region,
        pick(regions.filter((value) => normalize(value) !== normalize(row.region!)), 3, FALLBACK_REGIONS),
        row.region.includes("Loire") ? "Un vignoble de la Loire, réputé pour ses blancs et ses rouges légers." : `« ${subject} » est originaire de ${row.region}.`,
        row.id,
      ))
    }
    const rowGrapes = splitGrapes(row.grapes)
    if (rowGrapes.length > 0 && grapes.length > 1) {
      questions.push(makeQuestion(
        `grape-${row.id}`, "grape", `Quel cépage compose « ${subject} » ?`, subject, rowGrapes[0]!,
        pick(grapes.filter((value) => normalize(value) !== normalize(rowGrapes[0]!)), 3, FALLBACK_GRAPES),
        rowGrapes.length > 1 ? `Ce vin assemble plusieurs cépages, dont ${rowGrapes[0]}.` : `Le cépage principal de « ${subject} » est ${rowGrapes[0]}.`,
        row.id,
      ))
    }
    if (row.vintageYear != null && !row.name.includes(String(row.vintageYear)) && vintages.length > 1) {
      const answer = String(row.vintageYear)
      const neighbours = [row.vintageYear - 1, row.vintageYear + 1, row.vintageYear - 2, row.vintageYear + 2, row.vintageYear + 3].map(String)
      questions.push(makeQuestion(
        `vintage-${row.id}`, "vintage", `Quel est le millésime de « ${subject} » ?`, subject, answer,
        pick([...vintages.filter((value) => value !== answer), ...neighbours.filter((value) => value !== answer)], 3, ["2016", "2018", "2020"]),
        `Le raisin de « ${subject} » a été récolté en ${answer}.`,
        row.id,
      ))
    }
  })

  const shuffled = shuffle(questions).slice(0, Math.max(1, Math.min(limit, 12)))
  for (const item of shuffle(STATIC_QUESTIONS)) {
    if (shuffled.length >= Math.min(limit, 6)) break
    const answerIndex = item.choices.indexOf(item.answer)
    shuffled.push({
      id: `culture-${normalize(item.prompt).slice(0, 24)}`,
      kind: "culture",
      prompt: item.prompt,
      subject: item.subject,
      choices: item.choices,
      answerIndex: Math.max(0, answerIndex),
      explanation: item.explanation,
    })
  }
  return shuffle(shuffled)
}

function splitGrapes(value: string | null) {
  if (!value) return []
  return unique(value.split(/[,;]/).map((part) => part.trim()).filter(Boolean))
}

// ---------------------------------------------------------------------------
// Bingo des cépages
// ---------------------------------------------------------------------------

const BINGO_GRAPES = [
  { id: "cabernet-sauvignon", label: "Cabernet Sauvignon", family: "rouge" },
  { id: "merlot", label: "Merlot", family: "rouge" },
  { id: "pinot-noir", label: "Pinot Noir", family: "rouge" },
  { id: "syrah", label: "Syrah", family: "rouge" },
  { id: "grenache", label: "Grenache", family: "rouge" },
  { id: "malbec", label: "Malbec", family: "rouge" },
  { id: "cabernet-franc", label: "Cabernet Franc", family: "rouge" },
  { id: "sangiovese", label: "Sangiovese", family: "rouge" },
  { id: "tempranillo", label: "Tempranillo", family: "rouge" },
  { id: "chardonnay", label: "Chardonnay", family: "blanc" },
  { id: "sauvignon-blanc", label: "Sauvignon Blanc", family: "blanc" },
  { id: "riesling", label: "Riesling", family: "blanc" },
  { id: "chenin-blanc", label: "Chenin Blanc", family: "blanc" },
  { id: "viognier", label: "Viognier", family: "blanc" },
  { id: "gewurztraminer", label: "Gewurztraminer", family: "blanc" },
  { id: "muscat", label: "Muscat", family: "blanc" },
] as const

export interface BingoCell {
  id: string
  label: string
  family: string
  done: boolean
  wineId?: number
  wineName?: string
  tastedAt?: string
}

export function buildBingo(db: Database, userId: number): { cells: BingoCell[]; completedCount: number; total: number } {
  const rows = db.all(
    `SELECT g.grape_name AS grape, w.id AS wineId, w.name AS wineName, MAX(t.tasted_at) AS tastedAt
     FROM tastings t
     JOIN wines w ON w.id = t.wine_id AND w.user_id = t.user_id
     JOIN wine_grapes g ON g.wine_id = w.id AND g.user_id = w.user_id
     WHERE t.user_id = ?
     GROUP BY g.grape_name, w.id, w.name`,
    [userId],
  ) as Array<{ grape: string; wineId: number; wineName: string; tastedAt: string }>

  const byGrape = new Map<string, { wineId: number; wineName: string; tastedAt: string }>()
  for (const row of rows) {
    const key = normalize(row.grape)
    const existing = byGrape.get(key)
    if (!existing || String(existing.tastedAt) < String(row.tastedAt)) {
      byGrape.set(key, { wineId: Number(row.wineId), wineName: String(row.wineName), tastedAt: String(row.tastedAt) })
    }
  }

  const cells: BingoCell[] = BINGO_GRAPES.map((grape) => {
    const match = byGrape.get(normalize(grape.label))
    const cell: BingoCell = { id: grape.id, label: grape.label, family: grape.family, done: Boolean(match) }
    if (match) {
      cell.wineId = match.wineId
      cell.wineName = match.wineName
      cell.tastedAt = match.tastedAt
    }
    return cell
  })
  return { cells, completedCount: cells.filter((cell) => cell.done).length, total: cells.length }
}

// ---------------------------------------------------------------------------
// Calendrier de garde
// ---------------------------------------------------------------------------

export interface CalendarEvent {
  wineId: number
  name: string
  vintageYear: number | null
  color: string
  quantity: number
  kind: "opening" | "peak" | "last_call" | "closing"
  label: string
}

export interface CalendarYear {
  year: number
  current: boolean
  events: CalendarEvent[]
}

export function buildCalendar(
  db: Database,
  userId: number,
  currentYear: number,
  warningYears: number,
): { currentYear: number; warningYears: number; years: CalendarYear[] } {
  const rows = db.all(
    `SELECT w.id, w.name, w.color, w.vintage_year AS vintageYear,
            w.drink_from_year AS drinkFromYear, w.drink_to_year AS drinkToYear,
            COALESCE(w.peak_start_year, wc.peak_start_year) AS peakStartYear,
            COALESCE((SELECT sum(sp.quantity_on_hand) FROM stock_positions sp
                      WHERE sp.wine_id = w.id AND sp.user_id = w.user_id), 0) AS quantity
     FROM wines w LEFT JOIN wine_catalog wc ON wc.id = w.catalog_id
     WHERE w.user_id = ? AND w.archived_at IS NULL`,
    [userId],
  ) as Array<Record<string, unknown>>

  const buckets = new Map<number, CalendarEvent[]>()
  const add = (yearValue: number, event: CalendarEvent) => {
    const list = buckets.get(yearValue) ?? []
    list.push(event)
    buckets.set(yearValue, list)
  }

  const kindOrder: CalendarEvent["kind"][] = ["closing", "last_call", "opening", "peak"]
  for (const row of rows) {
    const from = Number(row.drinkFromYear)
    const to = Number(row.drinkToYear)
    const wineId = Number(row.id)
    const name = String(row.name)
    const base = {
      wineId,
      name,
      vintageYear: row.vintageYear == null ? null : Number(row.vintageYear),
      color: String(row.color),
      quantity: Number(row.quantity),
    }
    if (Number.isFinite(from)) add(from, { ...base, kind: "opening", label: "La fenêtre de garde s’ouvre" })
    const peak = row.peakStartYear == null ? null : Number(row.peakStartYear)
    if (peak != null && peak > from && peak <= to) add(peak, { ...base, kind: "peak", label: "Pleine maturité" })
    const lastCall = Math.max(from, to - warningYears)
    if (lastCall > from && lastCall < to) add(lastCall, { ...base, kind: "last_call", label: "À boire bientôt" })
    if (Number.isFinite(to)) add(to, { ...base, kind: "closing", label: "Fin de la fenêtre de garde" })
  }

  const years: CalendarYear[] = []
  for (let yearValue = currentYear - 1; yearValue <= currentYear + 6; yearValue += 1) {
    const events = (buckets.get(yearValue) ?? []).sort((first, second) =>
      kindOrder.indexOf(first.kind) - kindOrder.indexOf(second.kind) || first.name.localeCompare(second.name, "fr"))
    years.push({ year: yearValue, current: yearValue === currentYear, events })
  }
  return { currentYear, warningYears, years }
}

// ---------------------------------------------------------------------------
// Bilan de santé de la cave
// ---------------------------------------------------------------------------

export interface HealthDimension {
  key: string
  label: string
  score: number
  value: string
  target: string
  advice: string
}

export interface CellarHealth {
  score: number
  grade: string
  summary: string
  bottlesCount: number
  referencesCount: number
  dimensions: HealthDimension[]
}

function boundedScore(value: number, target: number) {
  return Math.max(0, Math.min(100, Math.round((value / Math.max(1, target)) * 100)))
}

export function buildHealth(
  db: Database,
  userId: number,
  currentYear: number,
): CellarHealth {
  const rows = db.all(
    `SELECT w.id, w.name, w.color, w.wine_type AS wineType, w.region, w.appellation, w.vintage_year AS vintageYear,
            w.drink_from_year AS drinkFromYear, w.drink_to_year AS drinkToYear,
            COALESCE((SELECT sum(sp.quantity_on_hand) FROM stock_positions sp
                      WHERE sp.wine_id = w.id AND sp.user_id = w.user_id), 0) AS quantity,
            (SELECT group_concat(g.grape_name, ', ') FROM wine_grapes g
             WHERE g.wine_id = w.id AND g.user_id = w.user_id) AS grapes
     FROM wines w WHERE w.user_id = ? AND w.archived_at IS NULL`,
    [userId],
  ) as Array<Record<string, unknown>>

  const available = rows.filter((row) => Number(row.quantity) > 0)
  const bottlesCount = available.reduce((total, row) => total + Number(row.quantity), 0)
  const regions = unique(available.map((row) => String(row.region || row.appellation || ""))).filter(Boolean)
  const grapes = unique(available.flatMap((row) => splitGrapes(row.grapes == null ? null : String(row.grapes))))
  const vintages = unique(available.map((row) => row.vintageYear == null ? "" : String(row.vintageYear))).filter(Boolean)
  const families = new Set(available.map((row) => {
    const type = String(row.wineType)
    return type === "sparkling" || type === "champagne" ? "bulles" : String(row.color)
  }))
  const readyBottles = available.filter((row) => {
    const from = Number(row.drinkFromYear)
    const to = Number(row.drinkToYear)
    return currentYear >= from && currentYear < to
  }).reduce((total, row) => total + Number(row.quantity), 0)
  const readyRatio = bottlesCount > 0 ? readyBottles / bottlesCount : 0
  let maturityScore = 0
  if (bottlesCount > 0) {
    maturityScore = readyRatio < 0.25
      ? (readyRatio / 0.25) * 100
      : readyRatio > 0.7
        ? Math.max(25, 100 - ((readyRatio - 0.7) / 0.3) * 100)
        : 100
  }

  const dimensions: HealthDimension[] = [
    {
      key: "regions", label: "Voyage géographique", score: boundedScore(regions.length, 6),
      value: `${regions.length} ${regions.length === 1 ? "région" : "régions"}`, target: "6 régions",
      advice: "Ajoute des bouteilles d’autres appellations pour varier les plaisirs.",
    },
    {
      key: "grapes", label: "Diversité des cépages", score: boundedScore(grapes.length, 8),
      value: `${grapes.length} cépages`, target: "8 cépages",
      advice: "Un cépage différent par achat élargit ta palette de dégustation.",
    },
    {
      key: "families", label: "Équilibre des couleurs", score: boundedScore(families.size, 4),
      value: `${families.size} familles`, target: "4 familles",
      advice: "Rouges, blancs, rosés et bulles : une cave équilibrée en a un peu de tout.",
    },
    {
      key: "maturity", label: "Prêt à boire", score: Math.round(maturityScore),
      value: `${Math.round(readyRatio * 100)} % du stock`, target: "25 à 70 %",
      advice: "Garde une part de bouteilles à maturité sans tout boire trop vite.",
    },
    {
      key: "vintages", label: "Étagère de millésimes", score: boundedScore(vintages.length, 6),
      value: `${vintages.length} millésimes`, target: "6 millésimes",
      advice: "Comparer plusieurs millésimes d’un même domaine est une excellente école.",
    },
    {
      key: "depth", label: "Profondeur de la cave", score: boundedScore(bottlesCount, 24),
      value: `${bottlesCount} ${bottlesCount === 1 ? "bouteille" : "bouteilles"}`, target: "24 bouteilles",
      advice: "Quelques bouteilles de plus par référence permettent de suivre leur évolution.",
    },
  ]
  const weights: Record<string, number> = { regions: 0.18, grapes: 0.18, families: 0.14, maturity: 0.2, vintages: 0.12, depth: 0.18 }
  const score = bottlesCount === 0 ? 0 : Math.round(dimensions.reduce((total, item) => total + item.score * (weights[item.key] ?? 0), 0))
  const grade = score < 35 ? "À cultiver" : score < 55 ? "En construction" : score < 75 ? "Bien équilibrée" : score < 90 ? "Très garnie" : "Exceptionnelle"
  const summary = bottlesCount === 0
    ? "Ajoute tes premières bouteilles pour voir ton bilan se dessiner."
    : score >= 75
      ? "Ta cave est diversifiée et dispose de belles bouteilles à boire maintenant."
      : score >= 45
        ? "Ta cave prend forme : quelques axes ci-dessous la rendront encore plus agréable."
        : "Quelques repères simples suffisent pour donner plus de relief à ta cave."

  return { score, grade, summary, bottlesCount, referencesCount: available.length, dimensions }
}

// ---------------------------------------------------------------------------
// Aperçu d'une cave partagée
// ---------------------------------------------------------------------------

export interface FriendSummary {
  displayName: string
  bottlesCount: number
  referencesCount: number
  readyCount: number
  regions: Array<{ name: string; count: number }>
  colors: Array<{ color: string; bottles: number }>
  topWines: Array<{ id: number; name: string; vintageYear: number | null; color: string; drinkStatus: DrinkStatus; quantity: number }>
  sharedSince: string
}

export function buildFriendSummary(
  db: Database,
  ownerId: number,
  displayName: string,
  sharedSince: string,
  currentYear: number,
  warningYears: number,
): FriendSummary {
  const rows = db.all(
    `SELECT w.id, w.name, w.color, w.region, w.appellation, w.vintage_year AS vintageYear,
            w.drink_from_year AS drinkFromYear, w.drink_to_year AS drinkToYear,
            COALESCE((SELECT sum(sp.quantity_on_hand) FROM stock_positions sp
                      WHERE sp.wine_id = w.id AND sp.user_id = w.user_id), 0) AS quantity
     FROM wines w WHERE w.user_id = ? AND w.archived_at IS NULL`,
    [ownerId],
  ) as Array<Record<string, unknown>>
  const available = rows.filter((row) => Number(row.quantity) > 0)
  const regionsCount = new Map<string, number>()
  const colorsCount = new Map<string, number>()
  for (const row of available) {
    const region = String(row.region || row.appellation || "Autre")
    regionsCount.set(region, (regionsCount.get(region) ?? 0) + Number(row.quantity))
    const color = String(row.color)
    colorsCount.set(color, (colorsCount.get(color) ?? 0) + Number(row.quantity))
  }
  const status = (row: Record<string, unknown>): DrinkStatus => {
    const from = Number(row.drinkFromYear)
    const to = Number(row.drinkToYear)
    if (currentYear < from) return "too_young"
    if (currentYear >= to) return "overdue"
    if (currentYear >= to - warningYears) return "soon"
    return "mature"
  }
  const topWines = available
    .sort((first, second) => {
      const rank: Record<DrinkStatus, number> = { overdue: 0, soon: 1, mature: 2, too_young: 3 }
      return rank[status(first)] - rank[status(second)] || Number(second.quantity) - Number(first.quantity)
    })
    .slice(0, 8)
    .map((row) => ({
      id: Number(row.id),
      name: String(row.name),
      vintageYear: row.vintageYear == null ? null : Number(row.vintageYear),
      color: String(row.color),
      drinkStatus: status(row),
      quantity: Number(row.quantity),
    }))

  return {
    displayName,
    bottlesCount: available.reduce((total, row) => total + Number(row.quantity), 0),
    referencesCount: available.length,
    readyCount: available.filter((row) => {
      const value = status(row)
      return value === "mature" || value === "soon"
    }).reduce((total, row) => total + Number(row.quantity), 0),
    regions: [...regionsCount].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 5),
    colors: [...colorsCount].map(([color, bottles]) => ({ color, bottles })).sort((a, b) => b.bottles - a.bottles),
    topWines,
    sharedSince,
  }
}
