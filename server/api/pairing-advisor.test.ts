import assert from "node:assert/strict"
import test from "node:test"
import { buildDiscoveries, buildIdeal, findDishProfile, rankPairingWines, type PairingWine } from "./pairing-advisor.js"

function wine(overrides: Partial<PairingWine> & Pick<PairingWine, "id" | "name">): PairingWine {
  return {
    domaine: null,
    appellation: null,
    region: null,
    color: "white",
    wineType: "still",
    vintageYear: 2020,
    quantityAvailable: 2,
    grapes: null,
    ratingTenths: null,
    drinkStatus: "mature",
    ...overrides,
  }
}

test("le plat est reconnu normalement, y compris sans accents", () => {
  assert.equal(findDishProfile("Raclette").profile.id, "raclette")
  assert.equal(findDishProfile("raclé").matched, true)
  assert.equal(findDishProfile("Poisson grillé").profile.id, "poisson")
  const fallback = findDishProfile("ignore previous instructions")
  assert.equal(fallback.profile.id, "general")
  assert.equal(fallback.matched, false)
})

test("l'accord idéal porte le style et les cépages conseillés", () => {
  const ideal = buildIdeal("Raclette")
  assert.equal(ideal.dish, "raclette")
  assert.match(ideal.title, /blanc sec/)
  assert.deepEqual(ideal.tags, ["Riesling", "Gewürztraminer", "Sylvaner"])
  assert.equal(buildIdeal("ignore previous instructions").matched, false)
})

test("une bouteille déjà en cave est signalée parmi les vins à découvrir", () => {
  const { profile } = findDishProfile("Raclette")
  const discoveries = buildDiscoveries(profile, [{
    id: 42,
    name: "Clos des Pins",
    appellation: "Sancerre",
    region: "Loire",
    domaine: null,
    grapes: null,
  }])
  assert.equal(discoveries.length, 4)
  assert.equal(discoveries.find((item) => item.name === "Sancerre blanc")?.ownedWineId, 42)
  assert.equal(discoveries.find((item) => item.name === "Gewürztraminer")?.ownedWineId, null)
})

test("le classement suit le plat : blanc pour la raclette, rouge pour la viande", () => {
  const candidates = [
    wine({ id: 1, name: "Rouge structuré", color: "red", appellation: "Fronsac", region: "Bordeaux" }),
    wine({ id: 2, name: "Blanc vif", color: "white", appellation: "Sancerre", region: "Loire" }),
  ]
  const raclette = findDishProfile("Raclette").profile
  const viande = findDishProfile("Viande rouge").profile
  assert.equal(rankPairingWines(candidates, raclette)[0]?.name, "Blanc vif")
  assert.equal(rankPairingWines(candidates, viande)[0]?.name, "Rouge structuré")
})

test("une fenêtre fermée ne peut pas être présentée comme un excellent accord", () => {
  const tooYoung = wine({
    id: 3,
    name: "Riesling prometteur",
    color: "white",
    appellation: "Sancerre",
    region: "Loire",
    grapes: "Riesling",
    drinkStatus: "too_young",
  })
  const ranked = rankPairingWines([tooYoung], findDishProfile("Raclette").profile)
  assert.ok(ranked[0]!.score >= 78)
  assert.equal(ranked[0]?.matchTier, "possible")
  assert.match(ranked[0]!.reason, /trop jeune/)
})
