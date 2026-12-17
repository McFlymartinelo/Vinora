/* Référentiel des régions viticoles partagé entre l'API et l'application.
   Les vins gardent un texte libre dans `region` : le rattachement se fait par
   mots-clés, dans l'ordre du catalogue (le premier fragment trouvé gagne). */

export interface WineRegion {
  id: string
  label: string
  /** Fragments (sans accents, en minuscules) qui rattachent un texte libre à la région. */
  keywords: string[]
  /** Longitude / latitude du point utilisé sur la carte de France. */
  position: [number, number]
  /** Famille de couleur utilisée pour la médaille. */
  tone: "wine" | "clay" | "gold" | "olive" | "rose" | "orange"
}

// Ordre significatif : « Languedoc-Roussillon » est rattaché au Languedoc.
export const WINE_REGIONS: WineRegion[] = [
  { id: "bordeaux", label: "Bordeaux", keywords: ["bordeaux", "bordelais", "medoc", "saint-emilion", "pomerol", "sauternes", "graves"], position: [-0.6, 44.9], tone: "wine" },
  { id: "bourgogne", label: "Bourgogne", keywords: ["bourgogne", "burgundy", "chablis", "cote de nuits", "cote de beaune"], position: [4.8, 47], tone: "clay" },
  { id: "beaujolais", label: "Beaujolais", keywords: ["beaujolais", "morgon", "fleurie"], position: [4.5, 46.1], tone: "rose" },
  { id: "champagne", label: "Champagne", keywords: ["champagne"], position: [4, 49], tone: "gold" },
  { id: "alsace", label: "Alsace", keywords: ["alsace"], position: [7.35, 48.3], tone: "gold" },
  { id: "loire", label: "Loire", keywords: ["loire", "anjou", "touraine", "muscadet", "sancerre", "chinon", "vouvray"], position: [0.5, 47.4], tone: "olive" },
  { id: "rhone", label: "Vallée du Rhône", keywords: ["rhone", "chateauneuf", "cote-rotie", "hermitage"], position: [4.8, 44.4], tone: "wine" },
  { id: "provence", label: "Provence", keywords: ["provence", "bandol", "cassis", "bellet"], position: [6.1, 43.55], tone: "rose" },
  { id: "languedoc", label: "Languedoc", keywords: ["languedoc", "minervois", "corbieres", "faugeres", "pic saint-loup"], position: [3.25, 43.5], tone: "wine" },
  { id: "roussillon", label: "Roussillon", keywords: ["roussillon", "banyuls", "maury"], position: [2.7, 42.65], tone: "clay" },
  { id: "sud-ouest", label: "Sud-Ouest", keywords: ["sud-ouest", "sud ouest", "bergerac", "cahors", "gascogne", "madiran", "jurancon", "gaillac", "fronton"], position: [0.8, 43.9], tone: "orange" },
  { id: "jura", label: "Jura", keywords: ["jura", "chateau-chalon", "vin jaune"], position: [5.75, 46.7], tone: "gold" },
  { id: "savoie", label: "Savoie", keywords: ["savoie", "bugey"], position: [6.1, 45.55], tone: "olive" },
  { id: "charentes", label: "Cognac / Charentes", keywords: ["cognac", "charente"], position: [-0.3, 45.7], tone: "gold" },
  { id: "corse", label: "Corse", keywords: ["corse", "corsica", "patrimonio", "ajaccio"], position: [9.05, 42.2], tone: "orange" },
]

/** Nombre de bouteilles nécessaire pour chaque niveau de médaille. */
export const BADGE_TIERS = [
  { level: 1, bottles: 1, label: "Éclaireur", material: "Bronze" },
  { level: 2, bottles: 3, label: "Connaisseur", material: "Argent" },
  { level: 3, bottles: 6, label: "Gardien", material: "Or" },
] as const

export type BadgeTier = 0 | 1 | 2 | 3

export interface CollectionBadge {
  id: string
  label: string
  required: number
}

/** Badges de collection, débloqués selon le nombre de régions explorées. */
export const COLLECTION_BADGES: CollectionBadge[] = [
  { id: "first-vignoble", label: "Premier vignoble", required: 1 },
  { id: "explorateur", label: "Explorateur", required: 5 },
  { id: "grand-tour", label: "Grand tour", required: 10 },
  { id: "tour-de-france", label: "Tour de France", required: 15 },
]

export function normalizeRegionText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim()
}

/** Rattache une région libre (ex. « Médoc Grand vin ») au catalogue. */
export function matchWineRegion(region: string | null | undefined): WineRegion | null {
  if (!region) return null
  const text = normalizeRegionText(region)
  return WINE_REGIONS.find((candidate) => candidate.keywords.some((keyword) => text.includes(keyword))) ?? null
}

/** 0 = verrouillé, 1 = bronze, 2 = argent, 3 = or. */
export function regionBadgeTier(bottles: number): BadgeTier {
  if (bottles >= BADGE_TIERS[2].bottles) return 3
  if (bottles >= BADGE_TIERS[1].bottles) return 2
  if (bottles >= BADGE_TIERS[0].bottles) return 1
  return 0
}
