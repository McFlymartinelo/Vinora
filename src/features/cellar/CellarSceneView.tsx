import { useEffect, useRef, useState } from "react"
import { createCellarScene, type CellarSceneHandle } from "./cellar-scene"
import type { CellarConfig, CellarStock } from "./cellar-model"

interface CellarSceneViewProps {
  config: CellarConfig
  stock: CellarStock
  selectedShelf: number
  onSelectShelf: (index: number) => void
  onZoomChange?: (zoom: number) => void
  onReady?: (handle: CellarSceneHandle | null) => void
}

export function CellarSceneView({ config, stock, selectedShelf, onSelectShelf, onZoomChange, onReady }: CellarSceneViewProps) {
  const host = useRef<HTMLDivElement>(null)
  const handle = useRef<CellarSceneHandle | null>(null)
  const [error, setError] = useState<string | null>(null)
  const onSelectShelfRef = useRef(onSelectShelf)
  onSelectShelfRef.current = onSelectShelf
  const onZoomChangeRef = useRef(onZoomChange)
  onZoomChangeRef.current = onZoomChange

  useEffect(() => {
    if (!host.current) return
    let scene: CellarSceneHandle
    try {
      scene = createCellarScene(host.current, {
        config,
        stock,
        selectedShelf,
        onSelectShelf: (index) => onSelectShelfRef.current(index),
        onZoomChange: (zoom) => onZoomChangeRef.current?.(zoom),
      })
    } catch {
      setError("La vue 3D n'est pas disponible sur cet appareil.")
      onReady?.(null)
      return
    }
    handle.current = scene
    onReady?.(scene)
    return () => {
      onReady?.(null)
      scene.dispose()
      handle.current = null
    }
    // La scène est créée une seule fois ; les changements passent par les effets ci-dessous.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { handle.current?.setConfig(config) }, [config])
  useEffect(() => { handle.current?.setStock(stock) }, [stock])
  useEffect(() => { handle.current?.setSelectedShelf(selectedShelf) }, [selectedShelf])

  if (error) {
    return <div className="vinora-cellar__scene-error" role="alert">{error}</div>
  }

  return <div className="vinora-cellar__scene" ref={host} />
}
