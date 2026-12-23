import { useCallback, useEffect, useRef, useState } from "react"
import { Badge, Button, Card, EmptyState, ListRow, Segmented, Skeleton } from "../../aura/react"
import { PwaInstallCard } from "../../aura/react"
import { BottleGlyph } from "../../shared/BottleGlyph"
import { FirstStepsCard } from "../onboarding/FirstStepsCard"
import { useOnboarding } from "../onboarding/OnboardingProvider"
import "./dashboard-links.css"

type DrinkStatus = "too_young" | "mature" | "soon" | "overdue"

interface WineSummary {
  id: number
  name: string
  domaine?: string | null
  appellation?: string | null
  vintageYear?: number | null
  drinkFromYear?: number
  drinkToYear?: number
  color?: string
  quantityAvailable: number
  drinkStatus?: DrinkStatus
}

interface TastingSummary {
  id: number
  wineId: number
  wineName: string
  vintageYear?: number | null
  tastedAt: string
  ratingTenths?: number | null
  pairing?: string | null
}

interface DashboardData {
  year: number
  summary: {
    referenceCount: number
    bottlesCount: number
    purchaseValueCents: number
    matureBottles: number
    soonBottles: number
    youngBottles: number
    overdueBottles: number
  }
  byColor: Array<{ color: string; bottles: number }>
  priority: WineSummary | null
  drinkNow: WineSummary[]
  watch: WineSummary[]
  tooYoung: WineSummary[]
  allBottles: WineSummary[]
  recentAdditions: WineSummary[]
  recentTastings: TastingSummary[]
}

const COLOR_LABELS: Record<string, string> = {
  red: "Rouges",
  white: "Blancs",
  rose: "Rosés",
  orange: "Oranges",
  other: "Autres",
}

const COLOR_ORDER = ["red", "white", "rose", "orange", "other"] as const
const STATUS_RANK: Record<DrinkStatus, number> = { overdue: 0, soon: 1, mature: 2, too_young: 3 }

export function DashboardPage({ onOpenStatistics, onOpenAdvisor, onOpenCellar, onOpenBottle, onOpenQuiz, onOpenBingo, onOpenCalendar, onOpenHealth, onOpenScanner, onOpenCellarConfig }: {
  onOpenStatistics: () => void
  onOpenAdvisor: () => void
  onOpenCellar: (status?: DrinkStatus) => void
  onOpenBottle: (id: number) => void
  onOpenQuiz: () => void
  onOpenBingo: () => void
  onOpenCalendar: () => void
  onOpenHealth: () => void
  onOpenScanner: () => void
  onOpenCellarConfig: () => void
}) {
  const onboarding = useOnboarding()
  const [activity, setActivity] = useState<"additions" | "tastings">("additions")
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch("/api/dashboard", {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        signal,
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof payload.error === "string" ? payload.error : "Le tableau de bord est indisponible.")
      }
      setData(payload as DashboardData)
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return
      setError(caught instanceof Error ? caught.message : "Le tableau de bord est indisponible.")
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  if (loading) return <DashboardSkeleton />
  if (error || !data) {
    return (
      <div className="aura-content">
        <EmptyState
          title="Le tableau de bord ne répond pas"
          description={error ?? "Réessaie dans un instant."}
          action={<Button onClick={() => void load()}>Réessayer</Button>}
        />
      </div>
    )
  }

  const priorityWines = [...data.allBottles]
    .filter((wine) => wine.drinkStatus === "overdue" || wine.drinkStatus === "soon" || wine.drinkStatus === "mature")
    .sort((first, second) =>
      STATUS_RANK[first.drinkStatus ?? "mature"] - STATUS_RANK[second.drinkStatus ?? "mature"]
      || (first.drinkToYear ?? 9999) - (second.drinkToYear ?? 9999))
    .slice(0, 8)
  // Même classement que « À boire en priorité » : le plus urgent d’abord.
  const tonight = priorityWines[0] ?? null
  const totalBottles = data.summary.bottlesCount
  const colorEntries = COLOR_ORDER
    .map((key) => ({ key, bottles: data.byColor.find((item) => item.color === key)?.bottles ?? 0 }))
    .filter((item) => item.bottles > 0)

  return (
    <div className="aura-content vinora-home">
      <header className="vinora-home__heading">
        <p className="aura-eyebrow">CE SOIR · {formatToday()}</p>
        <h1 className="aura-h1">Qu’est-ce qu’on ouvre ?</h1>
      </header>

      <FirstStepsCard
        onOpenScanner={onOpenScanner}
        onOpenBottle={onOpenBottle}
        onOpenAdvisor={onOpenAdvisor}
        onOpenCalendar={onOpenCalendar}
        onOpenCellar3D={onOpenCellarConfig}
      />

      {tonight ? (
        <Card variant="hero" className="vinora-home__tonight" data-color={tonight.color ?? "other"}>
          <span className="vinora-hero-pill" data-status={tonight.drinkStatus ?? "mature"}><i aria-hidden="true" />{statusLabel(tonight.drinkStatus).toUpperCase()}</span>
          <div className="vinora-home__tonight-body">
            <div>
              <p className="vinora-dashboard__hero-name">{tonight.name}</p>
              <p className="aura-hero__meta">{[tonight.domaine, vintageLabel(tonight.vintageYear)].filter(Boolean).join(" · ") || "Référence enregistrée"}</p>
              <p className="aura-hero__meta">{[colorLabel(tonight.color), `${tonight.quantityAvailable} ${plural(tonight.quantityAvailable, "bouteille", "bouteilles")}`].join(" · ")}</p>
            </div>
            <BottleGlyph color={tonight.color} className="vinora-home__tonight-bottle" />
          </div>
          <TonightGauge wine={tonight} year={data.year} />
          <Button block onClick={onOpenAdvisor}>✦ Demander conseil pour ce soir</Button>
          <span className="vinora-home__link-line">ou <button type="button" className="vinora-home__link-light" onClick={() => onOpenBottle(tonight.id)}>ouvrir la fiche de ce vin</button></span>
        </Card>
      ) : onboarding.active ? null : (
        <Card variant="hero" className="vinora-home__tonight">
          <p className="aura-hero__eyebrow">VOTRE CAVE</p>
          <h2 className="aura-h2">Votre cave vous attend.</h2>
          <p className="aura-muted">Ajoutez votre premier vin pour le retrouver ici.</p>
          <Button block onClick={onOpenAdvisor}>Demander conseil pour ce soir</Button>
        </Card>
      )}

      <section className="vinora-home__alerts" aria-label="Alertes de garde">
        <button type="button" data-status="soon" onClick={() => onOpenCellar("soon")}>
          <strong className="aura-num">{data.summary.soonBottles}</strong>
          <span>À boire bientôt<small>{plural(data.summary.soonBottles, "bouteille", "bouteilles")}</small></span>
        </button>
        <button type="button" data-status="overdue" onClick={() => onOpenCellar("overdue")}>
          <strong className="aura-num">{data.summary.overdueBottles}</strong>
          <span>À boire vite<small>{plural(data.summary.overdueBottles, "bouteille", "bouteilles")}</small></span>
        </button>
      </section>

      <section className="vinora-home__section" aria-labelledby="cave-title">
        <div className="vinora-home__section-head">
          <h2 className="aura-h2" id="cave-title">Ma cave en un coup d’œil</h2>
          <button type="button" onClick={() => onOpenCellar()}>Voir tout</button>
        </div>
        <div className="vinora-home__cave">
          <div className="vinora-home__cave-top">
            <p className="vinora-home__big aura-num">{totalBottles}<small>{plural(totalBottles, "bouteille", "bouteilles")} · {data.summary.referenceCount} réf.</small></p>
            <p className="vinora-home__value"><span>Valeur d’achat</span><strong className="aura-num">{formatCurrency(data.summary.purchaseValueCents)}</strong></p>
          </div>
          {totalBottles > 0 ? (
            <>
              <div className="vinora-home__split" aria-hidden="true">
                {colorEntries.map((item) => <i key={item.key} data-color={item.key} style={{ width: `${(item.bottles / totalBottles) * 100}%` }} />)}
              </div>
              <ul className="vinora-home__legend">
                {colorEntries.map((item) => (
                  <li key={item.key} data-color={item.key}><i aria-hidden="true" />{COLOR_LABELS[item.key]} <strong className="aura-num">{item.bottles}</strong></li>
                ))}
              </ul>
            </>
          ) : <p className="aura-muted">La répartition apparaîtra avec les premières références.</p>}
        </div>
      </section>

      {priorityWines.length > 0 ? (
        <section className="vinora-home__section" aria-labelledby="priority-title">
          <div className="vinora-home__section-head">
            <h2 className="aura-h2" id="priority-title">À boire en priorité</h2>
            <button type="button" onClick={() => onOpenCellar()}>Tout voir</button>
          </div>
          <div className="aura-no-scrollbar vinora-home__rail" role="region" aria-label="Bouteilles à boire en priorité" tabIndex={0}>
            {priorityWines.map((wine) => (
              <button
                type="button"
                key={wine.id}
                className="vinora-home__card"
                data-color={wine.color ?? "other"}
                data-status={wine.drinkStatus ?? "mature"}
                onClick={() => onOpenBottle(wine.id)}
              >
                <span className="vinora-home__pill">{statusLabel(wine.drinkStatus)}</span>
                <strong className="aura-h3">{wine.name}</strong>
                <span className="vinora-home__card-sub">{[wine.domaine, vintageLabel(wine.vintageYear)].filter(Boolean).join(" · ") || "Référence enregistrée"}</span>
                <span className="vinora-home__qty aura-num">{wine.quantityAvailable}<small>bt.</small></span>
                <GaugeBar wine={wine} year={data.year} />
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <section className="vinora-home__section" aria-labelledby="activity-title">
        <h2 className="aura-h2" id="activity-title">Activité</h2>
        <Segmented
          label="Type d’activité"
          value={activity}
          onChange={setActivity}
          options={[{ value: "additions", label: "Derniers ajouts" }, { value: "tastings", label: "Dégustations" }]}
        />
        {activity === "additions" ? (
          data.recentAdditions.length > 0 ? (
            <div className="aura-stack">
              {data.recentAdditions.map((wine) => (
                <ListRow
                  key={wine.id}
                  title={wine.name}
                  subtitle={[wine.domaine, vintageLabel(wine.vintageYear)].filter(Boolean).join(" · ") || "Référence enregistrée"}
                  meta={<Badge tone="neutral">{wine.quantityAvailable} bt.</Badge>}
                  onClick={() => onOpenBottle(wine.id)}
                />
              ))}
            </div>
          ) : <p className="aura-muted">Vos nouvelles références apparaîtront ici.</p>
        ) : data.recentTastings.length > 0 ? (
          <div className="aura-stack">
            {data.recentTastings.map((tasting) => (
              <ListRow
                key={tasting.id}
                title={tasting.wineName}
                subtitle={[vintageLabel(tasting.vintageYear), tasting.pairing].filter(Boolean).join(" · ") || "Dégustation enregistrée"}
                meta={tasting.ratingTenths == null ? "" : `${(tasting.ratingTenths / 10).toFixed(1)}/10`}
                trailing={<time dateTime={tasting.tastedAt}>{formatDate(tasting.tastedAt)}</time>}
                onClick={() => onOpenBottle(tasting.wineId)}
              />
            ))}
          </div>
        ) : <p className="aura-muted">Vos dégustations s’afficheront ici.</p>}
      </section>

      <section className="vinora-home__section" aria-labelledby="discover-title">
        <h2 className="aura-h2" id="discover-title">Explorer ma cave</h2>
        <div className="vinora-home__extras" role="group" aria-label="Jeux et outils">
          <button type="button" onClick={onOpenQuiz}>
            <strong>Quiz du sommelier</strong>
            <span>Teste tes connaissances sur tes bouteilles</span>
          </button>
          <button type="button" onClick={onOpenBingo}>
            <strong>Bingo des cépages</strong>
            <span>Coche les cépages au fil des dégustations</span>
          </button>
          <button type="button" onClick={onOpenCalendar}>
            <strong>Calendrier de garde</strong>
            <span>Vois les années où tout se boit</span>
          </button>
          <button type="button" onClick={onOpenHealth}>
            <strong>Santé de la cave</strong>
            <span>Découvre ses forces et ses manques</span>
          </button>
        </div>
      </section>

      <Button variant="outline" block onClick={onOpenStatistics}>Voir les statistiques</Button>

      <PwaInstallCard
        appName="VINORA"
        title="Emportez VINORA avec vous"
        description="Installez l’application pour y accéder depuis votre écran d’accueil."
      />
    </div>
  )
}

function TonightGauge({ wine, year }: { wine: WineSummary; year: number }) {
  const from = wine.drinkFromYear
  const to = wine.drinkToYear
  if (from == null || to == null || to <= from) return null
  const min = Math.min(from, year) - 1
  const span = Math.max(1, Math.max(to, year) + 1 - min)
  const position = (value: number) => Math.max(0, Math.min(100, ((value - min) / span) * 100))
  return (
    <div className="vinora-home__tgauge">
      <div className="vinora-home__tgauge-track" role="img" aria-label={`Fenêtre de garde : ${from} à ${to}`}>
        <i style={{ left: `${position(from)}%`, width: `${Math.max(2, position(to) - position(from))}%` }} />
        <b style={{ left: `${position(year)}%` }} />
      </div>
      <div className="vinora-home__tgauge-labels"><span>{from}</span><em>Fin de garde en {to}</em><span>{to}</span></div>
    </div>
  )
}

function WindowBar({ wine, year }: { wine: WineSummary; year: number }) {
  const from = wine.drinkFromYear
  const to = wine.drinkToYear
  if (from == null || to == null || to <= from) return null
  const progress = Math.max(0, Math.min(1, (year - from) / (to - from)))
  const position = `${progress * 100}%`
  return (
    <div className="vinora-dashboard__window">
      <div className="vinora-dashboard__window-track" role="img" aria-label={`Fenêtre de garde : ${from} à ${to}`}>
        <div className="vinora-dashboard__window-fill" style={{ width: position }} />
        <span className="vinora-dashboard__window-now" style={{ left: position }} />
      </div>
      <div className="vinora-dashboard__window-labels">
        <span>{from}</span>
        <span>{to}</span>
      </div>
    </div>
  )
}

function GaugeBar({ wine, year }: { wine: WineSummary; year: number }) {
  const from = wine.drinkFromYear
  const to = wine.drinkToYear
  if (from == null || to == null) return null
  const min = Math.min(from, year) - 2
  const span = Math.max(1, Math.max(to, year) + 2 - min)
  const position = (value: number) => ((value - min) / span) * 100
  return (
    <span className="vinora-home__gauge">
      <span className="vinora-home__gauge-bar" aria-hidden="true">
        <i style={{ left: `${position(from)}%`, width: `${Math.max(2, position(to) - position(from))}%` }} />
        <b style={{ left: `${position(year)}%` }} />
      </span>
      <span className="vinora-home__gauge-years"><span>{from}</span><span>{to}</span></span>
    </span>
  )
}

function DashboardSkeleton() {
  return (
    <div className="aura-content vinora-home" aria-live="polite" aria-busy="true">
      <Skeleton width="40%" height={14} />
      <Skeleton width="78%" height={34} />
      <Skeleton height={210} />
      <Skeleton height={64} />
      <Skeleton lines={3} height={48} />
      <span className="aura-sr-only">Chargement du tableau de bord</span>
    </div>
  )
}

function vintageLabel(vintage?: number | null) {
  return vintage == null ? null : `${vintage}`
}

function statusLabel(status?: DrinkStatus) {
  switch (status) {
    case "soon": return "À surveiller"
    case "mature": return "À maturité"
    case "too_young": return "Trop jeune"
    case "overdue": return "À boire vite"
    default: return "À découvrir"
  }
}

function colorLabel(color?: string) {
  if (!color) return "—"
  const labels: Record<string, string> = {
    red: "Rouge",
    white: "Blanc",
    rose: "Rosé",
    orange: "Orange",
    other: "Autre",
  }
  return labels[color] ?? "Autre"
}

function plural(count: number, singular: string, pluralForm: string) {
  return count === 1 ? singular : pluralForm
}

function formatCurrency(cents: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100)
}

function formatToday() {
  return new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" }).format(new Date()).toUpperCase()
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(new Date(value))
}
