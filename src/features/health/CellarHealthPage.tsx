import { useCallback, useEffect, useState } from "react"
import { BackButton } from "../../BackButton"
import { Badge, Button, Card, EmptyState, Skeleton } from "../../aura/react"
import "./health.css"

interface HealthDimension {
  key: string
  label: string
  score: number
  value: string
  target: string
  advice: string
}

interface CellarHealth {
  score: number
  grade: string
  summary: string
  bottlesCount: number
  referencesCount: number
  dimensions: HealthDimension[]
}

export function CellarHealthPage({ onBack, onOpenCalendar }: {
  onBack: () => void
  onOpenCalendar: () => void
}) {
  const [data, setData] = useState<CellarHealth | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch("/api/cellar-health", {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        signal,
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof payload.error === "string" ? payload.error : "Le bilan est indisponible.")
      }
      setData(payload as CellarHealth)
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return
      setError(caught instanceof Error ? caught.message : "Le bilan est indisponible.")
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  return (
    <div className="aura-content vinora-health">
      <BackButton onClick={onBack} />
      <header className="vinora-health__heading">
        <p className="aura-eyebrow">CAVE · BILAN</p>
        <h1 className="aura-h1">La santé de ta cave</h1>
        <p className="aura-muted">Un aperçu de sa diversité et de son équilibre, calculé à partir de tes bouteilles en stock.</p>
      </header>

      {loading ? (
        <div aria-live="polite" aria-busy="true" className="aura-stack">
          <Skeleton height={190} />
          <Skeleton lines={4} height={40} />
          <span className="aura-sr-only">Calcul du bilan</span>
        </div>
      ) : error || !data ? (
        <EmptyState
          title="Le bilan ne s’affiche pas"
          description={error ?? "Réessaie dans un instant."}
          action={<Button onClick={() => void load()}>Réessayer</Button>}
        />
      ) : (
        <>
          <Card variant="hero" className="vinora-health__hero">
            <Gauge score={data.score} />
            <div className="vinora-health__hero-body">
              <Badge tone={data.score >= 60 ? "success" : "neutral"}>{data.grade}</Badge>
              <p className="vinora-health__summary">{data.summary}</p>
              <div className="vinora-health__figures">
                <span><strong className="aura-num">{data.bottlesCount}</strong> bouteilles</span>
                <span><strong className="aura-num">{data.referencesCount}</strong> référence{data.referencesCount > 1 ? "s" : ""}</span>
              </div>
            </div>
          </Card>

          <section aria-labelledby="health-details">
            <h2 className="aura-h2" id="health-details">Les six repères</h2>
            <div className="vinora-health__dimensions">
              {data.dimensions.map((dimension) => (
                <div className="vinora-health__dimension" key={dimension.key}>
                  <div className="vinora-health__row">
                    <strong>{dimension.label}</strong>
                    <span className="aura-num">{dimension.score}/100</span>
                  </div>
                  <div
                    className="vinora-health__bar"
                    role="img"
                    aria-label={`${dimension.label} : ${dimension.value}, objectif ${dimension.target}`}
                  >
                    <i data-level={level(dimension.score)} style={{ width: `${dimension.score}%` }} />
                  </div>
                  <div className="vinora-health__meta">
                    <span>{dimension.value}</span>
                    <span>Objectif : {dimension.target}</span>
                  </div>
                  {dimension.score < 100 ? <p className="aura-small">{dimension.advice}</p> : null}
                </div>
              ))}
            </div>
          </section>

          <Button variant="outline" block onClick={onOpenCalendar}>Voir le calendrier de garde</Button>
          <p className="aura-hint">
            Ces repères sont des indicateurs personnels, pas des notes de qualité : une cave très spécialisée peut tout à fait être excellente.
          </p>
        </>
      )}
    </div>
  )
}

function level(score: number) {
  if (score >= 75) return "high"
  if (score >= 40) return "medium"
  return "low"
}

function Gauge({ score }: { score: number }) {
  const radius = 52
  const circumference = 2 * Math.PI * radius
  const offset = circumference * (1 - Math.max(0, Math.min(100, score)) / 100)
  return (
    <div className="vinora-health__gauge">
      <svg viewBox="0 0 128 128" role="img" aria-label={`Score de santé : ${score} sur 100`}>
        <circle className="vinora-health__gauge-track" cx="64" cy="64" r={radius} />
        <circle
          className="vinora-health__gauge-value"
          cx="64"
          cy="64"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform="rotate(-90 64 64)"
        />
      </svg>
      <div className="vinora-health__gauge-label">
        <strong className="aura-num">{score}</strong>
        <span>sur 100</span>
      </div>
    </div>
  )
}
