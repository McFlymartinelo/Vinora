import { useEffect, useRef, useState } from "react"
import { BackButton } from "../../BackButton"
import { Button, Skeleton } from "../../aura/react"
import {
  ASSIGNMENT_BUCKETS,
  ASSIGNMENT_COLORS,
  ASSIGNMENTS,
  dimensions,
  EMPTY_STOCK,
  loadCellarConfig,
  loadCellarStock,
  perLevel,
  perShelf,
  TYPE_PRESETS,
  type Assignment,
  type CellarConfig,
  type CellarStock,
} from "./cellar-model"
import { CellarSceneView } from "./CellarSceneView"
import { MAX_ZOOM, MIN_ZOOM, type CellarSceneHandle } from "./cellar-scene"
import "./cellar.css"

interface Cellar3DPageProps {
  onBack: () => void
}

export function Cellar3DPage({ onBack }: Cellar3DPageProps) {
  const [config, setConfig] = useState<CellarConfig | null>(null)
  const [stock, setStock] = useState<CellarStock>(EMPTY_STOCK)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(0)
  const [rx, setRx] = useState(-8)
  const [ry, setRy] = useState(-8)
  const [zoom, setZoom] = useState(1)
  const scene = useRef<CellarSceneHandle | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const load = async () => {
      try {
        const [currentConfig, currentStock] = await Promise.all([
          loadCellarConfig(controller.signal),
          loadCellarStock(controller.signal),
        ])
        setConfig(currentConfig)
        setStock(currentStock)
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Chargement impossible.")
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    const refresh = () => { void loadCellarStock().then(setStock).catch(() => {}) }
    window.addEventListener("vinora:data-changed", refresh)
    return () => {
      controller.abort()
      window.removeEventListener("vinora:data-changed", refresh)
    }
  }, [])

  function turn(horizontal: number, vertical: number) {
    const nextRx = Math.max(-40, Math.min(12, rx + vertical))
    const nextRy = ry + horizontal
    setRx(nextRx)
    setRy(nextRy)
    scene.current?.setView(nextRx, nextRy)
  }

  if (loading) {
    return <div className="aura-content vinora-cellar"><BackButton onClick={onBack} /><Skeleton lines={6} /></div>
  }
  if (error || !config) {
    return (
      <div className="aura-content vinora-cellar">
        <BackButton onClick={onBack} />
        <div className="vinora-cellar__error" role="alert">
          <p>{error ?? "Configuration indisponible."}</p>
        </div>
      </div>
    )
  }

  const classic = config.type === "classique"
  const dim = dimensions(config)
  const levels = perLevel(config)
  const shelfCapacity = perShelf(config)
  const assignment: Assignment = config.assignments[selected] ?? "Mixte"
  const bucket = ASSIGNMENT_BUCKETS[assignment]
  const filled = Math.min(shelfCapacity, bucket === "any" ? stock.total : stock.buckets[bucket])

  return (
    <div className="aura-content vinora-cellar">
      <BackButton onClick={onBack} />
      <p className="aura-eyebrow">VOTRE COLLECTION</p>
      <h1 className="aura-h1">Ma cave en 3D</h1>
      <p className="aura-muted">
        Vos {stock.total} bouteille{stock.total === 1 ? "" : "s"} en stock, placées sur les étagères selon leurs couleurs.
      </p>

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
        config={config}
        stock={stock}
        selectedShelf={selected}
        onSelectShelf={setSelected}
        onZoomChange={setZoom}
        onReady={(handle) => { scene.current = handle }}
      />

      <div className="vinora-cellar__info">
        <h2 className="aura-h2">Étagère {selected + 1}</h2>
        <div className="vinora-cellar__info-line"><span>Rôle</span><strong>{assignment}</strong></div>
        <div className="vinora-cellar__info-line"><span>Bouteilles sur cette étagère</span><strong>{filled} / {shelfCapacity}</strong></div>
        <div className="vinora-cellar__info-line"><span>Hauteurs</span><strong>{levels} × 2</strong></div>
        <div className="vinora-cellar__info-line"><span>Température</span><strong>{TYPE_PRESETS[config.type].ambient ? "Ambiante" : `${config.temperature} °C`}</strong></div>
        <div className="vinora-cellar__info-line"><span>Format estimé</span><strong>{dim.width} × {dim.height} × {dim.depth} cm</strong></div>
        <div className="vinora-cellar__legend">
          {ASSIGNMENTS.map((option) => (
            <span key={option}><i style={{ backgroundColor: ASSIGNMENT_COLORS[option] }} />{option}</span>
          ))}
        </div>
        {classic && <p className="aura-hint">Vos étagères sont murales : la vue montre les bouteilles fixées au mur.</p>}
      </div>
    </div>
  )
}
