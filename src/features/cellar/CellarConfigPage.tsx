import { useEffect, useRef, useState, type FormEvent } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Skeleton } from "../../aura/react"
import { BackButton } from "../../BackButton"
import {
  ASSIGNMENTS,
  ASSIGNMENT_BUCKETS,
  ASSIGNMENT_COLORS,
  CELLAR_TYPES,
  TYPE_PRESETS,
  defaultAssignments,
  dimensions,
  EMPTY_STOCK,
  loadCellarConfig,
  loadCellarStock,
  perLevel,
  perShelf,
  saveCellarConfig,
  type Assignment,
  type CellarConfig,
  type CellarStock,
  type CellarType,
} from "./cellar-model"
import { CellarSceneView } from "./CellarSceneView"
import { MAX_ZOOM, MIN_ZOOM, type CellarSceneHandle } from "./cellar-scene"
import "./cellar.css"

interface CellarConfigPageProps {
  onBack: () => void
  onChanged?: () => void
}

type Step = 1 | 2 | 3

function assignFor(shelves: number): Assignment[] {
  const pool: Assignment[] = ["Rouge", "Blanc", "Rosé", "Bulles", "Service", "Vieillissement", "À boire", "Mixte"]
  return Array.from({ length: shelves }, (_, index) => pool[(index * 3) % pool.length])
}

export function CellarConfigPage({ onBack, onChanged }: CellarConfigPageProps) {
  const { notify } = useNotify()
  const [draft, setDraft] = useState<CellarConfig | null>(null)
  const [step, setStep] = useState<Step>(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [stock, setStock] = useState<CellarStock>(EMPTY_STOCK)
  const [selected, setSelected] = useState(0)
  const [rx, setRx] = useState(-8)
  const [ry, setRy] = useState(-8)
  const [zoom, setZoom] = useState(1)
  const [sceneReady, setSceneReady] = useState(false)
  const scene = useRef<CellarSceneHandle | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([loadCellarConfig(controller.signal), loadCellarStock(controller.signal)])
      .then(([config, currentStock]) => { setDraft(config); setStock(currentStock) })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Impossible de charger la configuration.")
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [])

  function patch(next: Partial<CellarConfig>) {
    setDraft((current) => (current ? { ...current, ...next } : current))
  }

  function chooseType(type: CellarType) {
    const preset = TYPE_PRESETS[type]
    setDraft((current) => current ? {
      ...current,
      type,
      capacity: preset.capacity,
      temperature: preset.temperature,
      assignments: defaultAssignments(current.shelves),
    } : current)
  }

  function changeShelves(next: number) {
    const shelves = Math.max(2, Math.min(8, next))
    setDraft((current) => current ? { ...current, shelves, assignments: defaultAssignments(shelves) } : current)
    setSelected((value) => Math.min(value, shelves - 1))
  }

  function changeAssignment(index: number, assignment: Assignment) {
    patch({ assignments: (draft?.assignments ?? []).map((value, position) => position === index ? assignment : value) })
    setSelected(index)
  }

  function turn(horizontal: number, vertical: number) {
    const nextRx = Math.max(-40, Math.min(12, rx + vertical))
    const nextRy = ry + horizontal
    setRx(nextRx)
    setRy(nextRy)
    scene.current?.setView(nextRx, nextRy)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || Math.max(1, Math.min(3, step)) !== 3 || !sceneReady) return

    setSaving(true)
    try {
      await saveCellarConfig({ ...draft, assignments: draft.assignments.slice(0, draft.shelves) })
      notify({ message: "Configuration de la cave enregistrée.", tone: "success" })
      onChanged?.()
      onBack()
    } catch (cause) {
      notify({ message: cause instanceof Error ? cause.message : "Enregistrement impossible.", tone: "danger" })
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <div className="aura-content vinora-cellar"><BackButton onClick={onBack} /><Skeleton lines={6} /></div>
  }

  if (error || !draft) {
    return (
      <div className="aura-content vinora-cellar">
        <BackButton onClick={onBack} />
        <div className="vinora-cellar__error" role="alert">
          <p>{error ?? "Configuration indisponible."}</p>
          <Button variant="outline" size="sm" onClick={() => { setError(null); setLoading(true) }}>Réessayer</Button>
        </div>
      </div>
    )
  }

  const classic = draft.type === "classique"
  const currentStep = Math.max(1, Math.min(3, step)) as Step
  const dim = dimensions(draft)
  const levels = perLevel(draft)
  const shelfCapacity = perShelf(draft)
  const assignment = draft.assignments[selected] ?? "Mixte"
  const bucket = ASSIGNMENT_BUCKETS[assignment]
  const filled = Math.min(shelfCapacity, bucket === "any" ? stock.total : stock.buckets[bucket])

  return (
    <form className="aura-content vinora-cellar" onSubmit={save}>
      <BackButton onClick={onBack} />
      <p className="aura-eyebrow">VOTRE CAVE · CONFIGURATION</p>
      <h1 className="aura-h1">{classic ? "Configurer mes étagères" : "Configurer ma cave"}</h1>

      <div className="vinora-cellar__steps" aria-label="Étapes">
        {([1, 2, 3] as Step[]).map((value) => (
          <button
            key={value}
            type="button"
            className={`vinora-cellar__step ${currentStep === value ? "is-active" : ""}`}
            onClick={() => setStep(value)}
          >
            <span>{value}</span>
            {value === 1 ? "Configurer" : value === 2 ? "Étagères" : "Vue 3D"}
          </button>
        ))}
      </div>

      {currentStep === 1 && (
        <section className="vinora-cellar__section">
          <p className="aura-muted">Décrivez votre rangement : le type, la capacité, le nombre d'étagères et la température. Vous pourrez modifier ces valeurs à tout moment.</p>
          <div className="vinora-cellar__cards">
            {CELLAR_TYPES.map((type) => {
              const preset = TYPE_PRESETS[type]
              return (
                <button
                  key={type}
                  type="button"
                  className={`vinora-cellar__card ${draft.type === type ? "is-selected" : ""}`}
                  onClick={() => chooseType(type)}
                >
                  <span className="vinora-cellar__card-check" aria-hidden>✓</span>
                  <strong>{preset.label}</strong>
                  <span>{preset.description}</span>
                  <small className="vinora-cellar__card-tag">{preset.ambient ? "Ambiante" : `${preset.temperature} °C`} · {preset.capacity} bouteilles</small>
                </button>
              )
            })}
          </div>

          <div className="vinora-cellar__controls">
            <div className="vinora-cellar__control">
              <label className="aura-small" htmlFor="cellar-capacity">Capacité totale</label>
              <strong className="aura-num vinora-cellar__value">{draft.capacity} <small>bouteilles</small></strong>
              <input
                id="cellar-capacity"
                type="range"
                min={6}
                max={480}
                step={2}
                value={draft.capacity}
                onChange={(event) => patch({ capacity: Number(event.target.value) })}
              />
              <div className="vinora-cellar__ticks"><span>6</span><span>480 bouteilles</span></div>
            </div>
            <div className="vinora-cellar__control">
              <span className="aura-small">Nombre d'étagères</span>
              <div className="vinora-cellar__stepper">
                <Button type="button" variant="outline" size="sm" onClick={() => changeShelves(draft.shelves - 1)} aria-label="Retirer une étagère">−</Button>
                <strong className="aura-num vinora-cellar__value">{draft.shelves}</strong>
                <Button type="button" variant="outline" size="sm" onClick={() => changeShelves(draft.shelves + 1)} aria-label="Ajouter une étagère">＋</Button>
              </div>
              <div className="vinora-cellar__ticks"><span>2</span><span>8 étagères</span></div>
            </div>
            <div className="vinora-cellar__control">
              {TYPE_PRESETS[draft.type].ambient ? (
                <>
                  <span className="aura-small">Température</span>
                  <strong className="vinora-cellar__value">Ambiante</strong>
                  <p className="aura-hint">Pas de consigne : vos étagères sont fixées au mur. Mieux vaut un endroit frais et à l'abri de la lumière.</p>
                </>
              ) : (
                <>
                  <label className="aura-small" htmlFor="cellar-temperature">Température de consigne</label>
                  <strong className="aura-num vinora-cellar__value">{draft.temperature} <small>°C</small></strong>
                  <input
                    id="cellar-temperature"
                    type="range"
                    min={4}
                    max={24}
                    step={1}
                    value={draft.temperature}
                    onChange={(event) => patch({ temperature: Number(event.target.value) })}
                  />
                  <div className="vinora-cellar__ticks"><span>4 °C</span><span>24 °C</span></div>
                </>
              )}
            </div>
          </div>

          <div className="vinora-cellar__summary">
            <div><span>Capacité</span><strong>{draft.capacity} bouteilles</strong></div>
            <div><span>Étagères</span><strong>{draft.shelves} · {shelfCapacity} par étagère ({levels} × 2)</strong></div>
            <div><span>Température</span><strong>{TYPE_PRESETS[draft.type].ambient ? "Ambiante" : `${draft.temperature} °C`}</strong></div>
            <div><span>Format estimé</span><strong>{dim.width} × {dim.height} × {dim.depth} cm</strong></div>
          </div>
        </section>
      )}

      {currentStep === 2 && (
        <section className="vinora-cellar__section">
          <p className="aura-muted">Attribuez une couleur ou un usage à chaque étagère. Chaque étagère accueille environ {shelfCapacity} bouteilles, réparties sur deux hauteurs ({levels} par niveau).</p>
          <div className="vinora-cellar__shelves">
            {draft.assignments.map((value, index) => (
              <div className="vinora-cellar__shelf" key={index}>
                <div>
                  <strong>Étagère {index + 1}</strong>
                  <span className="aura-small">{shelfCapacity} bouteilles · {value}</span>
                </div>
                <div className="vinora-cellar__swatches">
                  {ASSIGNMENTS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`vinora-cellar__swatch ${value === option ? "is-selected" : ""}`}
                      style={{ backgroundColor: ASSIGNMENT_COLORS[option] }}
                      title={option}
                      aria-label={`Étagère ${index + 1} : ${option}`}
                      onClick={() => changeAssignment(index, option)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => patch({ assignments: assignFor(draft.shelves) })}>
            Répartition automatique
          </Button>
        </section>
      )}

      {currentStep === 3 && (
        <section className="vinora-cellar__section">
          <h2 className="aura-h2">{classic ? "Mes étagères en 3D" : "Votre cave en 3D"}</h2>
          <p className="aura-muted">Vue de votre stock réel : les bouteilles se placent selon l'affectation de chaque étagère et se remplissent au fur et à mesure de vos ajouts.</p>
          <div className="vinora-cellar__tools">
            <Button type="button" variant="outline" size="sm" onClick={() => turn(-15, 0)} aria-label="Tourner à gauche">↶</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => turn(15, 0)} aria-label="Tourner à droite">↷</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => turn(0, -6)} aria-label="Voir d'en haut">↑</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => turn(0, 6)} aria-label="Voir d'en bas">↓</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setRx(0); setRy(0); scene.current?.setView(0, 0) }}>Face</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setRx(-8); setRy(-8); scene.current?.resetView() }}>3/4</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setRx(-30); setRy(-6); scene.current?.setView(-30, -6) }}>Dessus</Button>
            <span className="vinora-cellar__zoom" role="group" aria-label="Zoom">
              <Button type="button" variant="outline" size="sm" onClick={() => scene.current?.zoomOut()} disabled={zoom <= MIN_ZOOM} aria-label="Dézoomer">−</Button>
              <span className="vinora-cellar__zoom-value">{Math.round(zoom * 100)} %</span>
              <Button type="button" variant="outline" size="sm" onClick={() => scene.current?.zoomIn()} disabled={zoom >= MAX_ZOOM} aria-label="Zoomer">+</Button>
            </span>
          </div>
          <p className="aura-hint">Glissez pour tourner la cave. Molette ou pincement à deux doigts pour zoomer.</p>
          <CellarSceneView
            config={draft}
            stock={stock}
            selectedShelf={selected}
            onSelectShelf={setSelected}
            onZoomChange={setZoom}
            onReady={(handle) => { scene.current = handle; setSceneReady(Boolean(handle)) }}
          />
          <p className="aura-small">{stock.total} bouteille{stock.total === 1 ? "" : "s"} en stock · capacité {draft.capacity}</p>

          <div className="vinora-cellar__info">
            <h3 className="aura-h3">Étagère {selected + 1}</h3>
            <div className="vinora-cellar__info-line"><span>Rôle</span><strong>{assignment}</strong></div>
            <div className="vinora-cellar__info-line"><span>Capacité</span><strong>{shelfCapacity} bouteilles ({levels} × 2)</strong></div>
            <div className="vinora-cellar__info-line"><span>Bouteilles sur cette étagère</span><strong>{filled} bouteilles</strong></div>
            <div className="vinora-cellar__info-line"><span>Température zone</span><strong>{TYPE_PRESETS[draft.type].ambient ? "Ambiante" : `${draft.temperature} °C`}</strong></div>
            <div className="vinora-cellar__info-line"><span>Format estimé</span><strong>{dim.width} × {dim.height} × {dim.depth} cm</strong></div>
            <div className="vinora-cellar__legend">
              {ASSIGNMENTS.map((option) => (
                <span key={option}><i style={{ backgroundColor: ASSIGNMENT_COLORS[option] }} />{option}</span>
              ))}
            </div>
            <p className="aura-small aura-num">{stock.total} bouteilles en stock · capacité {draft.capacity}</p>
          </div>
        </section>
      )}

      {currentStep === 3 && !sceneReady ? (
        <div className="vinora-cellar__loading" role="status" aria-live="polite">
          <span className="aura-spinner" aria-hidden />
          Chargement de la vue 3D…
        </div>
      ) : (
        <div className="vinora-cellar__footer" key={`footer-${currentStep}`}>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setStep((value) => Math.max(1, value - 1) as Step)}
            disabled={currentStep === 1}
          >
            Précédent
          </Button>
          {currentStep < 3 ? (
            <Button type="button" onClick={() => setStep((value) => Math.min(3, value + 1) as Step)}>Continuer</Button>
          ) : (
            <Button type="submit" loading={saving} disabled={!sceneReady}>Enregistrer la configuration</Button>
          )}
        </div>
      )}
    </form>
  )
}
