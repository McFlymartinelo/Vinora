import assert from "node:assert/strict"
import test from "node:test"
import {
  bufferToVector,
  cosineSimilarity,
  normalizeVector,
  rankVisualEmbeddings,
  rankVisualEmbeddingsWithQueries,
  readVisualThreshold,
  vectorToBuffer,
} from "./visual-index.js"

test("normalise un vecteur et calcule la similarité cosinus", () => {
  const left = normalizeVector([3, 4])
  assert.ok(Math.abs(left[0]! - 0.6) < 1e-6)
  assert.ok(Math.abs(left[1]! - 0.8) < 1e-6)
  assert.ok(Math.abs(cosineSimilarity(left, left) - 1) < 1e-6)
  assert.equal(cosineSimilarity(left, normalizeVector([-4, 3])), 0)
  assert.throws(() => normalizeVector([0, 0]), /Vecteur nul/)
  assert.throws(() => normalizeVector([1, Number.NaN]), /Vecteur invalide/)
})

test("encode et relit une empreinte en Float32 little-endian", () => {
  const vector = normalizeVector([0.25, -0.5, 0.75, 1])
  const buffer = vectorToBuffer(vector)
  assert.equal(buffer.length, 16)
  const decoded = bufferToVector(buffer)
  assert.equal(decoded.length, vector.length)
  for (let index = 0; index < vector.length; index += 1) {
    assert.ok(Math.abs(decoded[index]! - vector[index]!) < 1e-6)
  }
  assert.throws(() => bufferToVector(new Uint8Array([1, 2, 3])), /corrompue/)
})

test("classe les empreintes et ne garde que le meilleur score par vin", () => {
  const query = normalizeVector([1, 0, 0, 0])
  const rows = [
    { wineId: 1, dimensions: 4, embedding: vectorToBuffer(normalizeVector([0.5, 0.5, 0, 0])) },
    { wineId: 2, dimensions: 4, embedding: vectorToBuffer(normalizeVector([1, 0, 0, 0])) },
    { wineId: 1, dimensions: 4, embedding: vectorToBuffer(normalizeVector([1, 0.1, 0, 0])) },
    { wineId: 3, dimensions: 4, embedding: vectorToBuffer(normalizeVector([0, 1, 0, 0])) },
  ]
  const ranked = rankVisualEmbeddings(query, rows)
  assert.deepEqual(ranked.map((entry) => entry.row.wineId), [2, 1, 3])
  assert.ok(Math.abs(ranked[0]!.score - 1) < 1e-6)
  assert.ok(ranked[0]!.score > ranked[1]!.score)
  assert.ok(ranked[1]!.score > ranked[2]!.score)
})

test("plusieurs recadrages ne gardent que le meilleur score par vin", () => {
  const rows = [
    { wineId: 1, dimensions: 2, embedding: vectorToBuffer(normalizeVector([1, 0])) },
    { wineId: 2, dimensions: 2, embedding: vectorToBuffer(normalizeVector([0, 1])) },
  ]
  const ranked = rankVisualEmbeddingsWithQueries([
    normalizeVector([1, 0]),
    normalizeVector([0, 1]),
  ], rows)
  assert.deepEqual(ranked.map((entry) => entry.row.wineId), [1, 2])
  assert.ok(Math.abs(ranked[0]!.score - 1) < 1e-6)
  assert.ok(Math.abs(ranked[1]!.score - 1) < 1e-6)
})

test("lit le seuil de correspondance depuis l'environnement avec repli sûr", () => {
  const previous = process.env.VISUAL_MATCH_THRESHOLD
  try {
    delete process.env.VISUAL_MATCH_THRESHOLD
    assert.equal(readVisualThreshold(), 0.88)
    process.env.VISUAL_MATCH_THRESHOLD = "0.9"
    assert.equal(readVisualThreshold(), 0.9)
    process.env.VISUAL_MATCH_THRESHOLD = "n'importe quoi"
    assert.equal(readVisualThreshold(), 0.88)
  } finally {
    if (previous === undefined) delete process.env.VISUAL_MATCH_THRESHOLD
    else process.env.VISUAL_MATCH_THRESHOLD = previous
  }
})
