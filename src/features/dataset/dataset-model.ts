/**
 * Modèle local du mode « collecte dataset ». Les échantillons sont d'abord
 * conservés dans une file IndexedDB (photo incluse), puis envoyés à l'API avec
 * une clé d'idempotence stable. Rien ici n'écrit dans la cave de l'utilisateur.
 */

export const DATASET_KINDS = [
  { value: "label", label: "Face (étiquette)", hint: "Étiquette principale bien lisible, sans reflet." },
  { value: "back_label", label: "Contre-étiquette", hint: "Mentions légales, cépages, producteur." },
  { value: "neck", label: "Goulot", hint: "Pastille, capsule ou millésime sur le col." },
  { value: "full_bottle", label: "Bouteille entière", hint: "La bouteille complète dans son environnement." },
  { value: "shelf", label: "Photo de rayon", hint: "Plusieurs bouteilles : annote les boîtes après la prise." },
] as const

export type DatasetKind = (typeof DATASET_KINDS)[number]["value"]
export type DatasetColor = "RED" | "WHITE" | "ROSE" | "SPARKLING" | "SWEET"
export type DatasetLabelStatus = "unlabeled" | "auto" | "confirmed"

export const DATASET_COLORS: Array<{ value: DatasetColor; label: string }> = [
  { value: "RED", label: "Rouge" },
  { value: "WHITE", label: "Blanc" },
  { value: "ROSE", label: "Rosé" },
  { value: "SPARKLING", label: "Effervescent" },
  { value: "SWEET", label: "Doux" },
]

export interface DatasetBox {
  x: number
  y: number
  width: number
  height: number
  label?: string
  score?: number
}

export interface DatasetQuality {
  [key: string]: number | string | boolean | string[] | null
}

export type DatasetSampleStatus = "pending" | "syncing" | "done" | "error"

export interface DatasetSessionRecord {
  localId: string
  serverId: number | null
  storeLabel: string | null
  notes: string | null
  startedAt: string
  endedAt: string | null
  status: "pending" | "synced" | "error"
  error: string | null
}

export interface DatasetSampleRecord {
  id: string
  sessionLocalId: string
  serverId: number | null
  mediaAssetId: number | null
  kind: DatasetKind
  ean: string | null
  winery: string | null
  name: string | null
  appellation: string | null
  vintage: number | null
  color: DatasetColor | null
  boxes: DatasetBox[]
  quality: DatasetQuality | null
  labelStatus: DatasetLabelStatus
  photo: Blob | null
  createdAt: string
  status: DatasetSampleStatus
  error: string | null
  needsSync: boolean
  deleted: boolean
}

export interface ServerDatasetSample {
  id: number
  sessionId: number
  mediaAssetId: number
  kind: DatasetKind
  ean: string | null
  winery: string | null
  name: string | null
  appellation: string | null
  vintage: number | null
  color: DatasetColor | null
  boxes: DatasetBox[]
  labelStatus: DatasetLabelStatus
  quality: DatasetQuality | null
  createdAt: string
}

export interface UnifiedDatasetSample {
  key: string
  localId: string | null
  serverId: number | null
  mediaAssetId: number | null
  kind: DatasetKind
  ean: string | null
  winery: string | null
  name: string | null
  appellation: string | null
  vintage: number | null
  color: DatasetColor | null
  boxes: DatasetBox[]
  quality: DatasetQuality | null
  labelStatus: DatasetLabelStatus
  createdAt: string
  status: DatasetSampleStatus | "remote"
  error: string | null
  photo: Blob | null
  needsSync: boolean
}

export interface DatasetLabelFields {
  ean: string | null
  winery: string | null
  name: string | null
  appellation: string | null
  vintage: number | null
  color: DatasetColor | null
  boxes?: DatasetBox[]
  quality?: DatasetQuality | null
  kind?: DatasetKind
  labelStatus?: DatasetLabelStatus
}

function newLocalId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID()
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
  return clean || null
}

function cleanVintage(value: unknown): number | null {
  if (value == null || value === "") return null
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isInteger(parsed) && parsed >= 1800 && parsed <= 2200 ? parsed : null
}

const COLORS: readonly DatasetColor[] = ["RED", "WHITE", "ROSE", "SPARKLING", "SWEET"]

function cleanColor(value: unknown): DatasetColor | null {
  if (typeof value !== "string") return null
  const upper = value.trim().toUpperCase()
  return (COLORS as readonly string[]).includes(upper) ? upper as DatasetColor : null
}

function digitsOfEan(value: string): string {
  const digits = value.replace(/\D/g, "")
  if (digits.length === 12) return `0${digits}`
  if (digits.length === 14 && digits.startsWith("0")) return digits.slice(1)
  return digits
}

/** Vérifie la clé de contrôle GS1 (EAN-8, EAN-13 ou GTIN-14). */
export function isValidDatasetEan(value: string): boolean {
  if (!/^(?:\d{8}|\d{13,14})$/.test(value)) return false
  const digits = [...value].map(Number)
  const check = digits.pop()!
  let sum = 0
  const reversed = digits.reverse()
  for (let index = 0; index < reversed.length; index += 1) {
    sum += reversed[index]! * (index % 2 === 0 ? 3 : 1)
  }
  return (10 - (sum % 10)) % 10 === check
}

export function normalizeDatasetEan(raw: string | null | undefined): string | null {
  if (!raw) return null
  const digits = digitsOfEan(raw)
  return isValidDatasetEan(digits) ? digits : null
}

export function hasDatasetLabel(fields: Pick<DatasetLabelFields, "ean" | "winery" | "name" | "appellation" | "vintage" | "color">): boolean {
  return Boolean(fields.ean || fields.winery || fields.name || fields.appellation || fields.vintage != null || fields.color)
}

export function labelStatusForFields(fields: Pick<DatasetLabelFields, "ean" | "winery" | "name" | "appellation" | "vintage" | "color">): DatasetLabelStatus {
  return hasDatasetLabel(fields) ? "auto" : "unlabeled"
}

export function createDatasetSession(input: {
  storeLabel?: string | null
  notes?: string | null
  localId?: string
  now?: string
} = {}): DatasetSessionRecord {
  return {
    localId: input.localId ?? newLocalId(),
    serverId: null,
    storeLabel: cleanText(input.storeLabel, 180),
    notes: cleanText(input.notes, 2000),
    startedAt: input.now ?? new Date().toISOString(),
    endedAt: null,
    status: "pending",
    error: null,
  }
}

export function datasetSessionIdempotencyKey(session: DatasetSessionRecord): string {
  return `dataset-session-${session.localId}`
}

export function createDatasetSample(input: {
  sessionLocalId: string
  kind: DatasetKind
  photo?: Blob | null
  ean?: string | null
  winery?: string | null
  name?: string | null
  appellation?: string | null
  vintage?: number | null
  color?: DatasetColor | null
  boxes?: DatasetBox[]
  quality?: DatasetQuality | null
  labelStatus?: DatasetLabelStatus
  id?: string
  now?: string
}): DatasetSampleRecord {
  const fields = {
    ean: normalizeDatasetEan(input.ean),
    winery: cleanText(input.winery, 180),
    name: cleanText(input.name, 180),
    appellation: cleanText(input.appellation, 180),
    vintage: cleanVintage(input.vintage),
    color: cleanColor(input.color),
  }
  return {
    id: input.id ?? newLocalId(),
    sessionLocalId: input.sessionLocalId,
    serverId: null,
    mediaAssetId: null,
    kind: input.kind,
    ...fields,
    boxes: clampBoxes(input.boxes ?? []),
    quality: input.quality ?? null,
    labelStatus: input.labelStatus ?? labelStatusForFields(fields),
    photo: input.photo ?? null,
    createdAt: input.now ?? new Date().toISOString(),
    status: "pending",
    error: null,
    needsSync: false,
    deleted: false,
  }
}

export function datasetSampleIdempotencyKey(sample: Pick<DatasetSampleRecord, "id">): string {
  return `dataset-sample-${sample.id}`
}

export function updateDatasetSampleFields(
  sample: DatasetSampleRecord,
  patch: Partial<DatasetLabelFields>,
  options: { confirm?: boolean } = {},
): DatasetSampleRecord {
  const next: DatasetSampleRecord = {
    ...sample,
    ean: patch.ean !== undefined ? normalizeDatasetEan(patch.ean) : sample.ean,
    winery: patch.winery !== undefined ? cleanText(patch.winery, 180) : sample.winery,
    name: patch.name !== undefined ? cleanText(patch.name, 180) : sample.name,
    appellation: patch.appellation !== undefined ? cleanText(patch.appellation, 180) : sample.appellation,
    vintage: patch.vintage !== undefined ? cleanVintage(patch.vintage) : sample.vintage,
    color: patch.color !== undefined ? cleanColor(patch.color) : sample.color,
    boxes: patch.boxes !== undefined ? clampBoxes(patch.boxes) : sample.boxes,
    quality: patch.quality !== undefined ? patch.quality : sample.quality,
    kind: patch.kind ?? sample.kind,
  }
  if (patch.labelStatus !== undefined) next.labelStatus = patch.labelStatus
  else if (options.confirm) next.labelStatus = "confirmed"
  else if (sample.labelStatus === "unlabeled" && hasDatasetLabel(next)) next.labelStatus = "auto"
  next.needsSync = Boolean(next.serverId)
  next.error = null
  if (next.serverId != null && next.status === "error") next.status = "pending"
  return next
}

export function confirmDatasetSample(sample: DatasetSampleRecord): DatasetSampleRecord {
  return updateDatasetSampleFields(sample, {}, { confirm: true })
}

export function markDatasetSampleDeleted(sample: DatasetSampleRecord): DatasetSampleRecord {
  return { ...sample, deleted: true, needsSync: true }
}

export function datasetSampleFields(sample: Pick<
  DatasetSampleRecord,
  "kind" | "ean" | "winery" | "name" | "appellation" | "vintage" | "color" | "boxes" | "quality" | "labelStatus"
>, options: { autoLabel?: boolean } = {}): Record<string, string> {
  const fields: Record<string, string> = { kind: sample.kind }
  if (sample.ean) fields.ean = sample.ean
  if (sample.winery) fields.winery = sample.winery
  if (sample.name) fields.name = sample.name
  if (sample.appellation) fields.appellation = sample.appellation
  if (sample.vintage != null) fields.vintage = String(sample.vintage)
  if (sample.color) fields.color = sample.color
  if (sample.boxes.length > 0) fields.boxes = JSON.stringify(sample.boxes)
  if (sample.quality) fields.quality = JSON.stringify(sample.quality)
  if (options.autoLabel) fields.autoLabel = "true"
  return fields
}

export function datasetPatchPayload(sample: Pick<
  DatasetSampleRecord,
  "kind" | "ean" | "winery" | "name" | "appellation" | "vintage" | "color" | "boxes" | "quality" | "labelStatus"
>): Record<string, unknown> {
  return {
    kind: sample.kind,
    ean: sample.ean,
    winery: sample.winery,
    name: sample.name,
    appellation: sample.appellation,
    vintage: sample.vintage,
    color: sample.color,
    boxes: sample.boxes,
    quality: sample.quality,
    labelStatus: sample.labelStatus,
  }
}

export function datasetCounts(samples: DatasetSampleRecord[], remote: ServerDatasetSample[] = []): {
  total: number
  local: number
  pending: number
  confirmed: number
  auto: number
  unlabeled: number
  shelf: number
} {
  const unified = mergeDatasetSamples(samples, remote)
  return {
    total: unified.length,
    local: samples.filter((sample) => !sample.deleted).length,
    pending: samples.filter((sample) => !sample.deleted && (sample.status === "pending" || sample.status === "syncing" || sample.status === "error" || sample.needsSync)).length,
    confirmed: unified.filter((sample) => sample.labelStatus === "confirmed").length,
    auto: unified.filter((sample) => sample.labelStatus === "auto").length,
    unlabeled: unified.filter((sample) => sample.labelStatus === "unlabeled").length,
    shelf: unified.filter((sample) => sample.kind === "shelf").length,
  }
}

export function mergeDatasetSamples(
  local: DatasetSampleRecord[],
  remote: ServerDatasetSample[],
): UnifiedDatasetSample[] {
  const remoteById = new Map(remote.map((sample) => [sample.id, sample]))
  const seen = new Set<number>()
  const unified: UnifiedDatasetSample[] = []
  for (const entry of local) {
    if (entry.serverId != null) seen.add(entry.serverId)
    if (entry.deleted) continue
    const server = entry.serverId != null ? remoteById.get(entry.serverId) : undefined
    const preferLocal = !server || entry.needsSync || entry.status !== "done"
    const source = preferLocal ? entry : server
    unified.push({
      key: entry.id,
      localId: entry.id,
      serverId: entry.serverId,
      mediaAssetId: entry.mediaAssetId ?? server?.mediaAssetId ?? null,
      kind: source.kind,
      ean: source.ean,
      winery: source.winery,
      name: source.name,
      appellation: source.appellation,
      vintage: source.vintage,
      color: source.color,
      boxes: source.boxes,
      quality: source.quality,
      labelStatus: source.labelStatus,
      createdAt: source.createdAt,
      status: entry.status,
      error: entry.error,
      photo: entry.photo,
      needsSync: entry.needsSync,
    })
  }
  for (const entry of remote) {
    if (seen.has(entry.id)) continue
    unified.push({
      key: `remote-${entry.id}`,
      localId: null,
      serverId: entry.id,
      mediaAssetId: entry.mediaAssetId,
      kind: entry.kind,
      ean: entry.ean,
      winery: entry.winery,
      name: entry.name,
      appellation: entry.appellation,
      vintage: entry.vintage,
      color: entry.color,
      boxes: entry.boxes,
      quality: entry.quality,
      labelStatus: entry.labelStatus,
      createdAt: entry.createdAt,
      status: "remote",
      error: null,
      photo: null,
      needsSync: false,
    })
  }
  return unified.sort((left, right) => right.createdAt.localeCompare(left.createdAt) || (right.serverId ?? 0) - (left.serverId ?? 0))
}

// ---------------------------------------------------------------------------
// Géométrie des boîtes (coordonnées normalisées 0..1)
// ---------------------------------------------------------------------------

const MIN_BOX_SIZE = 0.04

export function clampBox(box: DatasetBox): DatasetBox {
  const width = Math.min(1, Math.max(MIN_BOX_SIZE, Number.isFinite(box.width) ? box.width : MIN_BOX_SIZE))
  const height = Math.min(1, Math.max(MIN_BOX_SIZE, Number.isFinite(box.height) ? box.height : MIN_BOX_SIZE))
  const x = Math.min(1 - width, Math.max(0, Number.isFinite(box.x) ? box.x : 0))
  const y = Math.min(1 - height, Math.max(0, Number.isFinite(box.y) ? box.y : 0))
  const result: DatasetBox = { x, y, width, height }
  if (box.label?.trim()) result.label = box.label.trim().slice(0, 80)
  if (typeof box.score === "number" && Number.isFinite(box.score)) result.score = Math.min(1, Math.max(0, box.score))
  return result
}

export function clampBoxes(boxes: DatasetBox[]): DatasetBox[] {
  return boxes.slice(0, 200).map(clampBox)
}

export function moveBox(box: DatasetBox, dx: number, dy: number): DatasetBox {
  const clamped = clampBox(box)
  return clampBox({ ...clamped, x: clamped.x + dx, y: clamped.y + dy })
}

export function resizeBox(box: DatasetBox, dw: number, dh: number): DatasetBox {
  const clamped = clampBox(box)
  return clampBox({
    ...clamped,
    width: Math.min(1 - clamped.x, Math.max(MIN_BOX_SIZE, clamped.width + dw)),
    height: Math.min(1 - clamped.y, Math.max(MIN_BOX_SIZE, clamped.height + dh)),
  })
}

export function defaultBox(): DatasetBox {
  return { x: 0.35, y: 0.28, width: 0.3, height: 0.44, label: "bottle" }
}
