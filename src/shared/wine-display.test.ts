import assert from "node:assert/strict"
import test from "node:test"
import { drinkAdvice, gaugePoint, gaugeSpan, shortDuration, wineFamily, yearScale } from "./wine-display"

test("les effervescents ont leur propre famille", () => {
  assert.equal(wineFamily("white", "champagne"), "sparkling")
  assert.equal(wineFamily("rose", "sparkling"), "sparkling")
  assert.equal(wineFamily("white", "still"), "white")
  assert.equal(wineFamily("inconnu", null), "other")
})

test("la phrase distingue la dernière année d’une garde dépassée", () => {
  assert.match(drinkAdvice("overdue", 2019, 2024, 2026), /terminée en 2024/)
  assert.match(drinkAdvice("overdue", 2019, 2026, 2026), /dernière année/)
})

test("durées courtes", () => {
  assert.deepEqual([45, 60, 75, 120].map(shortDuration), ["45 min", "1 h", "1 h 15", "2 h"])
})

test("l’échelle est commune, bornée, et les barres restent visibles", () => {
  const scale = yearScale([{ drinkFromYear: 1980, drinkToYear: 1990 }, { drinkFromYear: 2030, drinkToYear: 2090 }], 2026)
  assert.deepEqual(scale, { min: 2018, max: 2042 })
  for (const [from, to] of [[1980, 1990], [2030, 2090], [2060, 2090], [2026, 2026]] as const) {
    const bar = gaugeSpan(from, to, scale)
    assert.ok(bar.left >= 0 && bar.width >= 3 && bar.left + bar.width <= 100, `${from}-${to}`)
  }
  assert.ok(gaugePoint(2026, scale) > 0 && gaugePoint(2026, scale) < 100)
  assert.deepEqual(yearScale([], 2026), { min: 2024, max: 2031 })
})
