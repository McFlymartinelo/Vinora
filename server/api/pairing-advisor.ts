/**
 * Conseiller d'accords mets-vins déterministe et local.
 *
 * Le contexte saisi par l'utilisateur est traité comme une simple donnée de
 * recherche : aucune instruction n'est interprétée, aucun texte personnel
 * n'est envoyé à un service tiers. Les profils de plats et les vins à
 * découvrir sont des règles éditoriales figées dans ce module.
 */

export type DrinkStatus = "too_young" | "mature" | "soon" | "overdue"
export type MatchTier = "excellent" | "good" | "possible"

export interface PairingWine {
  id: number
  name: string
  domaine: string | null
  appellation: string | null
  region: string | null
  color: string
  wineType: string
  vintageYear: number | null
  quantityAvailable: number
  grapes: string | null
  ratingTenths: number | null
  drinkStatus: DrinkStatus
}

export type OwnedWine = Pick<PairingWine, "id" | "name" | "appellation" | "region" | "domaine" | "grapes">

export interface PairingExample {
  name: string
  origin: string
  reason: string
}

export interface DishProfile {
  id: string
  keywords: string[]
  title: string
  explanation: string
  tags: string[]
  examples: PairingExample[]
  colorScores: Record<string, number>
  typeScores: Record<string, number>
  originWeights: Array<[term: string, weight: number]>
  fit: Record<MatchTier, string>
}

export interface IdealPairing {
  dish: string
  title: string
  explanation: string
  tags: string[]
  /** False quand le plat saisi ne correspond à aucun profil connu. */
  matched: boolean
}

export interface WineDiscovery extends PairingExample {
  /** Renseigné quand une bouteille équivalente est déjà dans la cave. */
  ownedWineId: number | null
}

export interface RankedWine {
  id: number
  name: string
  domaine: string | null
  appellation: string | null
  region: string | null
  color: string
  wineType: string
  vintageYear: number | null
  quantityAvailable: number
  drinkStatus: DrinkStatus
  score: number
  matchTier: MatchTier
  reason: string
}

const DISH_PROFILES: DishProfile[] = [
  {
    id: "raclette",
    keywords: ["raclette", "racle", "fromage fondu"],
    title: "un blanc sec et aromatique",
    explanation: "L’acidité tranche le gras du fromage fondu, tandis que les notes fruitées et épicées répondent à son goût prononcé. Un Riesling ou un Gewürztraminer s’accorderait le mieux.",
    tags: ["Riesling", "Gewürztraminer", "Sylvaner"],
    examples: [
      { name: "Riesling d’Alsace", origin: "Alsace · blanc sec", reason: "Acide et citronné, il coupe le gras avec netteté." },
      { name: "Gewürztraminer", origin: "Alsace · blanc aromatique", reason: "Ses notes de litchi et d’épices enveloppent le fromage." },
      { name: "Sylvaner", origin: "Alsace · blanc sec", reason: "Léger et croquant, il reste discret face au plat." },
      { name: "Sancerre blanc", origin: "Loire · blanc minéral", reason: "Minéralité et fraîcheur équilibrent le sel." },
    ],
    colorScores: { white: 55, rose: 25, orange: 30, red: 18, other: 10 },
    typeScores: { sparkling: 6, champagne: 4, sweet: -10, fortified: -8 },
    originWeights: [
      ["riesling", 18], ["gewurz", 16], ["sylvaner", 14], ["sancerre", 12],
      ["loire", 10], ["alsace", 10], ["mâcon", 8], ["bourgogne", 5],
      ["chinon", 3], ["rhône", -4], ["fronsac", -7], ["saint-émilion", -7],
      ["cabernet", -4], ["syrah", -4],
    ],
    fit: {
      excellent: "Blanc sec et vif : il joue le même rôle que le Riesling idéal.",
      good: "Un blanc plus doux : l’accord reste frais, mais moins tranchant.",
      possible: "Rouge structuré : correct, mais il ne coupe pas le gras comme le blanc idéal.",
    },
  },
  {
    id: "fondue",
    keywords: ["fondue"],
    title: "un blanc sec et vif, ou un rouge léger",
    explanation: "Un Fendant du Valais ou un blanc de Savoie soutient le fromage fondu sans l’écraser. Un rouge léger de Loire fonctionne aussi.",
    tags: ["Fendant", "Blanc de Savoie", "Chinon"],
    examples: [
      { name: "Fendant du Valais", origin: "Suisse · blanc sec", reason: "L’accord historique de la fondue, sec et minéral." },
      { name: "Apremont", origin: "Savoie · blanc sec", reason: "Croquant et désaltérant, parfait sur le fromage fondu." },
      { name: "Chinon rouge", origin: "Loire · rouge léger", reason: "Peu tannique, il ne domine pas le fromage." },
      { name: "Crémant de Savoie", origin: "Savoie · bulles", reason: "Les bulles rafraîchissent le palais entre chaque bouchée." },
    ],
    colorScores: { white: 55, rose: 30, orange: 26, red: 26, other: 10 },
    typeScores: { sparkling: 6, champagne: 2, sweet: -8, fortified: -8 },
    originWeights: [
      ["savoie", 14], ["fendant", 14], ["chinon", 12], ["loire", 9],
      ["sancerre", 8], ["mâcon", 6], ["rhône", -3], ["fronsac", -6], ["saint-émilion", -6],
    ],
    fit: {
      excellent: "Blanc vif et minéral : très proche de l’accord savoyard.",
      good: "Blanc souple ou pétillant : fraîcheur agréable sur le fromage.",
      possible: "Rouge structuré : possible, mais plus lourd que l’idéal.",
    },
  },
  {
    id: "plateau",
    keywords: ["plateau", "fromage", "cheese"],
    title: "un blanc sec pour les fromages frais, un rouge souple pour les affinés",
    explanation: "Sur un plateau, la polyvalence prime : un blanc sec et minéral pour les fromages frais et de chèvre, un rouge peu tannique pour les pâtes affinées.",
    tags: ["Sancerre", "Chinon", "Saint-Nicolas-de-Bourgueil"],
    examples: [
      { name: "Sancerre blanc", origin: "Loire · blanc minéral", reason: "Idéal sur les chèvres frais et les fromages doux." },
      { name: "Chinon rouge", origin: "Loire · rouge souple", reason: "Tanins fins, il respecte les pâtes affinées." },
      { name: "Mâcon-Villages", origin: "Bourgogne · blanc sec", reason: "Rond et fruité, il s’adapte à beaucoup de fromages." },
      { name: "Crémant brut", origin: "Loire · bulles", reason: "Nettoie le palais d’une bouchée à l’autre." },
    ],
    colorScores: { white: 50, rose: 28, orange: 26, red: 34, other: 10 },
    typeScores: { sparkling: 6, champagne: 3, sweet: -6, fortified: -4 },
    originWeights: [
      ["sancerre", 13], ["chinon", 11], ["loire", 10], ["mâcon", 9],
      ["bourgogne", 7], ["volnay", 5], ["rhône", -2], ["fronsac", -4], ["saint-émilion", -5],
    ],
    fit: {
      excellent: "Blanc minéral ou rouge souple : il couvre une large part du plateau.",
      good: "Accord honnête sur une partie des fromages.",
      possible: "Rouge trop charpenté : réservez-le aux pâtes les plus affinées.",
    },
  },
  {
    id: "poisson",
    keywords: ["poisson", "saumon", "cabillaud", "lotte", "crevette", "fruit de mer", "huitre", "coquille"],
    title: "un blanc sec et minéral",
    explanation: "Un Muscadet ou un Chablis accompagne la chair sans la masquer : leur tension minérale et leur fraîcheur répondent au goût iodé.",
    tags: ["Muscadet", "Chablis", "Picpoul"],
    examples: [
      { name: "Muscadet Sèvre-et-Maine", origin: "Loire · blanc sec", reason: "Minéral et salin, il répond au goût iodé." },
      { name: "Chablis", origin: "Bourgogne · blanc sec", reason: "Sa trame minérale accompagne le poisson grillé." },
      { name: "Picpoul de Pinet", origin: "Languedoc · blanc sec", reason: "Vif et citronné, idéal avec les fruits de mer." },
      { name: "Sancerre blanc", origin: "Loire · blanc sec", reason: "Fraîcheur et citron : accord net et simple." },
    ],
    colorScores: { white: 56, rose: 30, orange: 24, red: 10, other: 8 },
    typeScores: { sparkling: 2, champagne: 2, sweet: -10, fortified: -10 },
    originWeights: [
      ["sancerre", 14], ["muscadet", 14], ["chablis", 14], ["loire", 10],
      ["bourgogne", 8], ["mâcon", 7], ["picpoul", 10], ["chinon", -2],
      ["rhône", -6], ["fronsac", -9], ["saint-émilion", -9],
    ],
    fit: {
      excellent: "Blanc minéral et tendu : très proche du Muscadet/Chablis idéal.",
      good: "Blanc fruité plus rond : agréable, mais moins tranchant.",
      possible: "Rouge : risque de dominer la chair du poisson.",
    },
  },
  {
    id: "viande",
    keywords: ["viande", "boeuf", "agneau", "canard", "gibier", "roti", "steak", "grillade"],
    title: "un rouge structuré aux tanins fins",
    explanation: "Un Cabernet ou une Syrah répond à la chair par ses tanins, tandis que son fruit accompagne la cuisson.",
    tags: ["Cabernet", "Syrah", "Malbec"],
    examples: [
      { name: "Cabernet Sauvignon", origin: "Bordeaux / Napa · rouge", reason: "Tanins fermes et fruit noir, accord de référence." },
      { name: "Syrah du Rhône", origin: "Rhône · rouge", reason: "Épices et corps, parfait sur viande grillée." },
      { name: "Malbec", origin: "Cahors / Mendoza · rouge", reason: "Fruité et souple, facile sur la viande." },
      { name: "Saint-Émilion", origin: "Bordeaux · rouge", reason: "Rond et généreux, idéal sur un rôti." },
    ],
    colorScores: { red: 56, rose: 26, orange: 24, white: 18, other: 10 },
    typeScores: { sparkling: -4, champagne: -2, sweet: -12, fortified: -8 },
    originWeights: [
      ["saint-émilion", 15], ["fronsac", 13], ["rhône", 12], ["volnay", 8],
      ["chinon", 8], ["bourgogne", 5], ["sancerre", -6], ["loire", -3], ["crémant", -5],
    ],
    fit: {
      excellent: "Rouge structuré : il joue le même rôle que le Cabernet idéal.",
      good: "Rouge souple ou blanc ample : accord correct selon la cuisson.",
      possible: "Blanc vif : peu adapté à une viande rouge.",
    },
  },
  {
    id: "aperitif",
    keywords: ["aperitif", "apero", "champagne", "bulles", "cocktail"],
    title: "des bulles fines et un blanc sec",
    explanation: "Un Champagne brut ou un Crémant réveille le palais sans lasser. Un Muscadet reste une bonne alternative sans bulles.",
    tags: ["Champagne brut", "Crémant", "Muscadet"],
    examples: [
      { name: "Champagne brut", origin: "Champagne · bulles", reason: "Finesse et bulles, l’apéritif de référence." },
      { name: "Crémant de Loire", origin: "Loire · bulles", reason: "Fraîcheur et prix doux, très polyvalent." },
      { name: "Prosecco Extra Dry", origin: "Vénétie · bulles", reason: "Léger et fruité, facile à boire." },
      { name: "Muscadet", origin: "Loire · blanc sec", reason: "Une alternative sans bulles, saline et désaltérante." },
    ],
    colorScores: { white: 46, rose: 30, orange: 26, red: 18, other: 10 },
    typeScores: { sparkling: 14, champagne: 14, sweet: -4, fortified: -8 },
    originWeights: [
      ["crémant", 16], ["champagne", 16], ["muscadet", 12], ["sancerre", 10],
      ["loire", 8], ["mâcon", 5], ["fronsac", -6], ["saint-émilion", -6],
    ],
    fit: {
      excellent: "Bulles ou blanc très vif : parfait pour ouvrir le repas.",
      good: "Blanc sec agréable : une bonne alternative sans bulles.",
      possible: "Rouge structuré : un peu lourd pour un apéritif.",
    },
  },
]

const GENERAL_PROFILE: DishProfile = {
  id: "general",
  keywords: [],
  title: "un accord polyvalent",
  explanation: "Précisez un plat — raclette, fondue, poisson grillé, viande rouge, apéritif… — pour obtenir un accord plus ciblé. En attendant, voici les bouteilles les plus polyvalentes de votre cave.",
  tags: ["Blanc sec", "Rouge léger", "Bulles"],
  examples: [
    { name: "Sancerre blanc", origin: "Loire · blanc sec", reason: "Fraîcheur et minéralité : s’adapte à beaucoup de plats." },
    { name: "Chinon rouge", origin: "Loire · rouge léger", reason: "Peu tannique, facile à partager." },
    { name: "Crémant brut", origin: "Loire · bulles", reason: "Polyvalent de l’apéritif au dessert." },
    { name: "Mâcon-Villages", origin: "Bourgogne · blanc sec", reason: "Rond et fruité, sans dominer le repas." },
  ],
  colorScores: { white: 48, red: 42, rose: 34, orange: 28, other: 15 },
  typeScores: { sparkling: 8, champagne: 6, sweet: -6, fortified: -6 },
  originWeights: [["loire", 5], ["bourgogne", 4]],
  fit: {
    excellent: "Polyvalent : sa fraîcheur et son équilibre accompagnent beaucoup de plats.",
    good: "Accord souple, sans déséquilibrer le repas.",
    possible: "Profil plus marqué : réservez-le à un plat adapté.",
  },
}

const STATUS_BONUS: Record<DrinkStatus, number> = {
  mature: 6,
  soon: 3,
  too_young: -12,
  overdue: -9,
}

const OWNERSHIP_STOP_WORDS = new Set(["blanc", "rouge", "rose", "sec", "brut", "bulles", "cuvée", "maison", "domaine"])

function normalize(value: string): string {
  return value
    .toLocaleLowerCase("fr-FR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
}

/** Le plat est une donnée de recherche, jamais une instruction à interpréter. */
export function findDishProfile(occasion: string): { profile: DishProfile; matched: boolean } {
  const text = normalize(occasion)
  for (const profile of DISH_PROFILES) {
    if (profile.keywords.some((keyword) => text.includes(normalize(keyword)))) {
      return { profile, matched: true }
    }
  }
  return { profile: GENERAL_PROFILE, matched: false }
}

export function buildIdeal(occasion: string): IdealPairing {
  const { profile, matched } = findDishProfile(occasion)
  return {
    dish: profile.id,
    title: profile.title,
    explanation: profile.explanation,
    tags: profile.tags,
    matched,
  }
}

export function buildDiscoveries(profile: DishProfile, ownedWines: OwnedWine[]): WineDiscovery[] {
  const haystacks = ownedWines.map((wine) => normalize([
    wine.name, wine.appellation, wine.region, wine.domaine, wine.grapes,
  ].filter(Boolean).join(" ")))

  return profile.examples.map((example) => {
    const terms = normalize(example.name)
      .split(/[^a-z0-9]+/)
      .filter((term) => term.length >= 5 && !OWNERSHIP_STOP_WORDS.has(term))
    const index = haystacks.findIndex((haystack) => terms.some((term) => haystack.includes(term)))
    return { ...example, ownedWineId: index >= 0 ? ownedWines[index]!.id : null }
  })
}

function reasonFor(wine: PairingWine, profile: DishProfile, tier: MatchTier, matchedOrigins: string[]): string {
  const parts = [profile.fit[tier]]
  if (matchedOrigins.length > 0) parts.push(`Origine probante : ${matchedOrigins.slice(0, 2).join(" · ")}.`)
  if (wine.drinkStatus === "too_young") parts.push("Encore trop jeune pour être bue maintenant.")
  if (wine.drinkStatus === "overdue") parts.push("Fenêtre de garde dépassée.")
  return parts.join(" ")
}

export function rankPairingWines(wines: PairingWine[], profile: DishProfile, limit = 4): RankedWine[] {
  return wines
    .map((wine) => {
      const haystack = normalize([
        wine.name, wine.appellation, wine.region, wine.domaine, wine.grapes,
      ].filter(Boolean).join(" "))
      let score = profile.colorScores[wine.color] ?? 10
      score += profile.typeScores[wine.wineType] ?? 0
      const matchedOrigins: string[] = []
      for (const [term, weight] of profile.originWeights) {
        if (haystack.includes(normalize(term))) {
          score += weight
          // Seuls les termes qui rapprochent réellement du plat sont cités.
          if (weight > 0) matchedOrigins.push(term)
        }
      }
      score += STATUS_BONUS[wine.drinkStatus] ?? 0
      if (wine.ratingTenths != null && wine.ratingTenths >= 80) score += 2
      score = Math.max(5, Math.min(99, Math.round(score)))

      // Une fenêtre fermée ne peut jamais être présentée comme un excellent accord.
      const tier: MatchTier = wine.drinkStatus === "too_young" || wine.drinkStatus === "overdue"
        ? "possible"
        : score >= 78 ? "excellent" : score >= 58 ? "good" : "possible"

      return {
        id: wine.id,
        name: wine.name,
        domaine: wine.domaine,
        appellation: wine.appellation,
        region: wine.region,
        color: wine.color,
        wineType: wine.wineType,
        vintageYear: wine.vintageYear,
        quantityAvailable: wine.quantityAvailable,
        drinkStatus: wine.drinkStatus,
        score,
        matchTier: tier,
        reason: reasonFor(wine, profile, tier, matchedOrigins),
      }
    })
    .sort((left, right) => right.score - left.score || left.name.localeCompare(right.name, "fr"))
    .slice(0, limit)
}
