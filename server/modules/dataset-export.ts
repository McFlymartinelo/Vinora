/**
 * Format d'export dataset (commun avec eval/README.md) :
 *  - manifest.jsonl : une ligne par échantillon ;
 *  - images/ : fichiers WebP ré-encodés sans métadonnées ;
 *  - annotations/coco.json ou labels/*.txt (YOLO).
 */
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

export interface ExportableSample {
  id: number
  sessionId: number
  mediaAssetId: number
  kind: string
  ean: string | null
  winery: string | null
  name: string | null
  appellation: string | null
  vintage: number | null
  color: string | null
  boxes: DatasetBox[]
  labelStatus: string
  quality: DatasetQuality | null
  createdAt: string
}

export interface ExportImageInfo {
  width: number
  height: number
  fileName: string
  data: Buffer
}

export type ExportSplit = "train" | "val" | "test"
export type ExportAnnotationFormat = "coco" | "yolo"

export interface ManifestEntry {
  imagePath: string
  ean: string | null
  winery: string | null
  name: string | null
  appellation: string | null
  vintage: number | null
  color: string | null
  boxes: DatasetBox[]
  split: ExportSplit
  sampleId: number
  sessionId: number
  kind: string
  labelStatus: string
  quality: DatasetQuality | null
}

export function parseDatasetBoxes(json: unknown): DatasetBox[] {
  if (typeof json !== "string" || !json.trim()) return []
  try {
    const parsed = JSON.parse(json)
    if (!Array.isArray(parsed)) return []
    const boxes: DatasetBox[] = []
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue
      const record = entry as Record<string, unknown>
      const x = Number(record.x)
      const y = Number(record.y)
      const width = Number(record.width)
      const height = Number(record.height)
      if (![x, y, width, height].every(Number.isFinite)) continue
      const box: DatasetBox = {
        x: Math.min(1, Math.max(0, x)),
        y: Math.min(1, Math.max(0, y)),
        width: Math.min(1, Math.max(0, width)),
        height: Math.min(1, Math.max(0, height)),
      }
      if (typeof record.label === "string" && record.label.trim()) box.label = record.label.trim().slice(0, 80)
      if (typeof record.score === "number" && Number.isFinite(record.score)) box.score = record.score
      if (box.width > 0 && box.height > 0) boxes.push(box)
    }
    return boxes
  } catch {
    return []
  }
}

export function parseDatasetQuality(json: unknown): DatasetQuality | null {
  if (typeof json !== "string" || !json.trim()) return null
  try {
    const parsed = JSON.parse(json)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    return parsed as DatasetQuality
  } catch {
    return null
  }
}

export function rowToDatasetSample(row: Record<string, unknown>): ExportableSample {
  return {
    id: Number(row.id),
    sessionId: Number(row.session_id),
    mediaAssetId: Number(row.media_asset_id),
    kind: String(row.kind),
    ean: row.ean == null ? null : String(row.ean),
    winery: row.winery == null ? null : String(row.winery),
    name: row.name == null ? null : String(row.name),
    appellation: row.appellation == null ? null : String(row.appellation),
    vintage: row.vintage == null ? null : Number(row.vintage),
    color: row.color == null ? null : String(row.color),
    boxes: parseDatasetBoxes(row.boxes_json),
    labelStatus: String(row.label_status ?? "unlabeled"),
    quality: parseDatasetQuality(row.quality_json),
    createdAt: String(row.created_at ?? ""),
  }
}

export function rowToDatasetSession(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    storeLabel: row.store_label == null ? null : String(row.store_label),
    startedAt: String(row.started_at ?? ""),
    endedAt: row.ended_at == null ? null : String(row.ended_at),
    notes: row.notes == null ? null : String(row.notes),
    sampleCount: row.sample_count == null ? undefined : Number(row.sample_count),
  }
}

function imageFileName(sample: ExportableSample): string {
  const padded = String(sample.id).padStart(6, "0")
  const kind = sample.kind.replace(/[^a-z_]/gi, "").slice(0, 24) || "sample"
  return `images/${padded}-${kind}.webp`
}

export function buildManifestEntries(
  samples: ExportableSample[],
  split: ExportSplit = "train",
): Array<{ entry: ManifestEntry; imagePath: string; fileName: string }> {
  return samples.map((sample) => {
    const fileName = imageFileName(sample)
    return {
      fileName,
      imagePath: fileName,
      entry: {
        imagePath: fileName,
        ean: sample.ean,
        winery: sample.winery,
        name: sample.name,
        appellation: sample.appellation,
        vintage: sample.vintage,
        color: sample.color,
        boxes: sample.boxes,
        split,
        sampleId: sample.id,
        sessionId: sample.sessionId,
        kind: sample.kind,
        labelStatus: sample.labelStatus,
        quality: sample.quality,
      },
    }
  })
}

export function buildManifestJsonl(entries: ManifestEntry[]): string {
  return entries.length === 0 ? "" : `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`
}

export function buildCocoJson(
  samples: ExportableSample[],
  manifest: Array<{ entry: ManifestEntry; imagePath: string }>,
  imageInfo: Map<number, ExportImageInfo>,
): Record<string, unknown> {
  const categoryIds = new Map<string, number>()
  const categories: Array<{ id: number; name: string }> = []
  const categoryId = (name: string) => {
    const existing = categoryIds.get(name)
    if (existing != null) return existing
    const id = categories.length + 1
    categoryIds.set(name, id)
    categories.push({ id, name })
    return id
  }
  const images: Array<Record<string, unknown>> = []
  const annotations: Array<Record<string, unknown>> = []
  let annotationId = 1
  samples.forEach((sample, index) => {
    const info = imageInfo.get(sample.id)
    const fileName = manifest[index]?.imagePath ?? imageFileName(sample)
    if (!info) return
    images.push({ id: sample.id, file_name: fileName, width: info.width, height: info.height })
    for (const box of sample.boxes) {
      const label = box.label?.trim() || "bottle"
      const bbox = [
        Math.round(box.x * info.width * 100) / 100,
        Math.round(box.y * info.height * 100) / 100,
        Math.round(box.width * info.width * 100) / 100,
        Math.round(box.height * info.height * 100) / 100,
      ]
      annotations.push({
        id: annotationId,
        image_id: sample.id,
        category_id: categoryId(label),
        bbox,
        area: Math.round(bbox[2]! * bbox[3]! * 100) / 100,
        iscrowd: 0,
      })
      annotationId += 1
    }
  })
  return {
    info: {
      description: "VINORA dataset collection export",
      version: "1.0",
      date_created: new Date().toISOString(),
    },
    images,
    annotations,
    categories,
  }
}

export function buildYoloFiles(
  samples: ExportableSample[],
  manifest: Array<{ entry: ManifestEntry; imagePath: string }>,
): { classes: string[]; files: Array<{ name: string; content: string }> } {
  const labels = new Set<string>()
  for (const sample of samples) {
    for (const box of sample.boxes) labels.add(box.label?.trim() || "bottle")
  }
  if (labels.size === 0) labels.add("bottle")
  const classes = [...labels].sort((left, right) => left.localeCompare(right))
  const indexOf = new Map(classes.map((name, index) => [name, index]))
  const files: Array<{ name: string; content: string }> = []
  samples.forEach((sample, index) => {
    const imagePath = manifest[index]?.imagePath ?? imageFileName(sample)
    const baseName = imagePath.replace(/^images\//, "").replace(/\.[^.]+$/, "")
    const lines = sample.boxes.map((box) => {
      const classIndex = indexOf.get(box.label?.trim() || "bottle") ?? 0
      const centerX = box.x + box.width / 2
      const centerY = box.y + box.height / 2
      const format = (value: number) => Math.max(0, Math.min(1, value)).toFixed(6)
      return `${classIndex} ${format(centerX)} ${format(centerY)} ${format(box.width)} ${format(box.height)}`
    })
    files.push({ name: `labels/${baseName}.txt`, content: lines.length > 0 ? `${lines.join("\n")}\n` : "" })
  })
  files.push({ name: "labels/classes.txt", content: `${classes.join("\n")}\n` })
  return { classes, files }
}
