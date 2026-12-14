import { useEffect, useMemo, useRef, useState } from "react"
import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  Legend,
  LinearScale,
  Tooltip,
} from "chart.js"
import { Badge, Button, Card, ChevronRightIcon, EmptyState, Input, ListRow, Skeleton, Stat } from "../../aura/react"

Chart.register(ArcElement, BarController, BarElement, CategoryScale, DoughnutController, Legend, LinearScale, Tooltip)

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

const COLOR_LABELS: Record<string, string> = {
  red: "Rouge",
  white: "Blanc",
  rose: "Rosé",
  orange: "Orange",
  other: "Autre",
}

export function StatisticsPage({ onBack }: { onBack: () => void }) {
  const today = new Date()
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

  const colors = useMemo(() => (data?.byColor ?? []).map((item) => ({
    label: COLOR_LABELS[item.color] ?? "Autre",
    value: item.bottles,
  })), [data?.byColor])
  const bottlesPurchased = data?.spendByYear.reduce((sum, item) => sum + item.bottlesPurchased, 0) ?? 0

  if (loading) return <StatisticsSkeleton />
  if (error || !data) {
    return <div className="aura-content"><EmptyState title="Statistiques indisponibles" description={error ?? "Réessaie dans un instant."} action={<Button onClick={() => setReload((value) => value + 1)}>Réessayer</Button>} /></div>
  }

  return (
    <div className="aura-content vinora-statistics">
      <header className="vinora-statistics__heading">
        <Button
          variant="ghost"
          size="sm"
          className="vinora-back"
          icon={<ChevronRightIcon size={16} className="vinora-back__arrow" />}
          onClick={onBack}
        >
          Accueil
        </Button>
        <p className="aura-eyebrow">VOTRE CAVE</p>
        <h1 className="aura-h1">Statistiques</h1>
      </header>

      <div className="vinora-statistics__range">
        <Input label="Du" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        <Input label="Au" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
      </div>

      <div className="vinora-dashboard__stats" aria-label="Résumé statistique">
        <Stat label="Valeur en cave" value={formatCurrency(data.stock.purchaseValueCents)} hint={`${data.stock.bottlesCount} bouteilles`} />
        <Stat label="Dépenses période" value={formatCurrency(data.spend.spendCents)} hint="achats enregistrés" />
        <Stat label="Achetées" value={bottlesPurchased} hint="sur la période" />
      </div>

      <section className="vinora-statistics__section" aria-labelledby="tasting-summary-title">
        <h2 className="aura-h3" id="tasting-summary-title">Dégustations</h2>
        <div className="aura-stack">
          <ListRow title="Bouteilles consommées" meta={String(data.tastingSummary.bottlesConsumed)} />
          <ListRow title="Note moyenne" meta={data.tastingSummary.averageRatingTenths == null ? "Aucune note" : `${(data.tastingSummary.averageRatingTenths / 10).toFixed(1)}/10`} />
        </div>
      </section>

      <section className="vinora-statistics__section" aria-labelledby="spend-chart-title">
        <div className="vinora-dashboard__section-heading">
          <h2 className="aura-h3" id="spend-chart-title">Dépenses par année</h2>
          <span className="aura-small">EUR</span>
        </div>
        {data.spendByYear.length > 0 ? (
          <>
            <Card variant="flat" className="vinora-statistics__chart-card">
              <BarChart labels={data.spendByYear.map((item) => item.year)} values={data.spendByYear.map((item) => item.spendCents / 100)} />
            </Card>
            <AccessibleRows items={data.spendByYear.map((item) => ({ label: item.year, value: `${formatCurrency(item.spendCents)} · ${item.bottlesPurchased} achetées` }))} />
          </>
        ) : <p className="aura-muted">Aucun achat sur cette période.</p>}
      </section>

      <section className="vinora-statistics__section" aria-labelledby="color-chart-title">
        <h2 className="aura-h3" id="color-chart-title">Stock par couleur</h2>
        {colors.some((item) => item.value > 0) ? (
          <div className="vinora-statistics__distribution">
            <Card variant="flat" className="vinora-statistics__chart-card vinora-statistics__donut-card">
              <DoughnutChart labels={colors.map((item) => item.label)} values={colors.map((item) => item.value)} />
            </Card>
            <AccessibleRows items={colors.map((item) => ({ label: item.label, value: `${item.value} bouteilles` }))} />
          </div>
        ) : <p className="aura-muted">Ajoute des bouteilles pour voir leur répartition.</p>}
      </section>

      <section className="vinora-statistics__section" aria-labelledby="region-title">
        <h2 className="aura-h3" id="region-title">Régions représentées</h2>
        <AccessibleRows items={data.byRegion.map((item) => ({ label: item.region, value: `${item.bottles} bt.` }))} empty="Aucune région renseignée." />
      </section>

      <section className="vinora-statistics__section" aria-labelledby="vintage-title">
        <h2 className="aura-h3" id="vintage-title">Millésimes en cave</h2>
        <AccessibleRows items={data.byVintage.map((item) => ({ label: item.vintage, value: `${item.bottles} bt.` }))} empty="Aucun millésime en stock." />
      </section>

      <section className="vinora-statistics__section" aria-labelledby="domains-title">
        <h2 className="aura-h3" id="domains-title">Domaines les plus représentés</h2>
        <AccessibleRows items={data.topDomains.map((item) => ({ label: item.domaine, value: `${item.bottles} bt.` }))} empty="Aucun domaine renseigné." />
      </section>
      <p className="aura-hint">La valeur en cave est calculée au prix d’achat connu du stock restant, pas à une estimation de marché.</p>
    </div>
  )
}

function BarChart({ labels, values }: { labels: string[]; values: number[] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current
    const context = element?.getContext("2d")
    if (!element || !context) return
    // Un essai précédent peut avoir laissé une instance partielle sur le canvas
    // (par exemple si un contrôleur n'était pas enregistré) : on la libère.
    Chart.getChart(element)?.destroy()
    const color = chartColor("--aura-accent-solid")
    const ink = chartColor("--aura-ink-3")
    const line = chartColor("--aura-line")
    const chart = new Chart(context, {
      type: "bar",
      data: { labels, datasets: [{ data: values, backgroundColor: color, borderRadius: 8, maxBarThickness: 44 }] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (context) => formatCurrency(Number(context.raw) * 100) } } },
        scales: {
          x: { ticks: { color: ink }, grid: { display: false } },
          y: { beginAtZero: true, ticks: { color: ink, callback: (value) => formatCompactCurrency(Number(value)) }, grid: { color: line } },
        },
      },
    })
    return () => chart.destroy()
  }, [labels, values])

  return <div className="vinora-statistics__chart"><canvas ref={canvas} aria-hidden="true" /></div>
}

function DoughnutChart({ labels, values }: { labels: string[]; values: number[] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current
    const context = element?.getContext("2d")
    if (!element || !context) return
    // Même garde que pour le graphique en barres : un canvas déjà réservé
    // empêcherait Chart.js de recréer le graphique au prochain rendu.
    Chart.getChart(element)?.destroy()
    const colors = ["--aura-accent-solid", "--aura-success", "--aura-warn", "--aura-info", "--aura-ink-3"]
      .map((token) => chartColor(token))
    const border = chartColor("--aura-surface")
    const chart = new Chart(context, {
      type: "doughnut",
      data: { labels, datasets: [{ data: values, backgroundColor: colors, borderColor: border, borderWidth: 3, hoverOffset: 4 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: "68%", plugins: { legend: { display: false } } },
    })
    return () => chart.destroy()
  }, [labels, values])

  return <div className="vinora-statistics__chart vinora-statistics__chart--donut"><canvas ref={canvas} aria-hidden="true" /></div>
}

function AccessibleRows({ items, empty }: { items: Array<{ label: string; value: string }>; empty?: string }) {
  if (items.length === 0) return <p className="aura-muted">{empty ?? "Aucune donnée sur cette période."}</p>
  return <div className="aura-stack">{items.map((item) => <ListRow key={item.label} title={item.label} meta={item.value} />)}</div>
}

function StatisticsSkeleton() {
  return <div className="aura-content vinora-statistics" aria-busy="true"><Skeleton width="45%" height={15} /><Skeleton width="60%" height={34} /><Skeleton height={78} /><Skeleton height={220} /><Skeleton lines={3} height={42} /><span className="aura-sr-only">Chargement des statistiques</span></div>
}

/* Canvas 2D n'interprète pas les variables CSS : on laisse le navigateur
   résoudre le token (y compris les color-mix()) avant de le donner à Chart.js. */
function chartColor(token: string) {
  const probe = document.createElement("span")
  probe.style.color = `var(${token})`
  document.body.appendChild(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  return color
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
