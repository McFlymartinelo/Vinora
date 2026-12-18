import type { SpiritCategory } from "../../../lib/spirits"

export interface SpiritOpenBottle {
  id: number
  fillPercent: number
  openedAt: string
}

export interface SpiritTasting {
  id: number
  source: "open" | "sealed"
  openBottleId: number | null
  tastedAt: string
  ratingTenths: number | null
  moment: string | null
  comment: string | null
  createdAt: string
}

export interface Spirit {
  id: number
  name: string
  category: SpiritCategory
  spiritType: string | null
  producer: string | null
  region: string | null
  ageLabel: string | null
  abvTenths: number | null
  volumeCl: number
  cask: string | null
  bottledYear: number | null
  locationLabel: string | null
  priceCents: number | null
  personalNotes: string | null
  isGift: boolean
  giftFrom: string | null
  giftOccasion: string | null
  aromas: string[]
  createdAt: string
  updatedAt: string
  sealedQuantity: number
  totalQuantity: number
  openBottles: SpiritOpenBottle[]
}

export interface SpiritDetail extends Spirit {
  tastings: SpiritTasting[]
}

export interface SpiritSummary {
  references: number
  bottles: number
  sealed: number
  open: number
  gifts: number
  valueCents: number
  byCategory: Partial<Record<SpiritCategory, { references: number; bottles: number; sealed: number; open: number }>>
}

export interface SpiritListPage {
  data: Spirit[]
  page: { hasMore: boolean; nextCursor: string | null }
}
