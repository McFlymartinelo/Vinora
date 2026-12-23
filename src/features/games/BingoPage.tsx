import { useCallback, useEffect, useState } from "react"
import { BackButton } from "../../BackButton"
import { Badge, Button, Card, EmptyState, Skeleton } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import "./games.css"

interface BingoCell {
  id: string
  label: string
  family: string
  done: boolean
  wineId?: number
  wineName?: string
  tastedAt?: string
}

interface BingoData {
  cells: BingoCell[]
  completedCount: number
  total: number
}

const MANUAL_KEY = "vinora-bingo-manual"

function readManual(): string[] {
  try {
    const value = window.localStorage.getItem(MANUAL_KEY)
    const parsed: unknown = value ? JSON.parse(value) : []
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []
  } catch {
    return []
  }
}

export function BingoPage({ onBack, onOpenBottle }: {
  onBack: () => void
  onOpenBottle: (id: number) => void
}) {
  const [data, setData] = useState<BingoData | null>(null)
  const [manual, setManual] = useState<string[]>(readManual)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch("/api/games/bingo", {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        signal,
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof payload.error === "string" ? payload.error : "Le bingo est indisponible.")
      }
      setData(payload as BingoData)
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return
      setError(caught instanceof Error ? caught.message : "Le bingo est indisponible.")
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const cells = (data?.cells ?? []).map((cell) => ({ ...cell, done: cell.done || manual.includes(cell.id) }))
  const completed = cells.filter((cell) => cell.done).length
  const total = cells.length || 16
  const active = cells.find((cell) => cell.id === selected) ?? null

  function toggleManual(id: string) {
    const next = manual.includes(id) ? manual.filter((item) => item !== id) : [...manual, id]
    setManual(next)
    try {
      window.localStorage.setItem(MANUAL_KEY, JSON.stringify(next))
    } catch {
      // Le stockage local peut être indisponible : la case reste cochée pour la session.
    }
  }

  return (
    <div className="aura-content vinora-games">
      <BackButton onClick={onBack} />
      <header className="vinora-games__heading">
        <p className="aura-eyebrow">JEU · AU FIL DES DÉGUSTATIONS</p>
        <h1 className="aura-h1">Bingo des cépages</h1>
        <p className="aura-muted">Chaque dégustation enregistrée coche le cépage correspondant.</p>
      </header>

      {loading ? (
        <div aria-live="polite" aria-busy="true" className="aura-stack">
          <Skeleton height={18} />
          <Skeleton height={320} />
          <span className="aura-sr-only">Chargement de la grille</span>
        </div>
      ) : error || !data ? (
        <EmptyState
          title="La grille ne s’affiche pas"
          description={error ?? "Réessaie dans un instant."}
          action={<Button onClick={() => void load()}>Réessayer</Button>}
        />
      ) : (
        <>
          <Card variant="hero" className="vinora-bingo__hero">
            <div className="vinora-bingo__top">
              <div>
                <p className="aura-eyebrow">TA PROGRESSION</p>
                <p className="vinora-bingo__big aura-num">{completed}<small>/ {total} cépages</small></p>
              </div>
              <Badge tone={completed >= total ? "success" : "neutral"}>
                {completed >= total ? "Bingo !" : `${total - completed} à découvrir`}
              </Badge>
            </div>
            <div className="vinora-bingo__progress" aria-hidden="true">
              <i style={{ width: `${(completed / Math.max(1, total)) * 100}%` }} />
            </div>
            <p className="aura-small">
              Les cases se cochent seules grâce à tes dégustations. Tu peux aussi marquer un cépage goûté ailleurs.
            </p>
          </Card>

          <div className="vinora-bingo__grid" role="group" aria-label="Grille des cépages">
            {cells.map((cell) => (
              <button
                type="button"
                key={cell.id}
                className="vinora-bingo__cell"
                data-done={cell.done}
                data-family={cell.family}
                aria-pressed={cell.done}
                onClick={() => setSelected(cell.id)}
              >
                <span aria-hidden="true">{cell.done ? "✓" : "·"}</span>
                <strong>{cell.label}</strong>
              </button>
            ))}
          </div>

          <Sheet
            open={active != null}
            onClose={() => setSelected(null)}
            title={active?.label ?? ""}
            description={active?.done ? "Cépage déjà dégusté" : "Cépage à découvrir"}
          >
            {active ? (
              <>
                {active.done ? (
                  <p className="aura-small">
                    {active.wineName
                      ? `Dégusté avec « ${active.wineName} »${active.tastedAt ? ` le ${formatDate(active.tastedAt)}` : ""}.`
                      : "Marqué comme dégusté manuellement."}
                  </p>
                ) : (
                  <p className="aura-muted">Aucune dégustation de ce cépage n’est encore enregistrée dans VINORA.</p>
                )}
                {active.wineId != null && active.wineName && manual.includes(active.id) === false ? (
                  <Button variant="outline" block onClick={() => { setSelected(null); onOpenBottle(active.wineId!) }}>
                    Ouvrir la fiche
                  </Button>
                ) : null}
                {!data.cells.find((cell) => cell.id === active.id)?.done ? (
                  <Button
                    variant={manual.includes(active.id) ? "soft" : "primary"}
                    block
                    onClick={() => toggleManual(active.id)}
                  >
                    {manual.includes(active.id) ? "Retirer ma case manuelle" : "Goûté ailleurs : cocher la case"}
                  </Button>
                ) : null}
              </>
            ) : null}
          </Sheet>
        </>
      )}
    </div>
  )
}

function formatDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value.slice(0, 10)
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" }).format(date)
}
