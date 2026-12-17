import { useState, type FormEvent } from "react"
import { Badge, Button, Card, Chip, EmptyState, Skeleton, Textarea, type BadgeTone } from "../../aura/react"
import { BackButton } from "../../BackButton"
import { loadWishlist, saveWishlist } from "./wishlist-store"

type DrinkStatus = "too_young" | "mature" | "soon" | "overdue"
type MatchTier = "excellent" | "good" | "possible"

interface IdealPairing {
  dish: string
  title: string
  explanation: string
  tags: string[]
  matched: boolean
}

interface WineDiscovery {
  name: string
  origin: string
  reason: string
  ownedWineId: number | null
}

interface RankedWine {
  id: number
  name: string
  domaine: string | null
  appellation: string | null
  region: string | null
  color: string
  wineType: string
  vintageYear: number | null
  quantityAvailable: number
  drinkStatus: DrinkStatus
  score: number
  matchTier: MatchTier
  reason: string
}

interface Advice {
  occasion: string
  ideal: IdealPairing
  discoveries: WineDiscovery[]
  ranked: RankedWine[]
}

const QUICK_DISHES = ["Raclette", "Fondue", "Plateau de fromages", "Poisson grillé", "Viande rouge", "Apéritif"]

const DRINK_LABELS: Record<DrinkStatus, string> = {
  too_young: "Trop jeune",
  mature: "À maturité",
  soon: "À boire bientôt",
  overdue: "À boire vite",
}

const DRINK_TONES: Record<DrinkStatus, BadgeTone> = {
  too_young: "neutral",
  mature: "success",
  soon: "warn",
  overdue: "warn",
}

const TIER_LABELS: Record<MatchTier, string> = {
  excellent: "Très bon accord",
  good: "Bon accord",
  possible: "Accord possible",
}

const TIER_TONES: Record<MatchTier, BadgeTone> = {
  excellent: "success",
  good: "neutral",
  possible: "warn",
}

export function AdvisorPage({ onOpenBottle, onBack }: { onOpenBottle: (id: number) => void; onBack: () => void }) {
  const [occasion, setOccasion] = useState("Raclette")
  const [advice, setAdvice] = useState<Advice | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [wishlist, setWishlist] = useState<string[]>(() => loadWishlist())

  async function ask(value: string): Promise<void> {
    const context = value.trim()
    if (loading || context.length < 2) return
    setOccasion(context)
    setLoading(true)
    setError(null)
    try {
      const response = await fetch("/api/recommendations", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ occasion: context }),
      })
      const payload: unknown = await response.json().catch(() => ({}))
      if (!response.ok) {
        const failure = payload as { error?: unknown }
        throw new Error(typeof failure.error === "string" ? failure.error : "Impossible de chercher une suggestion.")
      }
      if (!isAdvice(payload)) {
        throw new Error("Le conseiller a répondu dans un format inattendu. Recharge la page avant de réessayer.")
      }
      setAdvice(payload)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible de chercher une suggestion.")
    } finally {
      setLoading(false)
    }
  }

  function toggleWish(name: string): void {
    const next = wishlist.includes(name) ? wishlist.filter((item) => item !== name) : [...wishlist, name]
    setWishlist(next)
    saveWishlist(next)
  }

  return (
    <div className="aura-content vinora-advisor">
      <BackButton onClick={onBack} />
      <header className="vinora-advisor__heading">
        <p className="aura-eyebrow">CONSEILS DE DÉGUSTATION</p>
        <h1 className="aura-h1">Quel vin avec ce plat ?</h1>
        <p className="aura-muted">L’accord idéal d’abord — puis les bouteilles de votre cave, du plus au moins adapté.</p>
      </header>

      <form className="vinora-form vinora-advisor__form" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void ask(occasion) }}>
        <Textarea
          label="Votre plat ou occasion"
          value={occasion}
          onChange={(event) => setOccasion(event.target.value)}
          placeholder="Ex. raclette, poisson grillé, viande rouge…"
          maxLength={400}
          rows={2}
          required
        />
        <div className="vinora-advisor__chips" aria-label="Plats fréquents">
          {QUICK_DISHES.map((dish) => (
            <Chip key={dish} active={occasion.toLowerCase() === dish.toLowerCase()} disabled={loading} onClick={() => void ask(dish)}>
              {dish}
            </Chip>
          ))}
        </div>
        <Button type="submit" loading={loading}>Trouver l’accord</Button>
      </form>

      <p className="aura-hint vinora-advisor__hint">Le conseiller utilise des règles locales : tes notes personnelles ne quittent pas l’appareil.</p>

      {error ? <p className="aura-error-text" role="alert">{error}</p> : null}
      {loading && advice == null ? (
        <div className="vinora-advisor__loading" aria-busy="true">
          <Skeleton height={180} />
          <Skeleton height={120} />
          <span className="aura-sr-only">Recherche de l’accord idéal</span>
        </div>
      ) : null}

      {advice != null ? (
        <>
          <section className="vinora-advisor__section" aria-labelledby="advisor-ideal-title">
            <Card variant="hero" className="vinora-advisor__ideal">
              <p className="aura-eyebrow">L’ACCORD IDÉAL</p>
              <h2 className="aura-h2" id="advisor-ideal-title">Avec {advice.occasion}, misez sur {advice.ideal.title}.</h2>
              {!advice.ideal.matched ? (
                <p className="aura-small vinora-advisor__ideal-notice">Accord générique : précisez un plat connu pour affiner la suggestion.</p>
              ) : null}
              <p className="vinora-advisor__ideal-text">{advice.ideal.explanation}</p>
              <div className="vinora-advisor__ideal-tags">
                {advice.ideal.tags.map((tag) => <span className="vinora-advisor__ideal-tag" key={tag}>{tag}</span>)}
              </div>
            </Card>
          </section>

          <section className="vinora-advisor__section" aria-labelledby="advisor-discoveries-title">
            <div className="vinora-dashboard__section-heading">
              <h2 className="aura-h3" id="advisor-discoveries-title">À découvrir</h2>
              <Badge tone="neutral">{advice.discoveries.length}</Badge>
            </div>
            <p className="aura-muted vinora-advisor__section-desc">Ces vins existent ; ceux qui sont déjà dans votre cave sont signalés.</p>
            <div className="vinora-advisor__discoveries">
              {advice.discoveries.map((discovery) => {
                const wished = wishlist.includes(discovery.name)
                return (
                  <Card variant="flat" className="vinora-advisor__discovery" key={discovery.name}>
                    <Badge tone={discovery.ownedWineId != null ? "success" : "warn"}>
                      {discovery.ownedWineId != null ? "Déjà dans votre cave" : "Pas dans votre cave"}
                    </Badge>
                    <h3 className="aura-h3 vinora-advisor__discovery-title">{discovery.name}</h3>
                    <p className="aura-small aura-muted vinora-advisor__discovery-origin">{discovery.origin}</p>
                    <p className="aura-small vinora-advisor__discovery-reason">{discovery.reason}</p>
                    {discovery.ownedWineId != null ? (
                      <Button variant="soft" size="sm" block onClick={() => onOpenBottle(discovery.ownedWineId!)}>Voir la fiche</Button>
                    ) : (
                      <Button variant="soft" size="sm" block aria-pressed={wished} onClick={() => toggleWish(discovery.name)}>
                        {wished ? "✓ Dans ma liste" : "+ Ajouter à ma liste"}
                      </Button>
                    )}
                  </Card>
                )
              })}
            </div>
          </section>

          <section className="vinora-advisor__section" aria-labelledby="advisor-ranked-title">
            <div className="vinora-dashboard__section-heading">
              <h2 className="aura-h3" id="advisor-ranked-title">Dans votre cave</h2>
              <Badge tone="neutral">{advice.ranked.length}</Badge>
            </div>
            <p className="aura-muted vinora-advisor__section-desc">Classés par proximité avec l’accord idéal, parmi les bouteilles disponibles.</p>
            {advice.ranked.length > 0 ? (
              <div className="vinora-advisor__ranked">
                {advice.ranked.map((wine, index) => (
                  <div className="vinora-advisor__rank-row" key={wine.id}>
                    <span className="vinora-advisor__rank" aria-hidden="true">{index + 1}</span>
                    <div className="vinora-advisor__rank-main">
                      <h3 className="aura-h3 vinora-advisor__rank-title">
                        <span className="aura-sr-only">Option {index + 1} : </span>{wine.name}
                      </h3>
                      <p className="aura-small aura-muted vinora-advisor__rank-meta">
                        {[wine.appellation, wine.vintageYear ?? "Sans millésime", wine.region].filter(Boolean).join(" · ")}
                      </p>
                      <p className="aura-small vinora-advisor__rank-reason">{wine.reason}</p>
                      <div className="vinora-advisor__meter" aria-hidden="true">
                        <i data-tier={wine.matchTier} style={{ width: `${wine.score}%` }} />
                      </div>
                    </div>
                    <div className="vinora-advisor__rank-side">
                      <Badge tone={TIER_TONES[wine.matchTier]}>{TIER_LABELS[wine.matchTier]}</Badge>
                      <span className="aura-small aura-muted">
                        {wine.quantityAvailable} bouteille{wine.quantityAvailable === 1 ? "" : "s"} en stock · {colorLabel(wine.color)}
                      </span>
                      <Badge tone={DRINK_TONES[wine.drinkStatus]}>{DRINK_LABELS[wine.drinkStatus]}</Badge>
                      <Button variant="soft" size="sm" block onClick={() => onOpenBottle(wine.id)}>Voir la fiche</Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                title="Aucune bouteille disponible"
                description="Aucune bouteille en stock ne peut être proposée. Les vins « À découvrir » ci-dessus peuvent guider ton prochain achat."
              />
            )}
            <p className="aura-hint vinora-advisor__disclaimer">
              Scores indicatifs calculés localement : type de vin, origine et fenêtre de garde. Ils ne remplacent pas ton goût.
            </p>
          </section>
        </>
      ) : null}
    </div>
  )
}

function isAdvice(value: unknown): value is Advice {
  if (typeof value !== "object" || value === null) return false
  const candidate = value as Partial<Advice>
  return Boolean(
    typeof candidate.occasion === "string" &&
    candidate.ideal && typeof candidate.ideal.title === "string" && Array.isArray(candidate.ideal.tags) &&
    Array.isArray(candidate.discoveries) && Array.isArray(candidate.ranked),
  )
}

function colorLabel(color: string) {
  return ({ red: "rouge", white: "blanc", rose: "rosé", orange: "orange", other: "autre" } as Record<string, string>)[color] ?? "autre"
}
