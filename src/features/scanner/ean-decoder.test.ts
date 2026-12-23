import assert from "node:assert/strict"
import test from "node:test"
import { decodeEan, type PixelImage } from "./ean-decoder"

const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"]
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"]
const invert = (bits: string) => [...bits].map((bit) => bit === "0" ? "1" : "0").join("")

function bits(code: string): string {
  const digits = [...code].map(Number)
  if (code.length === 8) return `101${digits.slice(0, 4).map((d) => L[d]).join("")}01010${digits.slice(4).map((d) => invert(L[d]!)).join("")}101`
  const left = digits.slice(1, 7).map((d, i) => PARITY[digits[0]!]![i] === "L" ? L[d]! : [...invert(L[d]!)].reverse().join("")).join("")
  return `101${left}01010${digits.slice(7).map((d) => invert(L[d]!)).join("")}101`
}

function draw(code: string, options: { unit?: number; background?: number; vertical?: boolean; flip?: boolean; blur?: number; noise?: number } = {}): PixelImage {
  const { unit = 3, background = 90, vertical = false, flip = false, blur = 0, noise = 0 } = options
  const width = 520
  const height = 520
  const pattern = flip ? [...bits(code)].reverse().join("") : bits(code)
  const span = pattern.length * unit
  const from = (width - span) / 2
  const sample = (x: number, y: number) => {
    if (Math.abs(y - 260) > 70 || x < from - 8 * unit || x > from + span + 8 * unit) return background
    const at = Math.floor((x - from) / unit)
    return at >= 0 && at < pattern.length && pattern[at] === "1" ? 35 : 225
  }
  let seed = 7
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5 }
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const [u, v] = vertical ? [y, x] : [x, y]
    let value = 0
    for (let k = -blur; k <= blur; k += 1) value += sample(u + k, v)
    data.fill(value / (2 * blur + 1) + random() * noise, (y * width + x) * 4, (y * width + x) * 4 + 3)
  }
  return { data, width, height }
}

test("lit un EAN-13 quel que soit le fond autour de l’étiquette", () => {
  for (const background of [0, 90, 150, 235]) assert.equal(decodeEan(draw("3017620422003", { background })), "3017620422003", `fond ${background}`)
})

test("lit à la verticale, à l’envers, flou et bruité, et à petite taille", () => {
  assert.equal(decodeEan(draw("3017620422003", { vertical: true })), "3017620422003")
  assert.equal(decodeEan(draw("3017620422003", { flip: true })), "3017620422003")
  assert.equal(decodeEan(draw("4006381333931", { blur: 1, noise: 24 })), "4006381333931")
  assert.equal(decodeEan(draw("9780201379624", { unit: 2.3 })), "9780201379624")
})

test("lit les UPC-A et les EAN-8", () => {
  assert.equal(decodeEan(draw("0036000291452")), "0036000291452")
  assert.equal(decodeEan(draw("96385074")), "96385074")
})

test("ne lit rien d’autre : clé fausse, rayures, bruit", () => {
  assert.equal(decodeEan(draw("3017620422004")), null)
  const stripes = draw("3017620422003")
  for (let i = 0; i < stripes.data.length; i += 4) stripes.data.fill(Math.floor((i / 4 % stripes.width) / 4) % 2 ? 220 : 40, i, i + 3)
  assert.equal(decodeEan(stripes), null)
  let seed = 3
  for (let round = 0; round < 12; round += 1) {
    const noisy = draw("3017620422003")
    for (let i = 0; i < noisy.data.length; i += 1) { seed = (seed * 48271) % 2147483647; noisy.data[i] = seed % 256 }
    assert.equal(decodeEan(noisy), null)
  }
})
