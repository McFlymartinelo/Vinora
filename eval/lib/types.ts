/**
 * Types partagés du jeu d'évaluation Vinora (Phase 1).
 *
 * Le manifeste d'identification suit le format documenté dans eval/README.md :
 * une ligne JSON par échantillon, avec les champs ground truth et les boîtes
 * normalisées (x, y, width, height dans [0, 1]).
 */

export type DatasetSplit = "train" | "val" | "test"

export interface LabelBox {
  x: number
  y: number
  width: number
  height: number
  label?: string
  score?: number
}

export interface ManifestSample {
  imagePath: string
  ean?: string | null
  winery?: string | null
  name?: string | null
  appellation?: string | null
  vintage?: number | null
  color?: string | null
  boxes?: LabelBox[]
  split: DatasetSplit
}

export interface VisualPairRecord {
  queryId: string
  referenceId: string
  /** Vrai si la photo de référence représente le même vin que la requête. */
  same: boolean
  score: number
}

export interface IdentifySampleResult {
  sample: ManifestSample
  identified: {
    winery?: string | null
    name?: string | null
    appellation?: string | null
    region?: string | null
    country?: string | null
    vintage?: number | null
    color?: string | null
  }
  fallback: boolean
  requiresManualReview: boolean
  cached: boolean
  aiUsed: boolean
  latencyMs: number
  error?: string
}

export interface FieldAccuracy {
  correct: number
  total: number
  rate: number
}

export const IDENTIFY_FIELDS = ["winery", "name", "appellation", "vintage", "color"] as const
export type IdentifyField = (typeof IDENTIFY_FIELDS)[number]

export interface IdentifyMetrics {
  total: number
  errors: number
  fields: Record<IdentifyField, FieldAccuracy>
  fallbackRate: number
  requiresManualReviewRate: number
  cachedRate: number
  latencyMs: { p50: number; p95: number; mean: number }
}

export interface ThresholdPoint {
  threshold: number
  precision: number
  recall: number
  f1: number
  truePositives: number
  falsePositives: number
  falseNegatives: number
  predictedPositives: number
}

export interface VisualMetrics {
  queries: number
  pairs: number
  top1: FieldAccuracy
  top3: FieldAccuracy
  curve: ThresholdPoint[]
  recommendedThreshold: number
  recommendedForPrecision: number | null
}
