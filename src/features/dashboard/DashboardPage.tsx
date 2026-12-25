import { useCallback, useEffect, useState } from "react"
import { Badge, Button, Card, EmptyState, ListRow, Segmented, Skeleton } from "../../aura/react"
import { PwaInstallCard } from "../../aura/react"
import { BottleGlyph } from "../../shared/BottleGlyph"
import { FirstStepsCard } from "../onboarding/FirstStepsCard"
import { useOnboarding } from "../onboarding/OnboardingProvider"
import { DRINK_STATUS_LABELS, FAMILY_LABELS, FAMILY_ORDER, drinkAdvice, gaugePoint, gaugeSpan, wineFamily, yearScale, type DrinkStatus, type WineFamily, type YearScale } from "../../shared/wine-display"
import "./dashboard-links.css"

interface WineSummary {
  id: number
  name: string
  domaine?: string | null
  appellation?: string | null
  vintageYear?: number | null
  drinkFromYear?: number
  drinkToYear?: number
  color?: string
  wineType?: string
  locationName?: string | null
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
  byFamily: Array<{ family: WineFamily; bottles: number }>
  priority: WineSummary | null
  drinkNow: WineSummary[]
  watch: WineSummary[]
  tooYoung: WineSummary[]
  allBottles: WineSummary[]
  recentAdditions: WineSummary[]
  recentTastings: TastingSummary[]
}

const STATUS_RANK: Record<DrinkStatus, number> = { overdue: 0, soon: 1, mature: 2, too_young: 3 }

export function DashboardPage({ onOpenStatistics, onOpenAdvisor, onOpenCellar, onOpenBottle, onTasteBottle, onOpenBadges, onOpenQuiz, onOpenBingo, onOpenCalendar, onOpenHealth, onOpenScanner, onOpenCellarConfig }: {
  onOpenStatistics: () => void
  onOpenAdvisor: () => void
  onOpenCellar: (status?: DrinkStatus) => void
  onOpenBottle: (id: number) => void
  onTasteBottle: (id: number) => void
  onOpenBadges: () => void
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
  // La première est déjà dans la carte du haut.
  const nextWines = priorityWines.slice(1)
  const scale = yearScale(nextWines, data.year)
  const familyEntries = FAMILY_ORDER
    .map((key) => ({ key, bottles: data.byFamily.find((item) => item.family === key)?.bottles ?? 0 }))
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

      {/* Deux colonnes sur tablette horizontale ; ailleurs ces blocs s’effacent (display: contents). */}
      <div className="vinora-home__col">
      {tonight ? (
        <Card variant="hero" className="vinora-home__tonight" data-color={tonight.color ?? "other"}>
          <span className="vinora-hero-pill" data-status={tonight.drinkStatus ?? "mature"}><i aria-hidden="true" />{DRINK_STATUS_LABELS[tonight.drinkStatus ?? "mature"].toUpperCase()}</span>
          <div className="vinora-home__tonight-body">
            <div>
              <p className="vinora-dashboard__hero-name">{tonight.name}</p>
              <p className="aura-hero__meta">{[tonight.domaine, vintageLabel(tonight.vintageYear)].filter(Boolean).join(" · ") || "Référence enregistrée"}</p>
              <p className="aura-hero__meta">{[FAMILY_LABELS[wineFamily(tonight.color, tonight.wineType)].one, `${tonight.quantityAvailable} ${plural(tonight.quantityAvailable, "bouteille", "bouteilles")}`, tonight.locationName].filter(Boolean).join(" · ")}</p>
            </div>
            <BottleGlyph color={tonight.color} className="vinora-home__tonight-bottle" />
          </div>
          <TonightGauge wine={tonight} year={data.year} />
          <Button block onClick={() => onTasteBottle(tonight.id)}>Ouvrir cette bouteille</Button>
          <div className="vinora-home__links">
            <button type="button" className="vinora-home__link-light" onClick={() => onOpenBottle(tonight.id)}>Voir la fiche</button>
            <button type="button" className="vinora-home__link-light" onClick={onOpenAdvisor}>Demander conseil</button>
          </div>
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

      <section className="vinora-home__section vinora-home__cave-section" aria-labelledby="cave-title">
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
                {familyEntries.map((item) => <i key={item.key} data-color={item.key} style={{ width: `${(item.bottles / totalBottles) * 100}%` }} />)}
              </div>
              <ul className="vinora-home__legend">
                {familyEntries.map((item) => (
                  <li key={item.key} data-color={item.key}><i aria-hidden="true" />{FAMILY_LABELS[item.key].many} <strong className="aura-num">{item.bottles}</strong></li>
                ))}
              </ul>
            </>
          ) : <p className="aura-muted">La répartition apparaîtra avec les premières références.</p>}
        </div>
      </section>

      </div>

      <div className="vinora-home__col">
      {nextWines.length > 0 ? (
        <section className="vinora-home__section" aria-labelledby="priority-title">
          <div className="vinora-home__section-head">
            <h2 className="aura-h2" id="priority-title">À boire en priorité</h2>
            <button type="button" onClick={() => onOpenCellar()}>Tout voir</button>
          </div>
          <div className="aura-no-scrollbar vinora-home__rail" role="region" aria-label="Bouteilles à boire en priorité" tabIndex={0}>
            {nextWines.map((wine) => (
              <button
                type="button"
                key={wine.id}
                className="vinora-home__card"
                data-color={wineFamily(wine.color, wine.wineType)}
                data-status={wine.drinkStatus ?? "mature"}
                onClick={() => onOpenBottle(wine.id)}
              >
                <span className="vinora-home__pill">{DRINK_STATUS_LABELS[wine.drinkStatus ?? "mature"]}</span>
                <strong className="aura-h3">{wine.name}</strong>
                <span className="vinora-home__card-sub">{[wine.domaine, vintageLabel(wine.vintageYear)].filter(Boolean).join(" · ") || "Référence enregistrée"}</span>
                <span className="vinora-home__qty aura-num">{wine.quantityAvailable}<small>bt.</small></span>
                <GaugeBar wine={wine} year={data.year} scale={scale} />
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <section className="vinora-home__section" aria-labelledby="discover-title">
        <h2 className="aura-h2" id="discover-title">Explorer ma cave</h2>
        <div className="vinora-home__extras" role="group" aria-label="Jeux et outils">
          <button type="button" onClick={onOpenCalendar}><strong>Calendrier de garde</strong><span>Quoi boire, année par année</span></button>
          <button type="button" onClick={onOpenStatistics}><strong>Statistiques</strong><span>Dépenses et valeur</span></button>
          <button type="button" onClick={onOpenHealth}><strong>Santé de la cave</strong><span>Forces et manques</span></button>
          <button type="button" onClick={onOpenBadges}><strong>Atlas des régions</strong><span>Vos badges</span></button>
          <button type="button" onClick={onOpenQuiz}><strong>Quiz du sommelier</strong><span>Sur vos bouteilles</span></button>
          <button type="button" onClick={onOpenBingo}><strong>Bingo des cépages</strong><span>Au fil des dégustations</span></button>
        </div>
      </section>

      <section className="vinora-home__section" aria-labelledby="activity-title">
        <h2 className="aura-h2" id="activity-title">{data.recentTastings.length > 0 ? "Activité" : "Derniers ajouts"}</h2>
        {data.recentTastings.length > 0 ? <Segmented
          label="Type d’activité"
          value={activity}
          onChange={setActivity}
          options={[{ value: "additions", label: "Derniers ajouts" }, { value: "tastings", label: "Dégustations" }]}
        /> : null}
        {activity === "additions" ? (
          data.recentAdditions.length > 0 ? (
            <div className="aura-stack">
              {data.recentAdditions.slice(0, 3).map((wine) => (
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
            {data.recentTastings.slice(0, 3).map((tasting) => (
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

      </div>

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
  if (from == null || to == null) return null
  const scale = yearScale([wine], year)
  const bar = gaugeSpan(from, to, scale)
  return (
    <>
      <p>{drinkAdvice(wine.drinkStatus ?? "mature", from, to, year)}</p>
      <div className="vinora-home__tgauge">
        <div className="vinora-home__tgauge-track" role="img" aria-label={`Fenêtre de garde : ${from} à ${to}, nous sommes en ${year}`}>
          <i style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />
          <b style={{ left: `${gaugePoint(year, scale)}%` }} />
        </div>
        <div className="vinora-home__tgauge-labels"><span>Garde {from}–{to}</span><em>Aujourd’hui {year}</em></div>
      </div>
    </>
  )
}

function GaugeBar({ wine, year, scale }: { wine: WineSummary; year: number; scale: YearScale }) {
  const from = wine.drinkFromYear
  const to = wine.drinkToYear
  if (from == null || to == null) return null
  const bar = gaugeSpan(from, to, scale)
  return (
    <span className="vinora-home__gauge">
      <span className="vinora-home__gauge-bar" aria-hidden="true">
        <i style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />
        <b style={{ left: `${gaugePoint(year, scale)}%` }} />
      </span>
      <span className="vinora-home__gauge-years"><span>Garde</span><span>{from}–{to}</span></span>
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
