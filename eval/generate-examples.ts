/**
 * Régénère les mini-jeux d'exemple de eval/ (images synthétiques + manifestes).
 * Utile pour vérifier les scripts sans données réelles.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import sharp from "sharp"

const IDENTIFY_SAMPLES = [
  { id: "sample-01", winery: "Château Margaux", name: "Grand Vin", appellation: "Margaux", vintage: 2019, color: "RED", ean: "4006381333931", hue: 345 },
  { id: "sample-02", winery: "Domaine de la Romanée-Conti", name: "Échézeaux", appellation: "Échezeaux", vintage: 2018, color: "RED", ean: "4006381333948", hue: 12 },
  { id: "sample-03", winery: "Domaine Leflaive", name: "Puligny-Montrachet", appellation: "Puligny-Montrachet", vintage: 2020, color: "WHITE", ean: null, hue: 48 },
  { id: "sample-04", winery: "Maison Louis Roederer", name: "Cristal", appellation: "Champagne", vintage: 2014, color: "SPARKLING", ean: "4006381333955", hue: 190 },
  { id: "sample-05", winery: "Domaine Ott", name: "Clos Mireille", appellation: "Côtes de Provence", vintage: 2023, color: "ROSE", ean: null, hue: 8 },
  { id: "sample-06", winery: "Château d’Yquem", name: "Premier Cru Supérieur", appellation: "Sauternes", vintage: 2015, color: "SWEET", ean: "4006381333962", hue: 42 },
  { id: "sample-07", winery: "Domaine Huet", name: "Le Haut-Lieu", appellation: "Vouvray", vintage: 2021, color: "WHITE", ean: null, hue: 58 },
  { id: "sample-08", winery: "Domaine Tempier", name: "La Migoua", appellation: "Bandol", vintage: 2020, color: "RED", ean: "4006381333979", hue: 330 },
] as const

const VISUAL_WINES = [
  { id: "wine-a", background: "#5b1024", band: "#e7d8b8", accent: "#b58c45" },
  { id: "wine-b", background: "#12324a", band: "#d9e8ef", accent: "#7ba7c2" },
  { id: "wine-c", background: "#e9dfc8", band: "#4c2d1f", accent: "#a25c38" },
  { id: "wine-d", background: "#1f3b2b", band: "#f0e4b9", accent: "#8fa66a" },
] as const

function labelSvg(width: number, height: number, title: string, subtitle: string, hue: number): Buffer {
  const background = `hsl(${hue} 38% 24%)`
  const band = `hsl(${hue} 32% 88%)`
  const accent = `hsl(${hue} 55% 58%)`
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="${background}"/>
    <rect x="${width * 0.16}" y="${height * 0.18}" width="${width * 0.68}" height="${height * 0.64}" rx="16" fill="${band}"/>
    <rect x="${width * 0.22}" y="${height * 0.26}" width="${width * 0.56}" height="10" fill="${accent}"/>
    <text x="50%" y="46%" text-anchor="middle" font-family="Georgia, serif" font-size="${Math.round(width * 0.065)}" fill="#24150f">${title}</text>
    <text x="50%" y="58%" text-anchor="middle" font-family="Georgia, serif" font-size="${Math.round(width * 0.045)}" fill="#5a4034">${subtitle}</text>
    <rect x="${width * 0.28}" y="${height * 0.68}" width="${width * 0.44}" height="6" fill="${accent}"/>
  </svg>`)
}

function visualSvg(wine: typeof VISUAL_WINES[number], variant = ""): Buffer {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="420">
    <rect width="320" height="420" fill="${wine.background}"/>
    <rect x="58" y="80" width="204" height="260" rx="18" fill="${wine.band}"/>
    <rect x="84" y="116" width="152" height="18" fill="${wine.accent}"/>
    <rect x="84" y="160" width="${variant === "alt" ? 104 : 152}" height="10" fill="#2a1a14"/>
    <rect x="84" y="188" width="${variant === "alt" ? 132 : 118}" height="10" fill="#2a1a14"/>
    <circle cx="160" cy="266" r="${variant === "alt" ? 34 : 40}" fill="${wine.accent}"/>
    <rect x="84" y="318" width="152" height="6" fill="${wine.accent}"/>
  </svg>`)
}

async function main() {
  const identifyDir = resolve("eval/example")
  mkdirSync(resolve(identifyDir, "images"), { recursive: true })
  const manifestLines: string[] = []
  for (const sample of IDENTIFY_SAMPLES) {
    const buffer = await sharp({
      create: { width: 320, height: 420, channels: 3, background: `hsl(${sample.hue} 35% 25%)` },
    })
      .composite([{ input: labelSvg(320, 420, sample.winery.split(" ").slice(0, 2).join(" "), sample.name, sample.hue) }])
      .png()
      .toBuffer()
    writeFileSync(resolve(identifyDir, "images", `${sample.id}.png`), buffer)
    manifestLines.push(JSON.stringify({
      imagePath: `images/${sample.id}.png`,
      ean: sample.ean,
      winery: sample.winery,
      name: sample.name,
      appellation: sample.appellation,
      vintage: sample.vintage,
      color: sample.color,
      boxes: [{ x: 0.16, y: 0.18, width: 0.68, height: 0.64, label: "label" }],
      split: sample.id === "sample-08" ? "test" : "val",
    }))
  }
  writeFileSync(resolve(identifyDir, "manifest.jsonl"), `${manifestLines.join("\n")}\n`)

  const visualDir = resolve("eval/visual-example")
  mkdirSync(resolve(visualDir, "images"), { recursive: true })
  for (const wine of VISUAL_WINES) {
    writeFileSync(resolve(visualDir, "images", `${wine.id}.png`), await sharp(visualSvg(wine)).png().toBuffer())
    writeFileSync(resolve(visualDir, "images", `${wine.id}-query.png`), await sharp(visualSvg(wine, "alt")).png().toBuffer())
  }
  const pairLines: string[] = []
  for (const wine of VISUAL_WINES) {
    for (const reference of VISUAL_WINES) {
      pairLines.push(JSON.stringify({
        queryId: `query-${wine.id}`,
        query: `images/${wine.id}-query.png`,
        referenceId: reference.id,
        reference: `images/${reference.id}.png`,
        same: wine.id === reference.id,
      }))
    }
  }
  writeFileSync(resolve(visualDir, "pairs.jsonl"), `${pairLines.join("\n")}\n`)
  console.log("Exemples générés dans eval/example et eval/visual-example.")
}

await main()
