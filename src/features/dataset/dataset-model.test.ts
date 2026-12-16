import assert from "node:assert/strict"
import test from "node:test"
import {
  clampBox,
  confirmDatasetSample,
  createDatasetSample,
  createDatasetSession,
  datasetCounts,
  datasetPatchPayload,
  datasetSampleFields,
  datasetSampleIdempotencyKey,
  datasetSessionIdempotencyKey,
  defaultBox,
  isValidDatasetEan,
  markDatasetSampleDeleted,
  mergeDatasetSamples,
  moveBox,
  normalizeDatasetEan,
  resizeBox,
  updateDatasetSampleFields,
  type DatasetSampleRecord,
  type ServerDatasetSample,
} from "./dataset-model.js"

const NOW = "2026-12-16T09:00:00.000Z"
const EAN = "4006381333931"

function sample(overrides: Partial<DatasetSampleRecord> = {}): DatasetSampleRecord {
  return {
    ...createDatasetSample({
      id: "sample-local-000001",
      sessionLocalId: "session-local-00001",
      kind: "label",
      now: NOW,
    }),
    ...overrides,
  }
}

test("crée une session locale et une clé d'idempotence stable", () => {
  const session = createDatasetSession({ storeLabel: "  Carrefour  ", notes: "Rayon rouge", localId: "session-local-00001", now: NOW })
  assert.equal(session.storeLabel, "Carrefour")
  assert.equal(session.serverId, null)
  assert.equal(session.status, "pending")
  assert.equal(datasetSessionIdempotencyKey(session), "dataset-session-session-local-00001")
  assert.ok(datasetSessionIdempotencyKey(session).length >= 16)
})

test("crée un échantillon unlabeled ou auto selon les champs et valide les EAN", () => {
  const empty = createDatasetSample({ sessionLocalId: "s1", kind: "shelf", now: NOW })
  assert.equal(empty.labelStatus, "unlabeled")
  const filled = createDatasetSample({
    sessionLocalId: "s1",
    kind: "label",
    ean: " 4 006381 333931 ",
    name: "  Cuvée  Test ",
    vintage: 2021,
    color: "RED",
    now: NOW,
  })
  assert.equal(filled.labelStatus, "auto")
  assert.equal(filled.ean, EAN)
  assert.equal(filled.name, "Cuvée Test")
  assert.ok(isValidDatasetEan(EAN))
  assert.equal(isValidDatasetEan("4006381333932"), false)
  assert.equal(normalizeDatasetEan("4006381333932"), null)
  assert.equal(normalizeDatasetEan("012345678905"), "0012345678905")
  const key = datasetSampleIdempotencyKey(filled)
  assert.ok(key.startsWith("dataset-sample-"))
  assert.ok(key.length >= 16 && key.length <= 128)
  assert.equal(key, datasetSampleIdempotencyKey(filled))
})

test("corrige, confirme et marque à supprimer sans perdre la photo", () => {
  const initial = sample({ ean: EAN, labelStatus: "auto" })
  const edited = updateDatasetSampleFields(initial, { name: "Nouveau nom", vintage: 2019, color: "WHITE", winery: "Domaine" })
  assert.equal(edited.name, "Nouveau nom")
  assert.equal(edited.vintage, 2019)
  assert.equal(edited.color, "WHITE")
  assert.equal(edited.labelStatus, "auto")
  assert.equal(edited.needsSync, false)

  const serverBacked = { ...edited, serverId: 42, status: "done" as const }
  const confirmed = confirmDatasetSample(serverBacked)
  assert.equal(confirmed.labelStatus, "confirmed")
  assert.equal(confirmed.needsSync, true)
  assert.equal(confirmed.serverId, 42)

  const deleted = markDatasetSampleDeleted(confirmed)
  assert.equal(deleted.deleted, true)
  assert.equal(deleted.needsSync, true)
})

test("prépare les champs multipart et le PATCH sans envoyer de userId", () => {
  const value = sample({
    kind: "shelf",
    ean: EAN,
    winery: "Domaine",
    vintage: 2020,
    color: "ROSE",
    boxes: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.4, label: "bottle", score: 0.8 }],
    quality: { width: 640, height: 480 },
  })
  const fields = datasetSampleFields(value, { autoLabel: true })
  assert.deepEqual(JSON.parse(fields.boxes!), value.boxes)
  assert.equal(fields.autoLabel, "true")
  assert.equal(fields.kind, "shelf")
  assert.equal(fields.vintage, "2020")
  assert.equal("id" in fields, false)
  const patch = datasetPatchPayload(value)
  assert.equal("userId" in patch, false)
  assert.equal(patch.labelStatus, value.labelStatus)
  assert.equal(patch.color, "ROSE")
})

test("fusionne file locale et échantillons serveur sans doublon", () => {
  const localDone: DatasetSampleRecord = {
    ...sample({ id: "local-done", serverId: 10, mediaAssetId: 5, status: "done", labelStatus: "confirmed" }),
    name: "Cuvée locale",
  }
  const localPending = sample({ id: "local-pending", status: "pending" })
  const remote: ServerDatasetSample[] = [{
    id: 10,
    sessionId: 1,
    mediaAssetId: 5,
    kind: "label",
    ean: EAN,
    winery: "Domaine serveur",
    name: "Cuvée serveur",
    appellation: "Margaux",
    vintage: 2020,
    color: "RED",
    boxes: [],
    labelStatus: "confirmed",
    quality: null,
    createdAt: NOW,
  }, {
    id: 11,
    sessionId: 1,
    mediaAssetId: 6,
    kind: "shelf",
    ean: null,
    winery: null,
    name: null,
    appellation: null,
    vintage: null,
    color: null,
    boxes: [],
    labelStatus: "unlabeled",
    quality: null,
    createdAt: NOW,
  }]
  const merged = mergeDatasetSamples([localDone, localPending], remote)
  assert.equal(merged.length, 3)
  assert.equal(merged.filter((entry) => entry.serverId === 10).length, 1)
  assert.equal(merged.some((entry) => entry.key === "remote-11"), true)
  const counts = datasetCounts([localDone, localPending], remote)
  assert.deepEqual(
    { total: counts.total, local: counts.local, pending: counts.pending, confirmed: counts.confirmed, auto: counts.auto, unlabeled: counts.unlabeled },
    { total: 3, local: 2, pending: 1, confirmed: 1, auto: 0, unlabeled: 2 },
  )
  const withDeleted = datasetCounts([localDone, { ...localPending, deleted: true }], remote)
  assert.equal(withDeleted.total, 2)
  assert.equal(withDeleted.local, 1)
})

test("géométrie des boîtes : bornes, déplacement et redimensionnement", () => {
  const box = { x: 0.2, y: 0.2, width: 0.3, height: 0.4, label: "bottle" }
  assert.deepEqual(moveBox(box, 0.9, -0.9), { x: 0.7, y: 0, width: 0.3, height: 0.4, label: "bottle" })
  const grown = resizeBox(box, 0.9, 0.9)
  assert.ok(Math.abs(grown.width - 0.8) < 1e-9)
  assert.ok(Math.abs(grown.height - 0.8) < 1e-9)
  const shrunk = resizeBox(box, -9, -9)
  assert.ok(shrunk.width >= 0.04 && shrunk.height >= 0.04)
  assert.deepEqual(clampBox({ x: -1, y: 2, width: 0, height: 0 }), { x: 0, y: 0.96, width: 0.04, height: 0.04 })
  assert.equal(defaultBox().label, "bottle")
})
