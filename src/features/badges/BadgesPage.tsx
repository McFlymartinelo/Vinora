import { useEffect, useMemo, useState } from "react"
import { Badge, Button, Card, EmptyState, Skeleton } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { BackButton } from "../../BackButton"
import { FRANCE_MAP_VIEWBOX, FRANCE_OUTLINE_PATH, projectLonLat } from "../statistics/france-map"
import "./badges.css"

type BadgeTier = 0 | 1 | 2 | 3

interface BadgeRegion {
  id: string
  label: string
  tone: string
  keywords: string[]
  position: [number, number]
  bottles: number
  references: number
  tier: BadgeTier
  unlocked: boolean
  appellations: string[]
}

interface CollectionBadgeData {
  id: string
  label: string
  required: number
  progress: number
  unlocked: boolean
}

interface TierThreshold {
  level: number
  bottles: number
  label: string
  material: string
}

interface AtlasData {
  regions: BadgeRegion[]
  unlockedCount: number
  collections: CollectionBadgeData[]
  tiers: { bronze: number; silver: number; gold: number }
  unmatched: { references: number; bottles: number }
  tierThresholds: TierThreshold[]
}

/** L'atlas des régions : une médaille par région viticole, à débloquer avec sa cave. */
export function BadgesPage({ onBack, onOpenCellar, onOpenBottlesByRegion }: {
  onBack: () => void
  onOpenCellar: () => void
  onOpenBottlesByRegion: (regionId: string) => void
}) {
  const [data, setData] = useState<AtlasData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    void fetch("/api/badges", {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    }).then(async (response) => {
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "L'atlas est indisponible.")
      const atlas = (payload as { data?: AtlasData }).data
      if (!atlas || !Array.isArray(atlas.regions)) throw new Error("L'atlas est indisponible.")
      if (!controller.signal.aborted) setData(atlas)
    }).catch((caught: unknown) => {
      if (caught instanceof DOMException && caught.name === "AbortError") return
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "L'atlas est indisponible.")
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [reload])

  const selected = useMemo(
    () => data?.regions.find((region) => region.id === selectedId) ?? null,
    [data?.regions, selectedId],
  )

  if (loading && !data) return <BadgesSkeleton />
  if (error || !data) {
    return (
      <div className="aura-content">
        <EmptyState
          title="L'atlas ne répond pas"
          description={error ?? "Réessaie dans un instant."}
          action={<Button onClick={() => setReload((value) => value + 1)}>Réessayer</Button>}
        />
      </div>
    )
  }

  const total = data.regions.length
  const nextCollection = data.collections.find((badge) => !badge.unlocked)
  const visibleRegions = showAll ? data.regions : data.regions.slice(0, 6)
  const anyBottle = data.unlockedCount > 0 || data.unmatched.bottles > 0

  return (
    <div className="aura-content vinora-badges">
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
        <symbol id="vinora-badges-grape" viewBox="0 0 32 32">
          <path d="M16 4c0 4-2 6-5 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <path d="M12 5c-4-3-7-2-9 0 3 3 6 3 9 1z" fill="currentColor" opacity=".85" />
          <g fill="currentColor">
            <circle cx="16" cy="12" r="3.1" /><circle cx="11" cy="16" r="3.1" /><circle cx="21" cy="16" r="3.1" />
            <circle cx="8.8" cy="21" r="3.1" /><circle cx="16" cy="20.4" r="3.1" /><circle cx="23.2" cy="21" r="3.1" />
            <circle cx="12" cy="25.5" r="3" /><circle cx="20" cy="25.5" r="3" /><circle cx="16" cy="29.6" r="2.6" />
          </g>
        </symbol>
      </svg>

      <BackButton onClick={onBack} />
      <header className="vinora-badges__heading">
        <p className="aura-eyebrow">Votre collection</p>
        <h1 className="aura-h1">Mon atlas</h1>
      </header>

      <Card variant="hero" className="vinora-badges__hero">
        <p className="vinora-badges__hero-count aura-num">
          {data.unlockedCount}<small> / {total} régions</small>
        </p>
        <p className="aura-hero__meta">
          {nextCollection
            ? `Encore ${nextCollection.required - data.unlockedCount} régions pour « ${nextCollection.label} »`
            : "Tous les badges de collection sont débloqués !"}
        </p>
        <div className="vinora-badges__progress" aria-hidden="true">
          <i style={{ width: `${Math.round(data.unlockedCount / total * 100)}%` }} />
        </div>
        <div className="vinora-badges__hero-mini">
          <span><b className="aura-num">{data.tiers.gold}</b> or</span>
          <span><b className="aura-num">{data.tiers.silver}</b> argent</span>
          <span><b className="aura-num">{data.tiers.bronze}</b> bronze</span>
        </div>
      </Card>

      <section className="vinora-badges__section" aria-labelledby="atlas-map-title">
        <div className="vinora-dashboard__section-heading">
          <h2 className="aura-h3" id="atlas-map-title">La carte</h2>
          <span className="aura-small">Touche une région pour voir son badge</span>
        </div>
        <Card variant="flat" className="vinora-badges__map-card">
          <svg
            viewBox={`0 0 ${FRANCE_MAP_VIEWBOX.width} ${FRANCE_MAP_VIEWBOX.height}`}
            className="vinora-badges__map"
            role="group"
            aria-label="Carte de France des régions débloquées"
          >
            <path d={FRANCE_OUTLINE_PATH} fillRule="evenodd" className="vinora-badges__france" />
            {data.regions.map((region) => {
              const { x, y } = projectLonLat(region.position)
              if (!region.unlocked) {
                return <circle key={region.id} cx={x} cy={y} r="4.5" className="vinora-badges__pin-locked" />
              }
              return (
                <g
                  key={region.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`${region.label} : ${region.bottles} bouteille${region.bottles > 1 ? "s" : ""}`}
                  className="vinora-badges__pin"
                  data-tier={region.tier}
                  onClick={() => setSelectedId(region.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault()
                      setSelectedId(region.id)
                    }
                  }}
                >
                  <circle cx={x} cy={y} r="10" className="vinora-badges__pin-core" />
                  <text x={x} y={y + 3.2} textAnchor="middle">{region.bottles}</text>
                  {region.tier >= 2 && <text x={x + 12} y={y + 3} className="vinora-badges__pin-label">{region.label}</text>}
                </g>
              )
            })}
          </svg>
          <div className="vinora-badges__legend" aria-hidden="true">
            <span><i data-kind="unlocked" />Débloquée</span>
            <span><i data-kind="gold" />Gardien</span>
            <span><i data-kind="locked" />À explorer</span>
          </div>
        </Card>
      </section>

      <section className="vinora-badges__section" aria-labelledby="atlas-badges-title">
        <div className="vinora-dashboard__section-heading">
          <h2 className="aura-h3" id="atlas-badges-title">Mes badges</h2>
          <button
            type="button"
            className="vinora-badges__link"
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll ? "Réduire" : `Voir tout (${total})`}
          </button>
        </div>
        <div className="vinora-badges__grid">
          {visibleRegions.map((region) => (
            <button
              type="button"
              key={region.id}
              className="vinora-badges__badge-card"
              disabled={!region.unlocked}
              onClick={() => setSelectedId(region.id)}
            >
              <Medal region={region} />
              <span className="vinora-badges__badge-copy">
                <strong>{region.unlocked ? region.label : "Région secrète"}</strong>
                <small>{region.unlocked ? `${region.bottles} bouteille${region.bottles > 1 ? "s" : ""}` : "Pas encore explorée"}</small>
                {region.unlocked ? (
                  <span className="vinora-badges__tier-tag" data-tier={region.tier}>{tierLabel(region.tier, data.tierThresholds)}</span>
                ) : <span className="vinora-badges__tier-tag is-locked">À débloquer</span>}
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="vinora-badges__section" aria-labelledby="atlas-collections-title">
        <div className="vinora-dashboard__section-heading">
          <h2 className="aura-h3" id="atlas-collections-title">Badges de collection</h2>
        </div>
        <div className="vinora-badges__collections">
          {data.collections.map((badge) => (
            <div key={badge.id} className="vinora-badges__collection" data-unlocked={badge.unlocked}>
              <span className="vinora-badges__collection-mark" aria-hidden="true">{badge.unlocked ? "✓" : "◌"}</span>
              <strong>{badge.label}</strong>
              <span>{badge.unlocked ? "Débloqué" : `${badge.progress} / ${badge.required} régions`}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="vinora-badges__nudge">
        <span aria-hidden="true">🍇</span>
        <span>
          <strong>{anyBottle ? "Encore des régions à explorer ?" : "Renseigne la région de tes vins"}</strong>
          <small>Les badges se débloquent automatiquement à partir des vins de ta cave.</small>
        </span>
        <Button variant="ghost" size="sm" onClick={onOpenCellar}>Ma cave</Button>
      </div>

      <Sheet
        open={selected != null}
        onClose={() => setSelectedId(null)}
        title={selected?.label}
        className="vinora-badges"
      >
        {selected ? (
          <div className="vinora-badges__sheet">
            <div className="vinora-badges__sheet-head">
              <Medal region={selected} large />
              <p className="vinora-badges__stars" aria-hidden="true">{"✦".repeat(selected.tier) + "✧".repeat(3 - selected.tier)}</p>
              <Badge tone={selected.tier === 3 ? "warn" : "neutral"}>{tierLabel(selected.tier, data.tierThresholds)}</Badge>
              <p className="aura-small">
                {selected.bottles} bouteille{selected.bottles > 1 ? "s" : ""} de cette région dans ta cave
              </p>
            </div>
            <div className="vinora-badges__next">
              <div className="vinora-badges__next-label">
                <span>{nextTierLabel(selected, data.tierThresholds)}</span>
                <b className="aura-num">{nextGoal(selected, data.tierThresholds)}</b>
              </div>
              <div className="vinora-badges__next-track" aria-hidden="true"><i style={{ width: `${nextProgress(selected, data.tierThresholds)}%` }} /></div>
            </div>
            {selected.appellations.length > 0 ? (
              <div className="vinora-badges__appellations">
                {selected.appellations.map((appellation) => <span key={appellation}>{appellation}</span>)}
              </div>
            ) : null}
            <Button block onClick={() => onOpenBottlesByRegion(selected.id)}>
              Voir mes {selected.bottles} bouteilles
            </Button>
          </div>
        ) : null}
      </Sheet>
    </div>
  )
}

function Medal({ region, large = false }: { region: BadgeRegion; large?: boolean }) {
  return (
    <span
      className={`vinora-badges__medal${region.tier === 0 ? " is-locked" : ""}${large ? " is-large" : ""}`}
      data-tier={region.tier}
      data-tone={region.tone}
    >
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <circle className="vinora-badges__medal-ring" cx="32" cy="32" r="30" />
        <circle className="vinora-badges__medal-disc" cx="32" cy="32" r="24.5" />
        <circle className="vinora-badges__medal-rib" cx="32" cy="32" r="21" />
        {region.tier === 0
          ? <text x="32" y="43" textAnchor="middle" className="vinora-badges__medal-lock">?</text>
          : <use href="#vinora-badges-grape" x="20" y="16" width="24" height="24" />}
      </svg>
    </span>
  )
}

function tierLabel(tier: BadgeTier, thresholds: TierThreshold[]) {
  const threshold = thresholds.find((item) => item.level === tier)
  return threshold ? `${threshold.label} · ${threshold.material}` : "À débloquer"
}

function nextTierLabel(region: BadgeRegion, thresholds: TierThreshold[]) {
  const next = thresholds.find((item) => item.level === region.tier + 1)
  return next ? `Prochain niveau : ${next.label}` : "Niveau maximum atteint"
}

function nextGoal(region: BadgeRegion, thresholds: TierThreshold[]) {
  const next = thresholds.find((item) => item.level === region.tier + 1)
  return next ? `${region.bottles} / ${next.bottles} bt.` : `${region.bottles} bt.`
}

function nextProgress(region: BadgeRegion, thresholds: TierThreshold[]) {
  const next = thresholds.find((item) => item.level === region.tier + 1)
  if (!next) return 100
  const previous = region.tier === 0 ? 0 : thresholds.find((item) => item.level === region.tier)?.bottles ?? 0
  return Math.max(0, Math.min(100, Math.round((region.bottles - previous) / (next.bottles - previous) * 100)))
}

function BadgesSkeleton() {
  return (
    <div className="aura-content vinora-badges" aria-live="polite" aria-busy="true">
      <Skeleton width="40%" height={14} />
      <Skeleton width="55%" height={34} />
      <Skeleton height={170} />
      <Skeleton height={260} />
      <span className="aura-sr-only">Chargement de l’atlas des régions</span>
    </div>
  )
}
