import { useState, type FormEvent } from "react"
import { Badge, Button, Card, ChevronRightIcon, EmptyState, Textarea } from "../../aura/react"

interface Recommendation {
  id: number
  name: string
  domaine: string | null
  appellation: string | null
  region: string | null
  color: string
  wineType: string
  vintageYear: number | null
  quantityAvailable: number
  drinkStatus: "mature" | "soon"
  reasons: string[]
}

export function AdvisorPage({ onOpenBottle, onBack }: { onOpenBottle: (id: number) => void; onBack: () => void }) {
  const [occasion, setOccasion] = useState("Plateau de fromages")
  const [recommendations, setRecommendations] = useState<Recommendation[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loading) return
    setLoading(true)
    setError(null)
    try {
      const response = await fetch("/api/recommendations", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ occasion }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Impossible de chercher une suggestion.")
      setRecommendations((payload.recommendations ?? []) as Recommendation[])
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible de chercher une suggestion.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="aura-content vinora-advisor">
      <Button
        variant="ghost"
        size="sm"
        className="vinora-back"
        icon={<ChevronRightIcon size={16} className="vinora-back__arrow" />}
        onClick={onBack}
      >
        Accueil
      </Button>
      <header className="vinora-advisor__heading">
        <p className="aura-eyebrow">CONSEILLER DE DÉGUSTATION</p>
        <h1 className="aura-h1">Que boit-on ce soir ?</h1>
        <p className="aura-muted">Des suggestions calculées à partir de ton stock, de la fenêtre de garde et de tes appréciations.</p>
      </header>

      <form className="vinora-form" onSubmit={(event) => void submit(event)}>
        <Textarea
          label="Repas ou occasion"
          value={occasion}
          onChange={(event) => setOccasion(event.target.value)}
          placeholder="Ex. plateau de fromages, poisson grillé…"
          maxLength={400}
          rows={3}
          required
        />
        <Button type="submit" loading={loading}>Proposer des bouteilles</Button>
      </form>

      <p className="aura-hint vinora-advisor__hint">Le conseiller utilise des règles locales : tes notes personnelles ne quittent pas l’appareil.</p>

      {error ? <p className="aura-error-text" role="alert">{error}</p> : null}

      {recommendations != null ? recommendations.length > 0 ? (
        <section className="vinora-advisor__results" aria-labelledby="advisor-results-title">
          <div className="vinora-dashboard__section-heading">
            <h2 className="aura-h3" id="advisor-results-title">Suggestions disponibles</h2>
            <Badge tone="neutral">{recommendations.length}</Badge>
          </div>
          {recommendations.map((wine, index) => (
            <Card variant="flat" className="vinora-advisor__result" key={wine.id}>
              <div className="vinora-advisor__result-heading">
                <div className="vinora-advisor__result-title">
                  <span className="vinora-advisor__rank" aria-hidden="true">{index + 1}</span>
                  <div>
                    <h3 className="aura-h3"><span className="aura-sr-only">Option {index + 1} : </span>{wine.name}</h3>
                    <p className="aura-muted">{[wine.domaine, wine.appellation, wine.vintageYear ?? "Sans millésime"].filter(Boolean).join(" · ")}</p>
                  </div>
                </div>
                <Badge tone={wine.drinkStatus === "soon" ? "warn" : "success"}>{wine.drinkStatus === "soon" ? "À boire bientôt" : "À maturité"}</Badge>
              </div>
              <p className="aura-small vinora-advisor__stock">{wine.quantityAvailable} bouteille{wine.quantityAvailable === 1 ? "" : "s"} en stock · {colorLabel(wine.color)}</p>
              <ul className="vinora-advisor__reasons">
                {wine.reasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
              <Button variant="soft" block onClick={() => onOpenBottle(wine.id)}>Voir la fiche</Button>
            </Card>
          ))}
        </section>
      ) : (
        <EmptyState title="Rien de prêt pour cette occasion" description="Aucune bouteille disponible n’est dans sa fenêtre de dégustation. Tu peux modifier le contexte ou consulter les bouteilles encore en garde." />
      ) : null}
    </div>
  )
}

function colorLabel(color: string) {
  return ({ red: "rouge", white: "blanc", rose: "rosé", orange: "orange", other: "autre" } as Record<string, string>)[color] ?? "autre"
}
