/** Mots, familles et échelle de garde communs à l’Accueil, à Ma cave et à la fiche. */
export type DrinkStatus = "too_young" | "mature" | "soon" | "overdue"
export type WineFamily = "red" | "white" | "sparkling" | "rose" | "orange" | "other"

export const DRINK_STATUS_LABELS: Record<DrinkStatus, string> = {
  too_young: "Trop jeune",
  mature: "À maturité",
  soon: "À boire bientôt",
  overdue: "À boire vite",
}

export const FAMILY_ORDER: WineFamily[] = ["red", "white", "sparkling", "rose", "orange", "other"]

export const FAMILY_LABELS: Record<WineFamily, { one: string; many: string }> = {
  red: { one: "Rouge", many: "Rouges" },
  white: { one: "Blanc", many: "Blancs" },
  sparkling: { one: "Bulles", many: "Bulles" },
  rose: { one: "Rosé", many: "Rosés" },
  orange: { one: "Orange", many: "Oranges" },
  other: { one: "Autre", many: "Autres" },
}

/** Les effervescents forment leur propre famille, quelle que soit leur couleur. */
export function wineFamily(color?: string | null, wineType?: string | null): WineFamily {
  if (wineType === "sparkling" || wineType === "champagne") return "sparkling"
  return FAMILY_ORDER.find((family) => family === color) ?? "other"
}

export function drinkAdvice(status: DrinkStatus, from: number, to: number, year: number): string {
  if (status === "too_young") return `Encore trop jeune : à laisser vieillir jusqu’en ${from}.`
  if (status === "soon") return `Prêt à boire : à ouvrir d’ici ${to}.`
  if (status === "mature") return `Prêt à boire, et rien ne presse : il tient jusqu’en ${to}.`
  return year > to
    ? `Sa garde s’est terminée en ${to} : à ouvrir sans attendre.`
    : "C’est sa dernière année de garde : à ouvrir sans attendre."
}

/** Durée courte : « 45 min », « 1 h », « 1 h 15 ». */
export function shortDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const rest = minutes % 60
  return rest === 0 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 60)} h ${String(rest).padStart(2, "0")}`
}

export interface YearScale { min: number; max: number }

/**
 * Échelle d’années commune à une liste, pour que les barres se comparent.
 * Elle est bornée autour de l’année en cours : un vin de très longue garde ne
 * doit pas écraser les autres, sa barre touche simplement le bord.
 */
export function yearScale(wines: Array<{ drinkFromYear?: number | null; drinkToYear?: number | null }>, year: number): YearScale {
  const from = wines.flatMap((wine) => wine.drinkFromYear ?? [])
  const to = wines.flatMap((wine) => wine.drinkToYear ?? [])
  return {
    min: Math.max(year - 8, Math.min(year - 2, ...from)),
    max: Math.min(year + 15, Math.max(year + 4, ...to)) + 1,
  }
}

/** Position et largeur (en %) de la fenêtre de garde sur l’échelle. */
export function gaugeSpan(from: number, to: number, scale: YearScale) {
  const position = (year: number) => Math.max(0, Math.min(100, ((year - scale.min) / (scale.max - scale.min)) * 100))
  const left = Math.min(97, position(from))
  return { left, width: Math.max(3, position(to) - left) }
}

export function gaugePoint(year: number, scale: YearScale) {
  return Math.max(0, Math.min(100, ((year - scale.min) / (scale.max - scale.min)) * 100))
}
