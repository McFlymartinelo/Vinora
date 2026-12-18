export const SPIRIT_CATEGORIES = ["whisky", "rhum", "cognac", "gin", "liqueur", "other"] as const

export type SpiritCategory = (typeof SPIRIT_CATEGORIES)[number]

export const SPIRIT_CATEGORY_LABELS: Record<SpiritCategory, string> = {
  whisky: "Whisky",
  rhum: "Rhum",
  cognac: "Cognac",
  gin: "Gin",
  liqueur: "Liqueur",
  other: "Autre",
}

export const SPIRIT_TASTING_MOMENTS = ["Digestif", "Café", "Cigare", "Cocktail", "Dessert", "Entre amis"] as const

/** Degré alcoolique stocké en dixièmes de pourcent (43 % = 430). */
export function formatAbvPercent(abvTenths: number | null | undefined): string {
  if (abvTenths == null) return "—"
  const value = abvTenths % 10 === 0 ? String(abvTenths / 10) : (abvTenths / 10).toFixed(1).replace(".", ",")
  return `${value} %`
}

/** Libellé de famille sans répéter la catégorie (« Whisky · Single malt », « Rhum agricole vieux »). */
export function spiritFamilyLabel(category: SpiritCategory, spiritType: string | null | undefined): string {
  const label = SPIRIT_CATEGORY_LABELS[category]
  const type = spiritType?.trim()
  if (!type) return label
  return type.toLowerCase().includes(label.toLowerCase()) ? type : `${label} · ${type}`
}

/** Ligne lisible pour l'origine d'un cadeau (« Offert par Camille · Anniversaire »). */
export function giftOriginLine(
  giftFrom: string | null | undefined,
  giftOccasion: string | null | undefined,
): string | null {
  const from = giftFrom?.trim()
  const occasion = giftOccasion?.trim()
  if (from && occasion) return `Offert par ${from} · ${occasion}`
  if (from) return `Offert par ${from}`
  if (occasion) return occasion
  return null
}
