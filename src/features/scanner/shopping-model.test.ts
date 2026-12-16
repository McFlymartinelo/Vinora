import assert from "node:assert/strict"
import test from "node:test"
import {
  createScan,
  defaultDrinkWindow,
  idempotencyKey,
  isPlaceholder,
  mergeScan,
  scanCounts,
  toBottlePayload,
  type ShoppingScan,
} from "./shopping-model.js"

const NOW = "2026-12-15T10:00:00.000Z"

function scan(overrides: Partial<ShoppingScan> = {}): ShoppingScan {
  return { ...createScan({ ean: "1234567890123", id: "scan-test-000000000001", now: NOW }), ...overrides }
}

test("une lecture crée une référence provisoire avec une fenêtre par défaut", () => {
  const created = createScan({ ean: "1234567890123", id: "scan-a", now: NOW })
  assert.equal(created.name, "Vin à identifier (1234567890123)")
  assert.ok(isPlaceholder(created.name))
  assert.equal(created.color, "other")
  assert.equal(created.wineType, "still")
  assert.deepEqual({ from: created.drinkFromYear, to: created.drinkToYear }, { from: 2026, to: 2031 })
  assert.equal(created.status, "pending")
  assert.equal(created.count, 1)
  assert.deepEqual(defaultDrinkWindow(new Date("2026-12-15T10:00:00Z")), { fromYear: 2026, toYear: 2031 })
})

test("deux lectures du même EAN ne produisent qu'une référence", () => {
  const first = scan({ name: "Vin à identifier (1234567890123)" })
  const second = scan({ id: "scan-b", name: "Château Test", producer: "Domaine Test" })
  const merged = mergeScan([first], second)
  assert.equal(merged.length, 1)
  assert.equal(merged[0]?.name, "Château Test")
  assert.equal(merged[0]?.producer, "Domaine Test")
  assert.equal(merged[0]?.count, 2)
})

test("une correction manuelle n'est pas écrasée par une suggestion tardive", () => {
  const edited = scan({ name: "Mon vin corrigé" })
  const suggestion = scan({ id: "scan-c", name: "Suggestion catalogue" })
  const merged = mergeScan([edited], suggestion)
  assert.equal(merged[0]?.name, "Mon vin corrigé")
  assert.equal(merged[0]?.count, 2)
})

test("deux photos sans EAN restent deux références distinctes", () => {
  const first = createScan({ ean: null, id: "photo-a", now: NOW })
  const second = createScan({ ean: null, id: "photo-b", name: "Château Test", now: NOW })
  const merged = mergeScan([first], second)
  assert.equal(merged.length, 2)
  assert.equal(merged[0]?.name, "Vin à identifier")
  assert.equal(merged[1]?.name, "Château Test")
})

test("le nom provisoire n'est jamais envoyé comme vrai nom", () => {
  const payload = toBottlePayload(scan({ drinkToYear: 2020, grapes: ["Merlot"] }))
  assert.equal(payload.name, "Vin à identifier (1234567890123)")
  assert.equal(payload.drinkToYear, 2026)
  assert.deepEqual(payload.grapes, ["Merlot"])
  assert.equal(payload.barcodeEan, "1234567890123")
  const key = idempotencyKey(scan())
  assert.ok(key.startsWith("shopping-"))
  assert.ok(key.length >= 16 && key.length <= 128)
})

test("le payload transmet la fiche enrichie récupérée pour un scan sans EAN", () => {
  const enriched = {
    ...scan({ ean: null, name: "Cuvée photo", photo: null }),
    appellation: "Margaux",
    region: "Bordeaux",
    country: "France",
    catalogId: 42,
    peakStartYear: 2026,
    peakEndYear: 2032,
    servingTempC: 17,
    decantingMinutes: 60,
    foodPairings: ["Viandes rouges"],
    sommelierNote: "Carafer une heure.",
    alcoholByVolume: 13.5,
  }
  const payload = toBottlePayload(enriched)
  assert.equal(payload.name, "Cuvée photo")
  assert.equal(payload.appellation, "Margaux")
  assert.equal(payload.region, "Bordeaux")
  assert.equal(payload.catalogId, 42)
  assert.equal(payload.peakStartYear, 2026)
  assert.equal(payload.servingTempC, 17)
  assert.deepEqual(payload.foodPairings, ["Viandes rouges"])
  assert.equal(payload.alcoholByVolume, 13.5)
})

test("les compteurs distinguent attente, erreurs et enregistrements", () => {
  const counts = scanCounts([
    scan({ status: "pending", count: 2 }),
    scan({ id: "scan-d", status: "syncing" }),
    scan({ id: "scan-e", status: "done" }),
    scan({ id: "scan-f", status: "error" }),
  ])
  assert.deepEqual(counts, { pending: 2, done: 1, error: 1, existing: 0, bottles: 5 })
})
