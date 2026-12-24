import { BADGE_TIERS, COLLECTION_BADGES, type BadgeTier } from "../../../lib/wine-regions"

export type BadgeTone = "wine" | "clay" | "gold" | "olive" | "rose" | "orange"

export interface PendingRegion {
  id: string
  label: string
  tone: BadgeTone
  position: [number, number]
  bottles: number
  previousTier: BadgeTier
  tier: BadgeTier
}

export interface PendingBadges {
  unlockedCount: number
  regions: PendingRegion[]
  collections: Array<{ id: string; label: string; required: number }>
}

export interface SeenBadge {
  id: string
  tier: number
}

/**
 * Une annonce à l'écran :
 * - `regions` : une ou plusieurs régions découvertes, sur la carte ;
 * - `tier` : passage argent ou or, dans un bandeau ;
 * - `collection` : badge de collection, en plein écran.
 */
export type Celebration = { key: string; seen: SeenBadge[]; title: string; text: string; next: string } & (
  | { kind: "regions"; regions: PendingRegion[]; unlockedCount: number }
  | { kind: "tier"; region: PendingRegion; progress: { from: number; to: number } }
  | { kind: "collection" }
)

const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? "s" : ""}`

function nextTierText(region: PendingRegion) {
  const next = BADGE_TIERS.find((tier) => tier.level === region.tier + 1)
  if (!next) return "Niveau maximum atteint"
  const material = next.material.toLowerCase()
  return `Encore ${plural(next.bottles - region.bottles, "bouteille")} pour ${/^[aeiou]/.test(material) ? "l’" : "le "}${material}`
}

function tierName(tier: BadgeTier) {
  const found = BADGE_TIERS.find((item) => item.level === tier)
  return found ? `${found.label}, badge ${found.material.toLowerCase()}` : ""
}

const regionSeen = (region: PendingRegion): SeenBadge => ({ id: `region:${region.id}`, tier: region.tier })

/**
 * Les annonces d'une région déjà obtenue, à revoir depuis l'atlas : sa
 * découverte sur la carte, puis le bandeau de son niveau actuel.
 */
export function replayRegion(region: Omit<PendingRegion, "previousTier">, unlockedCount: number): Celebration[] {
  if (region.tier === 0) return []
  const upgraded = region.tier > 1
  const discovery = buildCelebrations({
    unlockedCount,
    regions: [{ ...region, tier: 1, previousTier: 0 }],
    collections: [],
  }).map((item) => upgraded ? { ...item, next: `Depuis : ${tierName(region.tier)}` } : item)
  if (!upgraded) return discovery
  const previousTier = (region.tier - 1) as BadgeTier
  return [...discovery, ...buildCelebrations({ unlockedCount, regions: [{ ...region, previousTier }], collections: [] })]
}

/** Ordre : les bandeaux, les régions sur une seule carte, puis les collections. */
export function buildCelebrations(pending: PendingBadges): Celebration[] {
  const discovered = pending.regions.filter((region) => region.previousTier === 0)
  const upgraded = pending.regions.filter((region) => region.previousTier > 0)
  const queue: Celebration[] = upgraded.map((region) => {
    const goal = BADGE_TIERS.find((tier) => tier.level === region.tier + 1)?.bottles ?? region.bottles
    const reached = BADGE_TIERS.find((tier) => tier.level === region.previousTier)?.bottles ?? 0
    return {
      kind: "tier",
      key: `region:${region.id}:${region.tier}`,
      seen: [regionSeen(region)],
      title: region.label,
      text: `Tu passes ${tierName(region.tier)}`,
      next: nextTierText(region),
      region,
      progress: { from: Math.min(1, reached / goal), to: Math.min(1, region.bottles / goal) },
    }
  })

  if (discovered.length > 0) {
    const [first] = discovered
    const alone = discovered.length === 1
    queue.push({
      kind: "regions",
      key: discovered.map((region) => `region:${region.id}`).join("+"),
      seen: discovered.map(regionSeen),
      title: alone ? first.label : `${discovered.length} nouvelles régions`,
      text: !alone
        ? discovered.map((region) => region.label).join(", ")
        : first.tier > 1 ? `Nouvelle région, déjà ${tierName(first.tier)}` : "Nouvelle région dans ton atlas",
      next: alone ? nextTierText(first) : "Ajoutées à ton atlas",
      regions: discovered,
      unlockedCount: pending.unlockedCount,
    })
  }

  for (const badge of pending.collections) {
    const next = COLLECTION_BADGES.find((item) => item.required > pending.unlockedCount)
    queue.push({
      kind: "collection",
      key: `collection:${badge.id}`,
      seen: [{ id: `collection:${badge.id}`, tier: 1 }],
      title: badge.label,
      text: badge.required === 1 ? "Première région débloquée dans ta cave" : `${badge.required} régions débloquées dans ta cave`,
      next: next
        ? `Encore ${plural(next.required - pending.unlockedCount, "région")} pour « ${next.label} »`
        : "Toutes les régions sont débloquées",
    })
  }
  return queue
}
