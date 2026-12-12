import { useCallback, useEffect, useState } from "react"
import { Badge, Button, Card, EmptyState, ListRow, Skeleton, Stat } from "../../aura/react"
import { PushCard } from "../../aura/notify/react"
import { PwaInstallCard } from "../../aura/react"
import { announceInventoryChanged } from "../../shared/app-events"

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

export function DashboardPage({ onOpenStatistics, onOpenAdvisor }: { onOpenStatistics: () => void; onOpenAdvisor: () => void }) {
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

  const priority = data.priority

  return (
    <div className="aura-content vinora-dashboard">
      <header className="vinora-dashboard__heading">
        <p className="aura-eyebrow">VOTRE CAVE · {data.year}</p>
        <h1 className="aura-h1">Le bon vin, au bon moment.</h1>
      </header>

      <div className="vinora-dashboard__stats" aria-label="Résumé de la cave">
        <Stat label="Bouteilles" value={data.summary.bottlesCount} hint="en stock" />
        <Stat label="Références" value={data.summary.referenceCount} hint="dans la cave" />
        <Stat label="Valeur d’achat" value={formatCurrency(data.summary.purchaseValueCents)} hint="du stock restant" />
      </div>

      <Card variant="hero" className="vinora-dashboard__hero">
        <p className="vinora-welcome__eyebrow">À DÉGUSTER</p>
        {priority ? (
          <>
            <div className="vinora-dashboard__priority">
              <div>
                <h2 className="aura-h2">{priority.name}</h2>
                <p className="aura-muted">
                  {[priority.domaine, vintageLabel(priority.vintageYear)].filter(Boolean).join(" · ")}
                </p>
              </div>
              <Badge tone={priority.drinkStatus === "soon" ? "warn" : "success"}>
                {priority.drinkStatus === "soon" ? "À boire bientôt" : "À maturité"}
              </Badge>
            </div>
            <p className="vinora-dashboard__stock">
              {priority.quantityAvailable} {plural(priority.quantityAvailable, "bouteille", "bouteilles")} disponible{priority.quantityAvailable > 1 ? "s" : ""}
              {priority.drinkToYear ? ` · fenêtre jusqu’en ${priority.drinkToYear}` : ""}
            </p>
          </>
        ) : (
          <div className="vinora-dashboard__priority-empty">
            <h2 className="aura-h2">Tout peut encore attendre.</h2>
            <p className="aura-muted">Aucune bouteille en stock n’est actuellement dans sa fenêtre de dégustation.</p>
          </div>
        )}
      </Card>

      <section className="vinora-dashboard__section" aria-labelledby="drink-now-title">
        <div className="vinora-dashboard__section-heading">
          <h2 className="aura-h3" id="drink-now-title">À maturité</h2>
          <Badge tone="success">{data.summary.matureBottles}</Badge>
        </div>
        <WineRows wines={data.drinkNow} empty="Aucune bouteille dans cette fenêtre pour le moment." />
      </section>

      <section className="vinora-dashboard__section" aria-labelledby="watch-title">
        <div className="vinora-dashboard__section-heading">
          <h2 className="aura-h3" id="watch-title">À surveiller</h2>
          <Badge tone="warn">{data.summary.soonBottles}</Badge>
        </div>
        <WineRows wines={data.watch} empty="Rien n’approche de la fin de sa garde." />
      </section>

      <section className="vinora-dashboard__section" aria-labelledby="young-title">
        <div className="vinora-dashboard__section-heading">
          <h2 className="aura-h3" id="young-title">Encore trop jeunes</h2>
          <Badge tone="neutral">{data.summary.youngBottles}</Badge>
        </div>
        <WineRows wines={data.tooYoung} empty="Aucune bouteille à laisser vieillir." />
      </section>

      <section className="vinora-dashboard__section" aria-labelledby="color-title">
        <h2 className="aura-h3" id="color-title">Répartition par couleur</h2>
        <div className="vinora-dashboard__colors">
          {data.byColor.length > 0 ? data.byColor.map((item) => (
            <span className="vinora-dashboard__color" key={item.color}>
              <span>{COLOR_LABELS[item.color] ?? "Autres"}</span>
              <strong className="aura-num">{item.bottles}</strong>
            </span>
          )) : <p className="aura-muted">La répartition apparaîtra avec les premières références.</p>}
        </div>
      </section>

      <Button variant="outline" block onClick={onOpenStatistics}>Voir les statistiques</Button>
      <Button variant="ghost" block onClick={onOpenAdvisor}>Demander conseil pour ce soir</Button>

      <section className="vinora-dashboard__section" aria-labelledby="additions-title">
        <h2 className="aura-h3" id="additions-title">Derniers ajouts</h2>
        <WineRows wines={data.recentAdditions} empty="Vos nouvelles références apparaîtront ici." neutral />
      </section>

      <section className="vinora-dashboard__section" aria-labelledby="tastings-title">
        <h2 className="aura-h3" id="tastings-title">Dernières dégustations</h2>
        {data.recentTastings.length > 0 ? (
          <div className="aura-stack">
            {data.recentTastings.map((tasting) => (
              <ListRow
                key={tasting.id}
                title={tasting.wineName}
                subtitle={[vintageLabel(tasting.vintageYear), tasting.pairing].filter(Boolean).join(" · ") || "Dégustation enregistrée"}
                meta={tasting.ratingTenths == null ? "" : `${(tasting.ratingTenths / 10).toFixed(1)}/10`}
                trailing={<time dateTime={tasting.tastedAt}>{formatDate(tasting.tastedAt)}</time>}
              />
            ))}
          </div>
        ) : <p className="aura-muted">Vos dégustations s’afficheront ici.</p>}
      </section>

      <PwaInstallCard
        appName="VINORA"
        title="Emportez VINORA avec vous"
        description="Installez l’application pour y accéder depuis votre écran d’accueil."
      />

      <section className="vinora-dashboard__section" aria-labelledby="push-title">
        <h2 className="aura-h3" id="push-title">Notifications</h2>
        <PushCard appName="VINORA" apiBase="/api" onEnabled={announceInventoryChanged} />
      </section>
    </div>
  )
}

function WineRows({ wines, empty, neutral = false }: { wines: WineSummary[]; empty: string; neutral?: boolean }) {
  if (wines.length === 0) return <p className="aura-muted vinora-dashboard__empty">{empty}</p>
  return (
    <div className="aura-stack">
      {wines.map((wine) => (
        <ListRow
          key={wine.id}
          title={wine.name}
          subtitle={[wine.domaine, vintageLabel(wine.vintageYear)].filter(Boolean).join(" · ") || "Référence enregistrée"}
          meta={<Badge tone={neutral ? "neutral" : wine.drinkStatus === "soon" ? "warn" : wine.drinkStatus === "too_young" ? "neutral" : "success"}>{wine.quantityAvailable} bt.</Badge>}
          trailing={wine.drinkToYear ? `jusqu’en ${wine.drinkToYear}` : undefined}
        />
      ))}
    </div>
  )
}

function DashboardSkeleton() {
  return (
    <div className="aura-content vinora-dashboard" aria-live="polite" aria-busy="true">
      <Skeleton width="40%" height={14} />
      <Skeleton width="78%" height={34} />
      <div className="vinora-dashboard__stats">
        <Skeleton height={78} />
        <Skeleton height={78} />
        <Skeleton height={78} />
      </div>
      <Skeleton height={170} />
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

function formatDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(new Date(value))
}
