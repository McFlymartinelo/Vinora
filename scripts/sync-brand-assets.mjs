import { cpSync, mkdirSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

// Source de vérité : kit d'identité visuelle VINORA v1.0 versionné dans docs/brand.
// Les logos et icônes servis par l'app en sont une copie exacte.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const kit = resolve(root, "docs/brand/vinora-brand-kit")

const targets = [
  ["01-logos", "public/logos"],
  ["02-icons", "public/icons"],
]

for (const [from, to] of targets) {
  mkdirSync(resolve(root, to), { recursive: true })
  cpSync(resolve(kit, from), resolve(root, to), { recursive: true, force: true })
}

console.log("Logos et icônes VINORA synchronisés depuis docs/brand/vinora-brand-kit")
