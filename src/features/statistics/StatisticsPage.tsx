import { useEffect, useMemo, useState } from "react"
import { Button, Card, Chip, EmptyState, Input, Skeleton } from "../../aura/react"
import { BackButton } from "../../BackButton"
import { FRANCE_MAP_VIEWBOX, FRANCE_OUTLINE_PATH, FRANCE_REGION_BORDERS_PATH, placeRegionsOnMap } from "./france-map"

interface StatisticsData {
  stock: { referencesCount: number; bottlesCount: number; purchaseValueCents: number }
  spend: { spendCents: number }
  spendByYear: Array<{ year: string; spendCents: number; bottlesPurchased: number }>
  tastingSummary: { bottlesConsumed: number; averageRatingTenths: number | null; tastingCount: number }
  byColor: Array<{ color: string; bottles: number }>
  byRegion: Array<{ region: string; bottles: number }>
  byVintage: Array<{ vintage: string; bottles: number }>
  topDomains: Array<{ domaine: string; bottles: number }>
}

type Preset = "30d" | "3m" | "year" | "all" | "custom"

const PRESETS: Array<{ id: Preset; label: string }> = [
  { id: "30d", label: "30 jours" },
  { id: "3m", label: "3 mois" },
  { id: "year", label: String(new Date().getFullYear()) },
  { id: "all", label: "Tout" },
  { id: "custom", label: "Personnalisé…" },
]

const COLOR_META: Record<string, { label: string; token: string }> = {
  red: { label: "Rouge", token: "var(--stat-red)" },
  white: { label: "Blanc", token: "var(--stat-white)" },
  rose: { label: "Rosé", token: "var(--stat-rose)" },
  orange: { label: "Orange", token: "var(--stat-orange)" },
  other: { label: "Autre", token: "var(--stat-other)" },
}

export function StatisticsPage({ onBack, onOpenBadges }: { onBack: () => void; onOpenBadges: () => void }) {
  const today = new Date()
  const [preset, setPreset] = useState<Preset>("year")
  const [from, setFrom] = useState(`${today.getFullYear()}-01-01`)
  const [to, setTo] = useState(localDate(today))
  const [data, setData] = useState<StatisticsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    const params = new URLSearchParams()
    if (from) params.set("from", from)
    if (to) params.set("to", to)
    void fetch(`/api/statistics?${params}`, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    }).then(async (response) => {
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Impossible de charger les statistiques.")
      if (!controller.signal.aborted) setData(payload as StatisticsData)
    }).catch((caught: unknown) => {
      if (caught instanceof DOMException && caught.name === "AbortError") return
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "Impossible de charger les statistiques.")
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [from, to, reload])

  function choosePreset(next: Preset) {
    setPreset(next)
    if (next === "custom") return
    const end = new Date()
    setTo(localDate(end))
    if (next === "all") setFrom("")
    else if (next === "year") setFrom(`${end.getFullYear()}-01-01`)
    else {
      const start = new Date(end)
      if (next === "30d") start.setDate(start.getDate() - 30)
      else start.setMonth(start.getMonth() - 3)
      setFrom(localDate(start))
    }
  }

  const colors = useMemo(() => (data?.byColor ?? []).filter((item) => item.bottles > 0).map((item) => {
    const meta = COLOR_META[item.color] ?? COLOR_META.other
    return { label: meta.label, color: meta.token, value: item.bottles }
  }), [data?.byColor])
  const bottlesPurchased = data?.spendByYear.reduce((sum, item) => sum + item.bottlesPurchased, 0) ?? 0

  if (loading && !data) return <StatisticsSkeleton />
  if (error || !data) {
    return <div className="aura-content"><EmptyState title="Statistiques indisponibles" description={error ?? "Réessaie dans un instant."} action={<Button onClick={() => setReload((value) => value + 1)}>Réessayer</Button>} /></div>
  }

  const rating = data.tastingSummary.averageRatingTenths
  const years = [...data.spendByYear].sort((a, b) => a.year.localeCompare(b.year)).slice(-6)

  return (
    <div className="aura-content vinora-statistics" aria-busy={loading}>
      <BackButton onClick={onBack} />
      <header className="vinora-statistics__heading">
        <p className="aura-eyebrow">VOTRE CAVE</p>
        <h1 className="aura-h1">Statistiques</h1>
      </header>

      <div className="vinora-statistics__presets" role="group" aria-label="Période">
        {PRESETS.map((item) => (
          <Chip key={item.id} active={preset === item.id} onClick={() => choosePreset(item.id)}>{item.label}</Chip>
        ))}
      </div>
      {preset === "custom" && (
        <div className="vinora-statistics__range">
          <Input label="Du" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          <Input label="Au" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </div>
      )}

      <div className="vinora-statistics__hero">
        <span className="vinora-statistics__hero-label">Valeur en cave</span>
        <strong className="vinora-statistics__hero-value">{formatCurrency(data.stock.purchaseValueCents)}</strong>
        <span className="vinora-statistics__hero-label">{data.stock.bottlesCount} bouteilles · {data.stock.referencesCount} références</span>
        <svg className="vinora-statistics__hero-art" width="180" height="70" viewBox="0 0 180 70" aria-hidden="true">
          <path d="M0 60 C25 55 40 40 65 44 S110 20 135 24 S165 8 180 4 V70 H0Z" fill="currentColor" />
        </svg>
      </div>

      <div className="vinora-statistics__kpis" aria-label="Résumé de la période">
        <Card variant="flat" className="vinora-statistics__kpi">
          <span>Dépenses période</span>
          <strong>{formatCurrency(data.spend.spendCents)}</strong>
          <small>achats enregistrés</small>
        </Card>
        <Card variant="flat" className="vinora-statistics__kpi">
          <span>Achetées</span>
          <strong>{bottlesPurchased}</strong>
          <small>sur la période</small>
        </Card>
      </div>

      <section className="vinora-statistics__section" aria-labelledby="spend-chart-title">
        <div className="vinora-dashboard__section-heading">
          <h2 className="aura-h3" id="spend-chart-title">Dépenses par année</h2>
          <span className="aura-small">EUR</span>
        </div>
        {years.length > 0 ? (
          <Card variant="flat" className="vinora-statistics__chart-card"><SpendChart years={years} /></Card>
        ) : <p className="aura-muted">Aucun achat sur cette période.</p>}
      </section>

      <section className="vinora-statistics__section" aria-labelledby="color-chart-title">
        <div className="vinora-dashboard__section-heading">
          <h2 className="aura-h3" id="color-chart-title">Stock par couleur</h2>
          <span className="aura-small">{data.stock.bottlesCount} bt.</span>
        </div>
        {colors.length > 0 ? (
          <Card variant="flat" className="vinora-statistics__donut-card"><ColorDonut items={colors} /></Card>
        ) : <p className="aura-muted">Ajoute des bouteilles pour voir leur répartition.</p>}
      </section>

      <section className="vinora-statistics__section" aria-labelledby="tasting-summary-title">
        <div className="vinora-dashboard__section-heading">
          <h2 className="aura-h3" id="tasting-summary-title">Dégustations</h2>
          <span className="aura-small">sur la période</span>
        </div>
        <Card variant="flat" className="vinora-statistics__tasting">
          <div>
            <p className="vinora-statistics__big">{rating == null ? "—" : (rating / 10).toFixed(1).replace(".", ",")}<span>{rating == null ? "" : "/10"}</span></p>
            {rating != null && <p className="vinora-statistics__stars" aria-hidden="true">{stars(rating / 20)}</p>}
          </div>
          <p className="aura-small">
            {rating == null ? "Aucune note enregistrée. " : ""}
            {data.tastingSummary.bottlesConsumed} bouteille{data.tastingSummary.bottlesConsumed > 1 ? "s" : ""} consommée{data.tastingSummary.bottlesConsumed > 1 ? "s" : ""}
          </p>
        </Card>
      </section>

      <section className="vinora-statistics__section" aria-labelledby="region-title">
        <div className="vinora-dashboard__section-heading">
          <h2 className="aura-h3" id="region-title">Régions représentées</h2>
          <span className="aura-small">{data.byRegion.length} région{data.byRegion.length > 1 ? "s" : ""}</span>
        </div>
        <RegionMap items={data.byRegion} />
        <button type="button" className="vinora-statistics__atlas-link" onClick={onOpenBadges}>
          🏅 Découvrir l’atlas des régions et collectionner les badges ›
        </button>
      </section>

      <section className="vinora-statistics__section" aria-labelledby="vintage-title">
        <div className="vinora-dashboard__section-heading">
          <h2 className="aura-h3" id="vintage-title">Millésimes en cave</h2>
        </div>
        <VintageChart items={data.byVintage} />
      </section>

      <section className="vinora-statistics__section" aria-labelledby="domains-title">
        <h2 className="aura-h3" id="domains-title">Domaines les plus représentés</h2>
        <DomainBars items={data.topDomains} />
      </section>
      <p className="aura-hint vinora-statistics__note">La valeur en cave est calculée au prix d’achat connu du stock restant, pas à une estimation de marché.</p>
    </div>
  )
}

function SpendChart({ years }: { years: StatisticsData["spendByYear"] }) {
  const width = 360
  const height = 170
  const left = 44
  const top = 20
  const bottom = 25
  const plotHeight = height - top - bottom
  const maxEuros = Math.max(...years.map((item) => item.spendCents / 100), 1)
  const step = niceStep(maxEuros / 3)
  const ceiling = step * Math.ceil(maxEuros / step)
  const ticks = Array.from({ length: Math.round(ceiling / step) + 1 }, (_, index) => index * step)
  const slot = (width - left - 5) / years.length
  const barWidth = Math.min(48, slot * 0.68)
  const y = (euros: number) => top + plotHeight - (euros / ceiling) * plotHeight
  const label = years.map((item) => `${item.year} ${formatCurrency(item.spendCents)}`).join(", ")

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="vinora-statistics__svg" role="img" aria-label={`Dépenses par année : ${label}`}>
      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={left} x2={width - 5} y1={y(tick)} y2={y(tick)} className="vinora-statistics__grid" />
          <text x={left - 6} y={y(tick) + 3} textAnchor="end" className="vinora-statistics__tick">{formatCompactCurrency(tick)}</text>
        </g>
      ))}
      {years.map((item, index) => {
        const euros = item.spendCents / 100
        const x = left + slot * index + (slot - barWidth) / 2
        const current = index === years.length - 1
        const barTop = y(euros)
        return (
          <g key={item.year}>
            <rect x={x} y={barTop} width={barWidth} height={Math.max(plotHeight + top - barTop, 2)} rx={8} className={current ? "vinora-statistics__bar vinora-statistics__bar--current" : "vinora-statistics__bar"} />
            <text x={x + barWidth / 2} y={barTop - 6} textAnchor="middle" className="vinora-statistics__value">{formatCompactCurrency(euros)}</text>
            <text x={x + barWidth / 2} y={height - 8} textAnchor="middle" className={current ? "vinora-statistics__tick vinora-statistics__tick--current" : "vinora-statistics__tick"}>{item.year}</text>
          </g>
        )
      })}
    </svg>
  )
}

function ColorDonut({ items }: { items: Array<{ label: string; color: string; value: number }> }) {
  const total = items.reduce((sum, item) => sum + item.value, 0)
  let cumulative = 0
  return (
    <div className="vinora-statistics__donut">
      <svg viewBox="0 0 42 42" role="img" aria-label={`Répartition par couleur : ${items.map((item) => `${item.label} ${item.value}`).join(", ")}`}>
        <circle cx="21" cy="21" r="15.9155" fill="none" stroke="var(--aura-surface-2)" strokeWidth="6" />
        {items.map((item) => {
          const share = (item.value / total) * 100
          const offset = 25 - cumulative
          cumulative += share
          return <circle key={item.label} cx="21" cy="21" r="15.9155" fill="none" stroke={item.color} strokeWidth="6" strokeDasharray={`${Math.max(share - 0.6, 0.4)} ${100 - Math.max(share - 0.6, 0.4)}`} strokeDashoffset={offset} />
        })}
        <text x="21" y="22.6" textAnchor="middle" className="vinora-statistics__donut-total">{total}</text>
        <text x="21" y="28" textAnchor="middle" className="vinora-statistics__donut-caption">bouteilles</text>
      </svg>
      <ul className="vinora-statistics__legend">
        {items.map((item) => (
          <li key={item.label}>
            <span className="vinora-statistics__dot" style={{ background: item.color }} />
            <span>{item.label}</span>
            <b>{item.value}</b>
            <i>{Math.round((item.value / total) * 100)} %</i>
          </li>
        ))}
      </ul>
    </div>
  )
}

function RegionMap({ items }: { items: StatisticsData["byRegion"] }) {
  const { regions, unplaced } = useMemo(() => placeRegionsOnMap(items.filter((item) => item.bottles > 0)), [items])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  if (regions.length === 0 && unplaced.length === 0) return <p className="aura-muted">Aucune région renseignée.</p>

  const total = [...regions, ...unplaced.map((item) => ({ bottles: item.bottles }))].reduce((sum, item) => sum + item.bottles, 0)
  const max = Math.max(...regions.map((region) => region.bottles), 1)
  const selected = regions.find((region) => region.id === selectedId) ?? regions[0]
  const radius = (bottles: number) => 5.5 + 11.5 * Math.sqrt(bottles / max)
  // Les petites bulles sont dessinées en dernier pour rester cliquables au-dessus des grosses.
  const drawOrder = [...regions].sort((a, b) => b.bottles - a.bottles)
  const selectedRadius = selected ? radius(selected.bottles) : 0
  const tagWidth = selected ? Math.max(40, selected.label.length * 5.1 + 16) : 0
  const tagX = selected ? Math.min(FRANCE_MAP_VIEWBOX.width - 6 - tagWidth / 2, Math.max(6 + tagWidth / 2, selected.x)) : 0
  const tagY = selected ? selected.y - selectedRadius - 17 : 0
  const selectedShare = selected ? Math.round((selected.bottles / total) * 100) : 0

  return (
    <Card variant="flat" className="vinora-statistics__map-card">
      {regions.length > 0 && (
        <>
          <div className="vinora-statistics__map-frame">
            <svg viewBox={`0 0 ${FRANCE_MAP_VIEWBOX.width} ${FRANCE_MAP_VIEWBOX.height}`} className="vinora-statistics__map" role="group" aria-label="Carte de France des régions représentées">
              <path d={FRANCE_OUTLINE_PATH} fillRule="evenodd" className="vinora-statistics__france" />
              <path d={FRANCE_REGION_BORDERS_PATH} className="vinora-statistics__france-borders" aria-hidden="true" />
              {drawOrder.map((region) => {
                const r = radius(region.bottles)
                const active = region.id === selected?.id
                const strength = Math.sqrt(region.bottles / max)
                return (
                  <g
                    key={region.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={active}
                    aria-label={`${region.label} : ${region.bottles} bouteille${region.bottles > 1 ? "s" : ""}`}
                    className={active ? "vinora-statistics__bubble vinora-statistics__bubble--active" : "vinora-statistics__bubble"}
                    onClick={() => setSelectedId(region.id)}
                    onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedId(region.id) } }}
                  >
                    <circle cx={region.x} cy={region.y} r={r + 5.5} className="vinora-statistics__bubble-halo" />
                    <circle cx={region.x} cy={region.y} r={r} fillOpacity={0.62 + 0.38 * strength} className="vinora-statistics__bubble-core" />
                    {r >= 9.5 && <text x={region.x} y={region.y + 3.5} textAnchor="middle">{region.bottles}</text>}
                  </g>
                )
              })}
              {selected && (
                <g className="vinora-statistics__map-tag" aria-hidden="true">
                  <line x1={tagX} y1={tagY + 9} x2={selected.x} y2={selected.y - selectedRadius - 3} />
                  <rect x={tagX - tagWidth / 2} y={tagY - 9} width={tagWidth} height={18} rx={9} />
                  <text x={tagX} y={tagY + 3.3} textAnchor="middle">{selected.label}</text>
                </g>
              )}
            </svg>
          </div>
          {selected && (
            <div className="vinora-statistics__map-caption" aria-live="polite">
              <div className="vinora-statistics__map-caption-head">
                <strong>{selected.label}</strong>
                <span><b>{selected.bottles}</b> bt. · {selectedShare} % de la cave</span>
              </div>
              <span className="vinora-statistics__map-caption-bar" aria-hidden="true">
                <span style={{ width: `${Math.max(selectedShare, 2)}%` }} />
              </span>
            </div>
          )}
          <HorizontalBars
            items={regions.slice(0, 6).map((region) => ({ label: region.label, value: region.bottles }))}
            selectedLabel={selected?.label}
            onSelect={(label) => {
              const region = regions.find((item) => item.label === label)
              if (region) setSelectedId(region.id)
            }}
          />
        </>
      )}
      {unplaced.length > 0 && (
        <div className="vinora-statistics__unplaced">
          <span>Hors carte</span>
          {unplaced.map((item, index) => (
            <span key={`${item.region}-${index}`} className="vinora-statistics__unplaced-chip">{item.region} · {item.bottles}</span>
          ))}
        </div>
      )}
    </Card>
  )
}

function VintageChart({ items }: { items: StatisticsData["byVintage"] }) {
  const dated = items.filter((item) => /^\d{4}$/.test(item.vintage)).sort((a, b) => a.vintage.localeCompare(b.vintage))
  const undated = items.filter((item) => !/^\d{4}$/.test(item.vintage)).reduce((sum, item) => sum + item.bottles, 0)
  if (dated.length === 0) return <p className="aura-muted">Aucun millésime en stock.</p>

  const width = 330
  const plotHeight = 90
  const max = Math.max(...dated.map((item) => item.bottles), 1)
  const slot = width / dated.length
  const barWidth = Math.min(28, slot * 0.78)
  const peak = dated.reduce((best, item) => (item.bottles > best.bottles ? item : best), dated[0])
  const labelEvery = dated.length > 16 ? 3 : dated.length > 9 ? 2 : 1

  return (
    <Card variant="flat" className="vinora-statistics__chart-card">
      <svg viewBox={`0 0 ${width} ${plotHeight + 26}`} className="vinora-statistics__svg" role="img" aria-label={`Bouteilles par millésime : ${dated.map((item) => `${item.vintage} ${item.bottles}`).join(", ")}`}>
        {dated.map((item, index) => {
          const x = slot * index + (slot - barWidth) / 2
          const h = Math.max((item.bottles / max) * plotHeight, 4)
          const isPeak = item === peak
          return (
            <g key={item.vintage}>
              <rect x={x} y={plotHeight + 4 - h} width={barWidth} height={h} rx={5} className={isPeak ? "vinora-statistics__bar vinora-statistics__bar--current" : "vinora-statistics__bar"} />
              {index % labelEvery === 0 && <text x={x + barWidth / 2} y={plotHeight + 20} textAnchor="middle" className={isPeak ? "vinora-statistics__tick vinora-statistics__tick--current" : "vinora-statistics__tick"}>{item.vintage.slice(2)}</text>}
            </g>
          )
        })}
      </svg>
      <p className="aura-small">
        Pic : <strong>{peak.vintage}</strong> · {peak.bottles} bouteille{peak.bottles > 1 ? "s" : ""}
        {undated > 0 ? ` · ${undated} sans millésime` : ""}
      </p>
    </Card>
  )
}

function DomainBars({ items }: { items: StatisticsData["topDomains"] }) {
  if (items.length === 0) return <p className="aura-muted">Aucun domaine renseigné.</p>
  const rows = items.map((item) => ({ label: item.domaine, value: item.bottles }))
  return (
    <Card variant="flat" className="vinora-statistics__map-card">
      <HorizontalBars items={rows.slice(0, 5)} />
      {rows.length > 5 && (
        <details className="vinora-statistics__more">
          <summary>Voir les {rows.length} domaines</summary>
          <HorizontalBars items={rows.slice(5)} max={rows[0].value} />
        </details>
      )}
    </Card>
  )
}

function HorizontalBars({ items, max, selectedLabel, onSelect }: {
  items: Array<{ label: string; value: number }>
  max?: number
  selectedLabel?: string
  onSelect?: (label: string) => void
}) {
  const top = max ?? Math.max(...items.map((item) => item.value), 1)
  return (
    <div className="vinora-statistics__hbars">
      {items.map((item) => {
        const active = selectedLabel === item.label
        const className = [
          "vinora-statistics__hbar",
          onSelect && "vinora-statistics__hbar--selectable",
          active && onSelect && "vinora-statistics__hbar--active",
        ].filter(Boolean).join(" ")
        const content = (
          <>
            <span className="vinora-statistics__hbar-name" title={item.label}>{item.label}</span>
            <span className="vinora-statistics__hbar-track"><span style={{ width: `${Math.max((item.value / top) * 100, 3)}%` }} /></span>
            <b>{item.value}</b>
          </>
        )
        return onSelect ? (
          <button key={item.label} type="button" className={className} aria-pressed={active} onClick={() => onSelect(item.label)}>{content}</button>
        ) : (
          <div key={item.label} className={className}>{content}</div>
        )
      })}
    </div>
  )
}

function StatisticsSkeleton() {
  return <div className="aura-content vinora-statistics" aria-busy="true"><Skeleton width="45%" height={15} /><Skeleton width="60%" height={34} /><Skeleton height={120} /><Skeleton height={78} /><Skeleton height={220} /><Skeleton lines={3} height={42} /><span className="aura-sr-only">Chargement des statistiques</span></div>
}

function stars(value: number) {
  const full = Math.max(0, Math.min(5, Math.round(value)))
  return "★".repeat(full) + "☆".repeat(5 - full)
}

function niceStep(raw: number) {
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(raw, 1)))
  const normalized = raw / magnitude
  const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10
  return factor * magnitude
}

function formatCurrency(cents: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100)
}

function formatCompactCurrency(euros: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(euros)
}

function localDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}
