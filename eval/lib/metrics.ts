/**
 * Métriques pures d'évaluation (identification et recherche visuelle).
 * Aucune dépendance Node/DOM : testables directement.
 */
import {
  IDENTIFY_FIELDS,
  type FieldAccuracy,
  type IdentifyField,
  type IdentifyMetrics,
  type IdentifySampleResult,
  type ManifestSample,
  type ThresholdPoint,
  type VisualMetrics,
  type VisualPairRecord,
} from "./types.js"

export function foldLabel(value: unknown): string {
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

export function normalizeColor(value: unknown): string {
  const folded = foldLabel(value)
  if (!folded) return ""
  if (["rouge", "rubis"].includes(folded)) return "red"
  if (["blanc", "blanc sec"].includes(folded)) return "white"
  if (["rose", "rosé"].includes(folded) || folded === "rose") return "rose"
  if (["sparkling", "effervescent", "champagne", "bulles"].includes(folded)) return "sparkling"
  if (["sweet", "doux", "moelleux", "liquoreux"].includes(folded)) return "sweet"
  return folded
}

function normalizeField(field: IdentifyField, value: unknown): string {
  if (field === "vintage") {
    if (value == null || value === "") return ""
    const year = typeof value === "number" ? value : Number(value)
    return Number.isFinite(year) ? String(Math.round(year)) : ""
  }
  if (field === "color") return normalizeColor(value)
  return foldLabel(value)
}

export function fieldsMatch(field: IdentifyField, expected: unknown, actual: unknown): boolean {
  return normalizeField(field, expected) === normalizeField(field, actual)
}

function rate(correct: number, total: number): FieldAccuracy {
  return { correct, total, rate: total === 0 ? 0 : correct / total }
}

/** Quantile par interpolation linéaire sur une série triée (p dans [0, 1]). */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const clamped = Math.min(1, Math.max(0, p))
  const sorted = [...values].filter((value) => Number.isFinite(value)).sort((a, b) => a - b)
  if (sorted.length === 0) return 0
  if (sorted.length === 1) return sorted[0]!
  const position = (sorted.length - 1) * clamped
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  if (lower === upper) return sorted[lower]!
  const weight = position - lower
  return sorted[lower]! * (1 - weight) + sorted[upper]! * weight
}

export function summarizeIdentifyResults(results: IdentifySampleResult[]): IdentifyMetrics {
  const total = results.length
  const fields = {} as Record<IdentifyField, FieldAccuracy>
  for (const field of IDENTIFY_FIELDS) {
    let correct = 0
    for (const result of results) {
      if (result.error) continue
      const expected = fieldValue(result.sample, field)
      const actual = result.identified[field]
      if (fieldsMatch(field, expected, actual)) correct += 1
    }
    fields[field] = rate(correct, total)
  }
  const errors = results.filter((result) => Boolean(result.error)).length
  const latencies = results.map((result) => result.latencyMs).filter((value) => Number.isFinite(value))
  const mean = latencies.length === 0 ? 0 : latencies.reduce((sum, value) => sum + value, 0) / latencies.length
  return {
    total,
    errors,
    fields,
    fallbackRate: total === 0 ? 0 : results.filter((result) => result.fallback).length / total,
    requiresManualReviewRate: total === 0 ? 0 : results.filter((result) => result.requiresManualReview).length / total,
    cachedRate: total === 0 ? 0 : results.filter((result) => result.cached).length / total,
    latencyMs: {
      p50: percentile(latencies, 0.5),
      p95: percentile(latencies, 0.95),
      mean,
    },
  }
}

function fieldValue(sample: ManifestSample, field: IdentifyField): unknown {
  switch (field) {
    case "winery": return sample.winery
    case "name": return sample.name
    case "appellation": return sample.appellation
    case "vintage": return sample.vintage
    case "color": return sample.color
  }
}

export function buildThresholdCurve(
  records: VisualPairRecord[],
  options: { step?: number } = {},
): ThresholdPoint[] {
  const step = options.step && options.step > 0 && options.step <= 0.1 ? options.step : 0.01
  const thresholds = new Set<number>()
  for (let value = 0; value <= 1.000_001; value += step) {
    thresholds.add(Math.round(Math.min(1, value) * 1000) / 1000)
  }
  for (const record of records) {
    if (Number.isFinite(record.score)) {
      const clamped = Math.min(1, Math.max(0, record.score))
      thresholds.add(Math.round(clamped * 1000) / 1000)
    }
  }
  const totalPositives = records.filter((record) => record.same).length
  return [...thresholds]
    .sort((a, b) => a - b)
    .map((threshold) => {
      let truePositives = 0
      let falsePositives = 0
      let falseNegatives = 0
      for (const record of records) {
        const predicted = record.score >= threshold
        if (record.same && predicted) truePositives += 1
        else if (!record.same && predicted) falsePositives += 1
        else if (record.same && !predicted) falseNegatives += 1
      }
      const predictedPositives = truePositives + falsePositives
      const precision = predictedPositives === 0 ? 0 : truePositives / predictedPositives
      const recall = totalPositives === 0 ? 0 : truePositives / (truePositives + falseNegatives)
      const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall)
      return { threshold, precision, recall, f1, truePositives, falsePositives, falseNegatives, predictedPositives }
    })
}

export function recommendedThresholdFromCurve(curve: ThresholdPoint[]): number {
  let best: ThresholdPoint | null = null
  for (const point of curve) {
    if (!Number.isFinite(point.f1) || point.predictedPositives === 0) continue
    if (
      !best
      || point.f1 > best.f1 + 1e-12
      || (Math.abs(point.f1 - best.f1) <= 1e-12 && point.precision > best.precision + 1e-12)
      || (Math.abs(point.f1 - best.f1) <= 1e-12 && Math.abs(point.precision - best.precision) <= 1e-12 && point.threshold > best.threshold)
    ) {
      best = point
    }
  }
  return best?.threshold ?? 0.88
}

export function thresholdForPrecision(curve: ThresholdPoint[], targetPrecision = 0.95): number | null {
  const candidates = curve
    .filter((point) => point.predictedPositives > 0 && point.precision >= targetPrecision && point.truePositives > 0)
    .sort((a, b) => a.threshold - b.threshold)
  return candidates[0]?.threshold ?? null
}

export function evaluateVisualPairs(records: VisualPairRecord[]): VisualMetrics {
  const byQuery = new Map<string, VisualPairRecord[]>()
  for (const record of records) {
    const list = byQuery.get(record.queryId) ?? []
    list.push(record)
    byQuery.set(record.queryId, list)
  }
  let queriesWithPositive = 0
  let top1 = 0
  let top3 = 0
  for (const list of byQuery.values()) {
    if (!list.some((record) => record.same)) continue
    queriesWithPositive += 1
    const ranked = [...list].sort((left, right) => right.score - left.score || left.referenceId.localeCompare(right.referenceId))
    if (ranked[0]?.same) top1 += 1
    if (ranked.slice(0, 3).some((record) => record.same)) top3 += 1
  }
  const curve = buildThresholdCurve(records)
  return {
    queries: queriesWithPositive,
    pairs: records.length,
    top1: rate(top1, queriesWithPositive),
    top3: rate(top3, queriesWithPositive),
    curve,
    recommendedThreshold: recommendedThresholdFromCurve(curve),
    recommendedForPrecision: thresholdForPrecision(curve, 0.95),
  }
}

/** Sérialisation compacte pour les rapports CLI (latences arrondies au ms). */
export function formatIdentifyReport(metrics: IdentifyMetrics): string {
  const lines = [
    `Échantillons : ${metrics.total} (erreurs : ${metrics.errors})`,
    ...IDENTIFY_FIELDS.map((field) => `  ${field.padEnd(12)} : ${(metrics.fields[field].rate * 100).toFixed(1)} % (${metrics.fields[field].correct}/${metrics.fields[field].total})`),
    `Repli (fallback) : ${(metrics.fallbackRate * 100).toFixed(1)} %`,
    `Revue manuelle   : ${(metrics.requiresManualReviewRate * 100).toFixed(1)} %`,
    `Latence p50/p95  : ${metrics.latencyMs.p50.toFixed(1)} ms / ${metrics.latencyMs.p95.toFixed(1)} ms`,
  ]
  return lines.join("\n")
}

export function formatVisualReport(metrics: VisualMetrics): string {
  const lines = [
    `Requêtes évaluées : ${metrics.queries} sur ${metrics.pairs} paires`,
    `Top-1 : ${(metrics.top1.rate * 100).toFixed(1)} % (${metrics.top1.correct}/${metrics.top1.total})`,
    `Top-3 : ${(metrics.top3.rate * 100).toFixed(1)} % (${metrics.top3.correct}/${metrics.top3.total})`,
    `Seuil recommandé (F1 max) : ${metrics.recommendedThreshold.toFixed(2)}`,
    `Seuil précision ≥ 95 %   : ${metrics.recommendedForPrecision == null ? "n/a" : metrics.recommendedForPrecision.toFixed(2)}`,
    "Courbe score → précision (extrait) :",
  ]
  for (const point of metrics.curve.filter((_, index) => index % 10 === 0)) {
    lines.push(`  ${point.threshold.toFixed(2)} → P ${(point.precision * 100).toFixed(1)} % · R ${(point.recall * 100).toFixed(1)} % · F1 ${point.f1.toFixed(3)}`)
  }
  return lines.join("\n")
}
