export const CELLAR_TYPES = ["service", "vieillissement", "classique"] as const
export type CellarType = (typeof CELLAR_TYPES)[number]

export const ASSIGNMENTS = [
  "Rouge",
  "Blanc",
  "Rosé",
  "Bulles",
  "Service",
  "Vieillissement",
  "À boire",
  "Mixte",
] as const
export type Assignment = (typeof ASSIGNMENTS)[number]

export interface CellarConfig {
  type: CellarType
  capacity: number
  shelves: number
  temperature: number
  assignments: Assignment[]
}

export const ASSIGNMENT_COLORS: Record<Assignment, string> = {
  Rouge: "#6E2337",
  Blanc: "#D8C48C",
  Rosé: "#D98A86",
  Bulles: "#E4C36A",
  Service: "#7D8C63",
  Vieillissement: "#5A3A46",
  "À boire": "#B07A3C",
  Mixte: "#9A8574",
}

export const TYPE_PRESETS: Record<CellarType, {
  label: string
  description: string
  note: string
  temperature: number
  capacity: number
  ambient: boolean
}> = {
  service: {
    label: "De service",
    description: "Accès quotidien, bouteilles prêtes à boire.",
    note: "Zone fraîche, ouverture fréquente.",
    temperature: 10,
    capacity: 50,
    ambient: false,
  },
  vieillissement: {
    label: "De vieillissement",
    description: "Garde longue, température et lumière stables.",
    note: "Obscurité et stabilité avant tout.",
    temperature: 13,
    capacity: 60,
    ambient: false,
  },
  classique: {
    label: "Classique",
    description: "Étagères murales, sans meuble ni régulation de température.",
    note: "Privilégiez un mur frais et à l'abri de la lumière.",
    temperature: 18,
    capacity: 50,
    ambient: true,
  },
}

const DEFAULT_ASSIGNMENTS: Assignment[] = [
  "Rouge", "Rouge", "Blanc", "Rosé", "Bulles", "Mixte", "Service", "Vieillissement", "À boire",
]

export function defaultAssignments(shelves: number): Assignment[] {
  return Array.from({ length: shelves }, (_, index) => DEFAULT_ASSIGNMENTS[index % DEFAULT_ASSIGNMENTS.length])
}

export function perLevel(config: CellarConfig): number {
  return Math.max(1, Math.ceil(config.capacity / (config.shelves * 2)))
}

export function perShelf(config: CellarConfig): number {
  return perLevel(config) * 2
}

export interface CellarDimensions {
  width: number
  height: number
  depth: number
  columns: number
}

export function dimensions(config: CellarConfig): CellarDimensions {
  const columns = Math.min(14, perLevel(config))
  return {
    width: Math.max(260, Math.min(760, columns * 36 + 48)),
    height: Math.max(220, Math.min(820, config.shelves * 104 + 60)),
    depth: 240,
    columns,
  }
}

export function isAssignment(value: unknown): value is Assignment {
  return typeof value === "string" && (ASSIGNMENTS as readonly string[]).includes(value)
}

export async function loadCellarConfig(signal?: AbortSignal): Promise<CellarConfig> {
  const response = await fetch("/api/cellar-config", {
    credentials: "same-origin",
    signal,
    headers: { Accept: "application/json" },
  })
  const payload = await response.json().catch(() => ({})) as { error?: string; data?: Partial<CellarConfig> } & Partial<CellarConfig>
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : "Impossible de charger la configuration de la cave.")
  }
  const value = payload.data ?? payload
  const type = CELLAR_TYPES.includes(value.type as CellarType) ? value.type as CellarType : "classique"
  const shelves = typeof value.shelves === "number" ? Math.max(2, Math.min(8, value.shelves)) : 5
  const assignments = Array.isArray(value.assignments) ? value.assignments.filter(isAssignment) : []
  return {
    type,
    capacity: typeof value.capacity === "number" ? value.capacity : TYPE_PRESETS[type].capacity,
    shelves,
    temperature: typeof value.temperature === "number" ? value.temperature : TYPE_PRESETS[type].temperature,
    assignments: assignments.length === shelves ? assignments : defaultAssignments(shelves),
  }
}

export interface CellarStock {
  buckets: { rouge: number; blanc: number; rose: number; bulles: number; autre: number }
  total: number
}

export const EMPTY_STOCK: CellarStock = {
  buckets: { rouge: 0, blanc: 0, rose: 0, bulles: 0, autre: 0 },
  total: 0,
}

export const ASSIGNMENT_BUCKETS: Record<Assignment, keyof CellarStock["buckets"] | "any"> = {
  Rouge: "rouge",
  Blanc: "blanc",
  Rosé: "rose",
  Bulles: "bulles",
  Service: "any",
  Vieillissement: "any",
  "À boire": "any",
  Mixte: "any",
}

export async function loadCellarStock(signal?: AbortSignal): Promise<CellarStock> {
  const response = await fetch("/api/cellar-stock", {
    credentials: "same-origin",
    signal,
    headers: { Accept: "application/json" },
  })
  if (!response.ok) throw new Error("Impossible de charger le stock de la cave.")
  const payload = await response.json() as { buckets?: Partial<CellarStock["buckets"]>; total?: number }
  const buckets = {
    rouge: Number(payload.buckets?.rouge ?? 0),
    blanc: Number(payload.buckets?.blanc ?? 0),
    rose: Number(payload.buckets?.rose ?? 0),
    bulles: Number(payload.buckets?.bulles ?? 0),
    autre: Number(payload.buckets?.autre ?? 0),
  }
  return { buckets, total: Object.values(buckets).reduce((sum, value) => sum + value, 0) }
}

export async function saveCellarConfig(config: CellarConfig): Promise<CellarConfig> {
  const response = await fetch("/api/cellar-config", {
    method: "PUT",
    credentials: "same-origin",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(config),
  })
  const payload = await response.json().catch(() => ({})) as { error?: string } & Partial<CellarConfig>
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : "Impossible d'enregistrer la configuration de la cave.")
  }
  return loadCellarConfig()
}
