import assert from "node:assert/strict"
import test from "node:test"
import { bottleInsideFrame, type BottleBox, type FrameRect } from "./bottle-frame.js"

const FRAME: FrameRect = { x: 0.28, y: 0.1, width: 0.44, height: 0.8 }

function box(overrides: Partial<BottleBox> = {}): BottleBox {
  return { x: 380, y: 80, width: 160, height: 480, score: 0.8, ...overrides }
}

test("déclenche pour une bouteille centrée et assez grande", () => {
  assert.equal(bottleInsideFrame(box(), FRAME, 960, 640), true)
})

test("accepte une bouteille qui remplit l’image quand on vise l’étiquette de près", () => {
  const close = box({ x: 200, y: 0, width: 560, height: 640 })
  const full: FrameRect = { x: 0, y: 0, width: 1, height: 1 }
  assert.equal(bottleInsideFrame(close, full, 800, 640), false)
  assert.equal(bottleInsideFrame(close, full, 800, 640, { width: 0.9, height: 1 }), true)
})

test("ignore une bouteille hors cadre ou trop petite", () => {
  assert.equal(bottleInsideFrame(box({ x: 0 }), FRAME, 960, 640), false)
  assert.equal(bottleInsideFrame(box({ y: -400 }), FRAME, 960, 640), false)
  assert.equal(bottleInsideFrame(box({ height: 100 }), FRAME, 960, 640), false)
  assert.equal(bottleInsideFrame(box({ score: 0.2 }), FRAME, 960, 640), false)
})
