import assert from "node:assert/strict"
import test from "node:test"
import { buildCelebrations, replayRegion, type PendingRegion } from "./celebration-model"

const region = (id: string, bottles: number, previousTier: 0 | 1 | 2, tier: 1 | 2 | 3): PendingRegion =>
  ({ id, label: id, tone: "wine", position: [0, 45], bottles, previousTier, tier })

test("rien à annoncer sans badge en attente", () => {
  assert.deepEqual(buildCelebrations({ unlockedCount: 4, regions: [], collections: [] }), [])
})

test("choisit la carte, le bandeau ou le plein écran selon le badge", () => {
  const queue = buildCelebrations({
    unlockedCount: 5,
    regions: [region("jura", 1, 0, 1), region("loire", 3, 1, 2)],
    collections: [{ id: "explorateur", label: "Explorateur", required: 5 }],
  })
  assert.deepEqual(queue.map((item) => item.kind), ["tier", "regions", "collection"])
  assert.equal(queue[0].next, "Encore 3 bouteilles pour l’or")
  assert.equal(queue[1].next, "Encore 2 bouteilles pour l’argent")
  assert.equal(queue[2].next, "Encore 5 régions pour « Grand tour »")
})

test("regroupe plusieurs régions découvertes d'un coup sur une seule carte", () => {
  const queue = buildCelebrations({
    unlockedCount: 2,
    regions: [region("jura", 1, 0, 1), region("loire", 6, 0, 3)],
    collections: [],
  })
  assert.equal(queue.length, 1)
  assert.equal(queue[0].title, "2 nouvelles régions")
  assert.deepEqual(queue[0].seen, [{ id: "region:jura", tier: 1 }, { id: "region:loire", tier: 3 }])
})

test("annonce le niveau maximum au passage or", () => {
  const [gold] = buildCelebrations({ unlockedCount: 1, regions: [region("loire", 7, 2, 3)], collections: [] })
  assert.equal(gold.next, "Niveau maximum atteint")
  assert.equal(gold.kind === "tier" && gold.progress.to, 1)
})

test("revoit la découverte puis le niveau actuel d'une région", () => {
  const bronze = replayRegion(region("jura", 2, 0, 1), 4)
  assert.deepEqual(bronze.map((item) => item.kind), ["regions"])
  assert.equal(bronze[0].next, "Encore 1 bouteille pour l’argent")

  const [discovery, gold] = replayRegion(region("loire", 7, 0, 3), 4)
  assert.equal(discovery.kind === "regions" && discovery.regions[0].tier, 1)
  assert.equal(discovery.next, "Depuis : Gardien, badge or")
  assert.equal(gold.kind === "tier" && gold.region.previousTier, 2)
  assert.equal(gold.text, "Tu passes Gardien, badge or")
})
