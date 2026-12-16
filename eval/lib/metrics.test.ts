import assert from "node:assert/strict"
import test from "node:test"
import {
  buildThresholdCurve,
  evaluateVisualPairs,
  fieldsMatch,
  foldLabel,
  formatIdentifyReport,
  formatVisualReport,
  normalizeColor,
  percentile,
  recommendedThresholdFromCurve,
  summarizeIdentifyResults,
  thresholdForPrecision,
} from "./metrics.js"
import type { IdentifySampleResult, ManifestSample, VisualPairRecord } from "./types.js"

function sample(overrides: Partial<ManifestSample> = {}): ManifestSample {
  return {
    imagePath: "images/a.png",
    ean: null,
    winery: "Château Test",
    name: "Grand Vin",
    appellation: "Margaux",
    vintage: 2019,
    color: "RED",
    boxes: [],
    split: "test",
    ...overrides,
  }
}

function result(overrides: Partial<IdentifySampleResult> = {}): IdentifySampleResult {
  const base = sample()
  return {
    sample: base,
    identified: {
      winery: base.winery,
      name: base.name,
      appellation: base.appellation,
      vintage: base.vintage,
      color: base.color,
    },
    fallback: false,
    requiresManualReview: false,
    cached: false,
    aiUsed: true,
    latencyMs: 10,
    ...overrides,
  }
}

test("normalise accents, casse et ponctuation pour comparer les champs", () => {
  assert.equal(foldLabel("Château d’Yquem — Cuvée"), "chateau d yquem cuvee")
  assert.equal(fieldsMatch("winery", "Château d’Yquem", "chateau d yquem"), true)
  assert.equal(fieldsMatch("name", "Cuvée Spéciale", "Cuvee Speciale"), true)
  assert.equal(fieldsMatch("vintage", 2019, "2019"), true)
  assert.equal(fieldsMatch("vintage", 2019, 2020), false)
  assert.equal(fieldsMatch("color", "ROUGE", "RED"), true)
  assert.equal(normalizeColor("rosé"), "rose")
  assert.equal(normalizeColor("SPARKLING"), "sparkling")
})

test("calcule les quantiles p50 et p95 avec interpolation", () => {
  assert.equal(percentile([], 0.5), 0)
  assert.equal(percentile([42], 0.95), 42)
  assert.equal(percentile([10, 20, 30, 40], 0.5), 25)
  assert.equal(percentile([10, 20, 30, 40], 0.95), 38.5)
  assert.equal(percentile([40, 10, 30, 20], 0.5), 25)
})

test("agrège les taux par champ, fallback, revue manuelle et latence", () => {
  const metrics = summarizeIdentifyResults([
    result({ latencyMs: 100 }),
    result({
      identified: { winery: "Autre", name: "Grand Vin", appellation: "Margaux", vintage: 2019, color: "RED" },
      fallback: true,
      requiresManualReview: true,
      latencyMs: 300,
    }),
    result({
      identified: { winery: "Château Test", name: "Grand Vin", appellation: "Margaux", vintage: 2020, color: "WHITE" },
      cached: true,
      latencyMs: 50,
    }),
    result({ error: "boom", latencyMs: Number.NaN }),
  ])
  assert.equal(metrics.total, 4)
  assert.equal(metrics.errors, 1)
  assert.equal(metrics.fields.winery.correct, 2)
  assert.equal(metrics.fields.name.correct, 3)
  assert.equal(metrics.fields.vintage.correct, 2)
  assert.equal(metrics.fields.color.correct, 2)
  assert.equal(metrics.fallbackRate, 0.25)
  assert.equal(metrics.requiresManualReviewRate, 0.25)
  assert.equal(metrics.cachedRate, 0.25)
  assert.equal(metrics.latencyMs.p50, 100)
  assert.ok(metrics.latencyMs.p95 > 100 && metrics.latencyMs.p95 < 300)
  const report = formatIdentifyReport(metrics)
  assert.match(report, /Repli \(fallback\)/)
  assert.match(report, /Latence p50\/p95/)
})

function pair(queryId: string, referenceId: string, same: boolean, score: number): VisualPairRecord {
  return { queryId, referenceId, same, score }
}

test("évalue top-1, top-3 et calibre un seuil sur les paires", () => {
  const records: VisualPairRecord[] = [
    pair("q1", "r1", true, 0.94),
    pair("q1", "r2", false, 0.42),
    pair("q2", "r3", false, 0.97),
    pair("q2", "r4", true, 0.82),
    pair("q2", "r5", true, 0.79),
    pair("q3", "r6", false, 0.3),
    pair("q3", "r7", true, 0.71),
    pair("q4", "r8", false, 0.9),
    pair("q4", "r9", false, 0.2),
  ]
  const metrics = evaluateVisualPairs(records)
  assert.equal(metrics.queries, 3)
  assert.deepEqual(metrics.top1, { correct: 2, total: 3, rate: 2 / 3 })
  assert.deepEqual(metrics.top3, { correct: 3, total: 3, rate: 1 })
  assert.ok(metrics.recommendedThreshold >= 0.708 && metrics.recommendedThreshold <= 0.712)

  const at08 = metrics.curve.find((point) => point.threshold === 0.8)!
  assert.equal(at08.truePositives, 2)
  assert.equal(at08.falsePositives, 2)
  assert.equal(at08.falseNegatives, 2)
  assert.ok(Math.abs(at08.precision - 0.5) < 1e-9)
  assert.ok(Math.abs(at08.recall - 0.5) < 1e-9)

  const curve = buildThresholdCurve([pair("q", "r", true, 0.9), pair("q", "s", false, 0.4)], { step: 0.1 })
  assert.equal(recommendedThresholdFromCurve(curve), 0.9)
  assert.equal(thresholdForPrecision(curve, 0.95), 0.5)
  assert.equal(thresholdForPrecision(curve, 1), 0.5)

  const report = formatVisualReport(metrics)
  assert.match(report, /Top-1/)
  assert.match(report, /Seuil recommandé/)
})

test("gère les paires sans positif et les courbes vides sans NaN", () => {
  const metrics = evaluateVisualPairs([pair("q1", "r1", false, 0.5)])
  assert.equal(metrics.queries, 0)
  assert.equal(metrics.top1.rate, 0)
  assert.equal(Number.isNaN(metrics.recommendedThreshold), false)
  const empty = evaluateVisualPairs([])
  assert.equal(empty.pairs, 0)
  assert.equal(formatVisualReport(empty).includes("NaN"), false)
})
