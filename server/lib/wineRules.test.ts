import assert from "node:assert/strict"
import test from "node:test"
import {
  applyWineRules,
  buildWineCacheKey,
  getCellarStatus,
  getPreparationAdvice,
} from "../../lib/wineRules.js"

test("cohérence chronologique et apogée bornée", () => {
  const result = applyWineRules({
    name: "Château Test",
    winery: "Domaine Test",
    appellation: "Pauillac",
    region: "Bordeaux",
    country: "France",
    color: "RED",
    vintage: 2020,
    drinkFromYear: 2035,
    peakStartYear: 2040,
    peakEndYear: 2010,
    drinkUntilYear: 2030,
  }, { currentYear: 2026 })
  const c = result.catalog
  assert.ok(c.drinkFromYear <= c.peakStartYear)
  assert.ok(c.peakStartYear <= c.peakEndYear)
  assert.ok(c.peakEndYear <= c.drinkUntilYear)
})

test("rosé hors Bandol plafonné à millésime + 2", () => {
  const result = applyWineRules({
    name: "Rosé de Provence", winery: "Domaine", appellation: "Côtes de Provence",
    color: "ROSE", vintage: 2024, drinkUntilYear: 2040,
  }, { currentYear: 2026 })
  assert.ok(result.catalog.drinkUntilYear <= 2026)
})

test("rosé de Bandol autorisé en garde", () => {
  const result = applyWineRules({
    name: "Bandol Rosé", winery: "Domaine", appellation: "Bandol",
    color: "ROSE", vintage: 2022,
  }, { currentYear: 2026 })
  assert.ok(result.catalog.drinkUntilYear >= 2025)
})

test("blanc sec léger entre millésime + 2 et + 3", () => {
  const result = applyWineRules({
    name: "Sancerre", winery: "Domaine", appellation: "Sancerre",
    grapes: ["Sauvignon Blanc"], color: "WHITE", vintage: 2023,
    drinkFromYear: 2023, peakStartYear: 2023, peakEndYear: 2023, drinkUntilYear: 2035,
  }, { currentYear: 2026 })
  assert.ok(result.catalog.drinkUntilYear >= 2025 && result.catalog.drinkUntilYear <= 2026)
})

test("blanc de garde entre millésime + 4 et + 8", () => {
  const result = applyWineRules({
    name: "Bourgogne Chardonnay", winery: "Domaine", appellation: "Bourgogne",
    grapes: ["Chardonnay"], color: "WHITE", vintage: 2022,
    drinkUntilYear: 2030,
  }, { currentYear: 2026 })
  assert.ok(result.catalog.drinkUntilYear >= 2026 && result.catalog.drinkUntilYear <= 2030)
})

test("rouge léger plafonné à millésime + 3", () => {
  const result = applyWineRules({
    name: "Beaujolais Nouveau", winery: "Domaine", appellation: "Beaujolais",
    grapes: ["Gamay"], color: "RED", vintage: 2024, drinkUntilYear: 2040,
  }, { currentYear: 2026 })
  assert.ok(result.catalog.drinkUntilYear <= 2027)
})

test("rouge structuré minimum millésime + 5 et grand cru au moins + 15", () => {
  const structured = applyWineRules({
    name: "Crozes-Hermitage", winery: "Domaine", appellation: "Crozes-Hermitage",
    color: "RED", vintage: 2022, drinkUntilYear: 2024,
  }, { currentYear: 2026 })
  assert.ok(structured.catalog.drinkUntilYear >= 2027)

  const prestige = applyWineRules({
    name: "Château Prestige", winery: "Domaine", appellation: "Pauillac Grand Cru Classé",
    region: "Bordeaux", color: "RED", vintage: 2020, drinkUntilYear: 2028,
  }, { currentYear: 2026 })
  assert.ok(prestige.catalog.drinkUntilYear >= 2035)
})

test("effervescent sans millésime : fin de garde = année d'achat + 3", () => {
  const result = applyWineRules({
    name: "Champagne Brut Sans Année", winery: "Maison", appellation: "Champagne",
    color: "SPARKLING", vintage: null, wineType: "champagne",
  }, { currentYear: 2026, purchaseYear: 2024 })
  assert.equal(result.catalog.drinkUntilYear, 2027)
  assert.equal(result.wineType, "champagne")
})

test("cave fraîche à 10 °C : +1 an sur les vins de garde uniquement", () => {
  const context = { currentYear: 2026, purchaseYear: 2026 }
  const warm = applyWineRules({
    name: "Pauillac", winery: "Domaine", appellation: "Pauillac",
    color: "RED", vintage: 2020, drinkUntilYear: 2035,
  }, { ...context, cellarTempC: 12 })
  const cold = applyWineRules({
    name: "Pauillac", winery: "Domaine", appellation: "Pauillac",
    color: "RED", vintage: 2020, drinkUntilYear: 2035,
  }, { ...context, cellarTempC: 10 })
  assert.equal(cold.catalog.drinkUntilYear, warm.catalog.drinkUntilYear + 1)

  const lightWarm = applyWineRules({
    name: "Beaujolais", winery: "Domaine", appellation: "Beaujolais",
    color: "RED", vintage: 2024,
  }, { ...context, cellarTempC: 12 })
  const lightCold = applyWineRules({
    name: "Beaujolais", winery: "Domaine", appellation: "Beaujolais",
    color: "RED", vintage: 2024,
  }, { ...context, cellarTempC: 10 })
  assert.equal(lightCold.catalog.drinkUntilYear, lightWarm.catalog.drinkUntilYear)
})

test("getPreparationAdvice calcule la sortie de cave", () => {
  const advice = getPreparationAdvice(16, 10, 60)
  assert.equal(advice.cellarExitMinutes, 90)
  assert.equal(advice.totalLeadMinutes, 150)
  assert.match(advice.text, /90 min/)
  assert.equal(getPreparationAdvice(10, 12, 0).cellarExitMinutes, 0)
})

test("statut de garde dynamique", () => {
  const window = { drinkFromYear: 2025, peakStartYear: 2027, peakEndYear: 2030, drinkUntilYear: 2033 }
  assert.equal(getCellarStatus(window, 2024).code, "TOO_YOUNG")
  assert.equal(getCellarStatus(window, 2026).code, "READY")
  assert.equal(getCellarStatus(window, 2028).code, "APEX")
  assert.equal(getCellarStatus(window, 2033).code, "URGENT")
})

test("clé de cache normalisée par domaine, cuvée, appellation, millésime et couleur", () => {
  const a = buildWineCacheKey({ winery: "Château d’Yquem", name: "Cuvée", appellation: "Sauternes", vintage: 2015, color: "SWEET" })
  const b = buildWineCacheKey({ winery: "chateau d yquem", name: "cuvee", appellation: "SAUTERNES", vintage: 2015, color: "sweet" })
  assert.equal(a, b)
  assert.notEqual(a, buildWineCacheKey({ winery: "Château d’Yquem", name: "Cuvée", appellation: "Sauternes", vintage: 2016, color: "SWEET" }))
})

test("clé de cache : abréviations Ch. / Château et ponctuation fusionnées", () => {
  assert.equal(
    buildWineCacheKey({ winery: "Ch. Margaux", name: "Grand Vin", appellation: "Margaux", vintage: 2019, color: "RED" }),
    buildWineCacheKey({ winery: "Château Margaux", name: "Grand-Vin", appellation: "MARGAUX", vintage: 2019, color: "red" }),
  )
  assert.equal(
    buildWineCacheKey({ winery: "Ch.Margaux", name: "Grand Vin", appellation: "Margaux", vintage: 2019, color: "RED" }),
    buildWineCacheKey({ winery: "Château Margaux", name: "Grand Vin", appellation: "Margaux", vintage: 2019, color: "RED" }),
  )
})
