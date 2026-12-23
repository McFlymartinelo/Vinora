/**
 * Lecteur EAN-13 / UPC-A / EAN-8 sur image, sans dépendance au navigateur.
 *
 * Il sert quand `BarcodeDetector` n’existe pas (iPhone, Firefox) : le lecteur de
 * html5-qrcode échoue dès que l’étiquette est entourée d’un fond sombre. On
 * parcourt des lignes et des colonnes, et un code n’est accepté que s’il est lu
 * à l’identique sur plusieurs d’entre elles avec une clé de contrôle juste.
 */
export interface PixelImage { data: Uint8ClampedArray; width: number; height: number }

const LINES = 44
const MIN_CONTRAST = 36
/** Largeurs des 4 barres de chaque chiffre (code L ; le code G est son miroir). */
const L_WIDTHS = ["3211", "2221", "2122", "1411", "1132", "1231", "1114", "1312", "1213", "3112"].map((text) => [...text].map(Number))
const G_WIDTHS = L_WIDTHS.map((widths) => [...widths].reverse())
const FIRST_DIGIT = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"]

export function hasValidCheckDigit(gtin: string): boolean {
  const digits = [...gtin].map(Number)
  const check = digits.pop()
  const sum = digits.reverse().reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === check
}

export function decodeEan(image: PixelImage): string | null {
  const votes = new Map<string, number>()
  for (let index = 1; index < LINES; index += 1) {
    for (const horizontal of [true, false]) {
      const code = decodeLine(readLine(image, horizontal, index / LINES))
      if (!code) continue
      const count = (votes.get(code) ?? 0) + 1
      // Un EAN-8 est court : il faut davantage de lectures pour écarter une coïncidence.
      if (count >= (code.length === 8 ? 4 : 2)) return code
      votes.set(code, count)
    }
  }
  return null
}

function readLine({ data, width, height }: PixelImage, horizontal: boolean, ratio: number): Float32Array {
  const length = horizontal ? width : height
  const offset = Math.floor((horizontal ? height : width) * ratio)
  const line = new Float32Array(length)
  for (let index = 0; index < length; index += 1) {
    const pixel = (horizontal ? offset * width + index : index * width + offset) * 4
    line[index] = data[pixel]! * 0.299 + data[pixel + 1]! * 0.587 + data[pixel + 2]! * 0.114
  }
  return line
}

export function decodeLine(line: Float32Array): string | null {
  const { widths, firstDark } = toRuns(line)
  return decodeRuns(widths, firstDark)
    ?? decodeRuns([...widths].reverse(), firstDark === (widths.length % 2 === 1))
}

/** Largeurs successives des zones sombres et claires, au sous-pixel près. */
function toRuns(line: Float32Array): { widths: number[]; firstDark: boolean } {
  const reach = Math.max(10, Math.round(line.length / 28))
  const widths: number[] = []
  let dark = false
  let firstDark = false
  let start = 0
  for (let index = 0; index < line.length; index += 1) {
    let low = 255
    let high = 0
    for (let near = Math.max(0, index - reach); near <= Math.min(line.length - 1, index + reach); near += 1) {
      if (line[near]! < low) low = line[near]!
      if (line[near]! > high) high = line[near]!
    }
    const middle = (low + high) / 2
    const value = line[index]!
    // Zone unie : ni barre ni espace, on garde l’état courant.
    if (high - low < MIN_CONTRAST) continue
    const next = value < middle
    if (next === dark) continue
    const before = index > 0 ? line[index - 1]! : value
    const step = Math.abs(value - before) > 1 ? Math.min(1, Math.max(0, (middle - before) / (value - before))) : 0.5
    const edge = index === 0 ? 0 : index - 1 + step
    if (edge > 0) widths.push(edge - start)
    else firstDark = next
    start = edge
    dark = next
  }
  widths.push(line.length - start)
  return { widths, firstDark }
}

function decodeRuns(runs: number[], firstDark: boolean): string | null {
  for (let index = firstDark ? 0 : 1; index + 43 <= runs.length; index += 2) {
    const code = decodeAt(runs, index, 6) ?? decodeAt(runs, index, 4)
    if (code) return code
  }
  return null
}

function decodeAt(runs: number[], start: number, perSide: 6 | 4): string | null {
  const count = perSide * 8 + 11
  if (start + count > runs.length) return null
  let total = 0
  for (let index = 0; index < count; index += 1) total += runs[start + index]!
  const unit = total / (perSide * 14 + 11)
  if (unit < 0.9) return null
  const middle = start + 3 + perSide * 4
  const guards = [start, start + 1, start + 2, middle, middle + 1, middle + 2, middle + 3, middle + 4, start + count - 3, start + count - 2, start + count - 1]
  if (guards.some((index) => Math.abs(runs[index]! / unit - 1) > 0.65)) return null

  let digits = ""
  let parity = ""
  for (let position = 0; position < perSide * 2; position += 1) {
    const left = position < perSide
    const at = (left ? start + 3 : middle + 5 - perSide * 4) + position * 4
    const found = readDigit(runs, at, unit, left && perSide === 6)
    if (!found) return null
    digits += found.digit
    if (left) parity += found.set
  }
  if (perSide === 6) {
    const first = FIRST_DIGIT.indexOf(parity)
    if (first < 0) return null
    digits = `${first}${digits}`
  }
  return hasValidCheckDigit(digits) ? digits : null
}

function readDigit(runs: number[], at: number, unit: number, allowG: boolean): { digit: number; set: "L" | "G" } | null {
  const width = runs[at]! + runs[at + 1]! + runs[at + 2]! + runs[at + 3]!
  if (Math.abs(width / unit - 7) > 1.4) return null
  let best = { digit: -1, set: "L" as "L" | "G", error: Infinity }
  let second = Infinity
  for (const [set, table] of [["L", L_WIDTHS], ["G", G_WIDTHS]] as const) {
    if (set === "G" && !allowG) continue
    table.forEach((expected, digit) => {
      let error = 0
      for (let index = 0; index < 4; index += 1) error += Math.abs((runs[at + index]! / width) * 7 - expected[index]!)
      if (error < best.error) { second = best.error; best = { digit, set, error } } else if (error < second) second = error
    })
  }
  return best.error < 1.7 && second - best.error > 0.15 ? { digit: best.digit, set: best.set } : null
}
