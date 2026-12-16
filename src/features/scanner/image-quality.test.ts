import assert from "node:assert/strict"
import test from "node:test"
import { evaluateImageQuality } from "./image-quality.js"

function solid(width: number, height: number, r: number, g: number, b: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let index = 0; index < width * height; index += 1) {
    data[index * 4] = r
    data[index * 4 + 1] = g
    data[index * 4 + 2] = b
    data[index * 4 + 3] = 255
  }
  return data
}

function checkerboard(width: number, height: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = (x + y) % 2 === 0 ? 235 : 20
      const offset = (y * width + x) * 4
      data[offset] = value
      data[offset + 1] = value
      data[offset + 2] = value
      data[offset + 3] = 255
    }
  }
  return data
}

test("refuse une image trop petite", () => {
  const result = evaluateImageQuality({ width: 120, height: 90, data: checkerboard(120, 90) })
  assert.equal(result.level, "reject")
  assert.equal(result.acceptable, false)
  assert.ok(result.errors.some((message) => /Résolution insuffisante/.test(message)))
})

test("avertit sur une image floue ou uniforme", () => {
  const result = evaluateImageQuality({ width: 640, height: 480, data: solid(640, 480, 128, 128, 128) })
  assert.equal(result.level, "warn")
  assert.equal(result.acceptable, true)
  assert.ok(result.warnings.some((message) => /floue|contraste/i.test(message)))
  assert.equal(result.metrics.laplacianVariance, 0)
})

test("accepte une image nette et correctement exposée", () => {
  const result = evaluateImageQuality({ width: 640, height: 480, data: checkerboard(640, 480) })
  assert.equal(result.level, "ok")
  assert.equal(result.acceptable, true)
  assert.ok(result.metrics.laplacianVariance > 35)
  assert.ok(result.metrics.score >= 80)
})

test("rejette une image noire ou blanche et signale les reflets", () => {
  const black = evaluateImageQuality({ width: 640, height: 480, data: solid(640, 480, 0, 0, 0) })
  assert.equal(black.level, "reject")
  assert.ok(black.errors.some((message) => /sombre/i.test(message)))

  const white = evaluateImageQuality({ width: 640, height: 480, data: solid(640, 480, 255, 255, 255) })
  assert.equal(white.level, "reject")
  assert.ok(white.errors.some((message) => /surexposée/i.test(message)))

  // Image nette mais avec une grande zone blanche saturée (reflet).
  const bright = checkerboard(640, 480)
  for (let y = 0; y < 200; y += 1) {
    for (let x = 0; x < 640; x += 1) {
      const offset = (y * 640 + x) * 4
      bright[offset] = 255
      bright[offset + 1] = 255
      bright[offset + 2] = 255
    }
  }
  const glare = evaluateImageQuality({ width: 640, height: 480, data: bright })
  assert.ok(glare.warnings.some((message) => /reflets/i.test(message)))
  assert.ok(glare.metrics.glareRatio > 0.08)
})

test("refuse un tampon incomplet", () => {
  assert.throws(() => evaluateImageQuality({ width: 10, height: 10, data: new Uint8Array(4) }), /incomplet/)
})
