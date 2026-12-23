import assert from "node:assert/strict"
import test from "node:test"
import { normalizeGtin } from "./barcode-reader"

test("normalise les codes et écarte ceux dont la clé de contrôle est fausse", () => {
  assert.equal(normalizeGtin("3017620422003"), "3017620422003")
  assert.equal(normalizeGtin("3017620422004"), null)
  assert.equal(normalizeGtin("036000291452"), "0036000291452")
  assert.equal(normalizeGtin("03017620422003"), "3017620422003")
  assert.equal(normalizeGtin("96385074"), "96385074")
  assert.equal(normalizeGtin("123"), null)
})
