import { useCallback, useEffect, useMemo, useState } from "react"
import { BackButton } from "../../BackButton"
import { Badge, Button, Card, EmptyState, ListRow, Skeleton } from "../../aura/react"
import "./calendar.css"

interface CalendarEvent {
  wineId: number
  name: string
  vintageYear: number | null
  color: string
  quantity: number
  kind: "opening" | "peak" | "last_call" | "closing"
  label: string
}

interface CalendarYear {
  year: number
  current: boolean
  events: CalendarEvent[]
}

interface CalendarData {
  currentYear: number
  warningYears: number
  years: CalendarYear[]
}

const KIND_LABELS: Record<CalendarEvent["kind"], string> = {
  closing: "Fin de garde",
  last_call: "À boire bientôt",
  opening: "Ouverture",
  peak: "Pleine maturité",
}

const KIND_ORDER: CalendarEvent["kind"][] = ["closing", "last_call", "opening", "peak"]

export function CalendarPage({ onBack, onOpenBottle }: {
  onBack: () => void
  onOpenBottle: (id: number) => void
}) {
  const [data, setData] = useState<CalendarData | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch("/api/calendar", {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        signal,
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof payload.error === "string" ? payload.error : "Le calendrier est indisponible.")
      }
      const value = payload as CalendarData
      if (!Array.isArray(value.years)) throw new Error("Calendrier inattendu.")
      setData(value)
      setSelected(value.currentYear)
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return
      setError(caught instanceof Error ? caught.message : "Le calendrier est indisponible.")
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const activeYear = useMemo(
    () => data?.years.find((year) => year.year === selected) ?? null,
    [data, selected],
  )
  const groups = useMemo(() => {
    if (!activeYear) return []
    return KIND_ORDER
      .map((kind) => ({ kind, events: activeYear.events.filter((event) => event.kind === kind) }))
      .filter((group) => group.events.length > 0)
  }, [activeYear])

  return (
    <div className="aura-content vinora-calendar">
      <BackButton onClick={onBack} />
      <header className="vinora-calendar__heading">
        <p className="aura-eyebrow">GARDE · ANNÉE PAR ANNÉE</p>
        <h1 className="aura-h1">Calendrier de garde</h1>
        <p className="aura-muted">Les moments où tes bouteilles entrent dans leur fenêtre, atteignent leur apogée ou la referment.</p>
      </header>

      {loading ? (
        <div aria-live="polite" aria-busy="true" className="aura-stack">
          <Skeleton height={54} />
          <Skeleton height={220} />
          <span className="aura-sr-only">Chargement du calendrier</span>
        </div>
      ) : error || !data ? (
        <EmptyState
          title="Le calendrier ne s’affiche pas"
          description={error ?? "Réessaie dans un instant."}
          action={<Button onClick={() => void load()}>Réessayer</Button>}
        />
      ) : (
        <>
          <div className="vinora-calendar__years" role="group" aria-label="Choisir une année">
            {data.years.map((year) => (
              <button
                type="button"
                key={year.year}
                className="vinora-calendar__year"
                data-active={year.year === selected}
                data-current={year.current}
                aria-pressed={year.year === selected}
                onClick={() => setSelected(year.year)}
              >
                <span className="aura-num">{year.year}</span>
                <small>{year.events.length > 0 ? `${year.events.length} év.` : "—"}</small>
              </button>
            ))}
          </div>

          <Card className="vinora-calendar__year-card">
            <div className="vinora-calendar__year-head">
              <h2 className="aura-h2">{selected}</h2>
              <Badge tone={activeYear?.current ? "success" : "neutral"}>
                {activeYear?.current ? "Année en cours" : `${activeYear?.events.length ?? 0} événement${(activeYear?.events.length ?? 0) > 1 ? "s" : ""}`}
              </Badge>
            </div>
            {groups.length === 0 ? (
              <EmptyState
                title="Rien de prévu cette année"
                description="Ajoute des bouteilles ou choisis une autre année pour voir les fenêtres de garde."
              />
            ) : groups.map((group) => (
              <section key={group.kind} className="vinora-calendar__group" aria-label={KIND_LABELS[group.kind]}>
                <h3 className="vinora-calendar__group-title aura-eyebrow" data-kind={group.kind}>{KIND_LABELS[group.kind]}</h3>
                <div className="aura-stack">
                  {group.events.map((event, position) => (
                    <ListRow
                      key={`${event.wineId}-${event.kind}-${position}`}
                      title={event.name}
                      subtitle={[event.vintageYear == null ? null : `${event.vintageYear}`, `${event.quantity} bt.`].filter(Boolean).join(" · ")}
                      meta={<span className="vinora-calendar__dot" data-color={event.color} aria-hidden="true" />}
                      trailing={event.label}
                      onClick={() => onOpenBottle(event.wineId)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </Card>

          <p className="aura-hint">
            Les dates sont des estimations basées sur les années de garde que tu as saisies ; une fenêtre ouverte n’est pas une promesse de qualité.
          </p>
        </>
      )}
    </div>
  )
}
