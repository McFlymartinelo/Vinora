import { useCallback, useEffect, useRef, useState, type ComponentType } from "react"
import { buildCelebrations, type Celebration, type PendingBadges } from "./celebration-model"
import type { CelebrationViewProps } from "./CelebrationView"

/** Laisse la fiche ou le formulaire finir sa transition avant l'annonce. */
const SETTLE_MS = 700

/**
 * Fête les badges obtenus depuis la dernière annonce. Le serveur retient ceux
 * qui ont été vus : chacun ne s'affiche qu'une fois, même sur un autre appareil.
 */
export function BadgeCelebrations({ onOpenAtlas }: { onOpenAtlas: () => void }) {
  const [queue, setQueue] = useState<Celebration[]>([])
  const [View, setView] = useState<ComponentType<CelebrationViewProps> | null>(null)
  const announced = useRef(new Map<string, number>())
  const current = queue[0]

  useEffect(() => {
    let controller = new AbortController()
    let timer = 0

    async function load() {
      controller.abort()
      controller = new AbortController()
      const { signal } = controller
      try {
        const response = await fetch("/api/badges/pending", {
          credentials: "same-origin",
          headers: { Accept: "application/json" },
          signal,
        })
        if (!response.ok) return
        const { data } = await response.json() as { data: PendingBadges }
        const isNew = (id: string, tier: number) => (announced.current.get(id) ?? 0) < tier
        const fresh = buildCelebrations({
          ...data,
          regions: data.regions.filter((region) => isNew(`region:${region.id}`, region.tier)),
          collections: data.collections.filter((badge) => isNew(`collection:${badge.id}`, 1)),
        })
        if (fresh.length > 0) {
          const module = await import("./CelebrationView")
          if (signal.aborted) return
          setView(() => module.CelebrationView)
        }
        if (!signal.aborted) setQueue(([showing]) => showing ? [showing, ...fresh] : fresh)
      } catch {
        // L'annonce est un bonus : elle sera retentée au prochain chargement.
      }
    }

    const onDataChanged = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => { void load() }, SETTLE_MS)
    }
    void load()
    window.addEventListener("vinora:data-changed", onDataChanged)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
      window.removeEventListener("vinora:data-changed", onDataChanged)
    }
  }, [])

  useEffect(() => {
    if (!current) return
    for (const badge of current.seen) announced.current.set(badge.id, badge.tier)
    void fetch("/api/badges/seen", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ badges: current.seen }),
    }).catch(() => {})
  }, [current])

  const close = useCallback(() => setQueue((items) => items.slice(1)), [])

  if (!current || !View) return null
  return (
    <View
      key={current.key}
      celebration={current}
      last={queue.length === 1}
      onClose={close}
      onOpenAtlas={() => { close(); onOpenAtlas() }}
    />
  )
}
