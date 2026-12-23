import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { Button } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"

interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

type DragMode = "move" | "nw" | "ne" | "sw" | "se"

const INITIAL_CROP: CropRect = { x: 0.06, y: 0.12, w: 0.88, h: 0.76 }
const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 }
const MIN_SIZE = 0.12
const OUTPUT_MAX_EDGE = 2000

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Recadrage de la photo d'étiquette avant l'OCR : l'utilisateur ajuste le
 * cadre autour du texte utile pour retirer le décor et le verre autour.
 */
export function LabelCropSheet({
  file,
  open,
  onCancel,
  onConfirm,
}: {
  file: File | null
  open: boolean
  onCancel: () => void
  onConfirm: (cropped: File) => void
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [crop, setCrop] = useState<CropRect>(INITIAL_CROP)
  const [loaded, setLoaded] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const dragRef = useRef<{ mode: DragMode; pointerId: number; startX: number; startY: number; crop: CropRect } | null>(null)

  useEffect(() => {
    if (!file) {
      setUrl(null)
      return
    }
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    setCrop(INITIAL_CROP)
    setLoaded(false)
    setError(null)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])

  function startDrag(mode: DragMode, event: PointerEvent<HTMLElement>) {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      mode,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      crop: { ...crop },
    }
  }

  function moveDrag(event: PointerEvent<HTMLElement>) {
    const drag = dragRef.current
    const frame = frameRef.current
    if (!drag || !frame || drag.pointerId !== event.pointerId) return
    const bounds = frame.getBoundingClientRect()
    if (bounds.width <= 0 || bounds.height <= 0) return
    const dx = (event.clientX - drag.startX) / bounds.width
    const dy = (event.clientY - drag.startY) / bounds.height

    if (drag.mode === "move") {
      setCrop({
        ...drag.crop,
        x: clamp(drag.crop.x + dx, 0, 1 - drag.crop.w),
        y: clamp(drag.crop.y + dy, 0, 1 - drag.crop.h),
      })
      return
    }

    let { x, y, w, h } = drag.crop
    const right = x + w
    const bottom = y + h
    if (drag.mode === "nw" || drag.mode === "sw") {
      x = clamp(x + dx, 0, right - MIN_SIZE)
      w = right - x
    } else {
      w = clamp(w + dx, MIN_SIZE, 1 - x)
    }
    if (drag.mode === "nw" || drag.mode === "ne") {
      y = clamp(y + dy, 0, bottom - MIN_SIZE)
      h = bottom - y
    } else {
      h = clamp(h + dy, MIN_SIZE, 1 - y)
    }
    setCrop({ x, y, w, h })
  }

  function endDrag(event: PointerEvent<HTMLElement>) {
    if (dragRef.current?.pointerId !== event.pointerId) return
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  function moveWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 0.05 : 0.01
    let dx = 0
    let dy = 0
    if (event.key === "ArrowLeft") dx = -step
    else if (event.key === "ArrowRight") dx = step
    else if (event.key === "ArrowUp") dy = -step
    else if (event.key === "ArrowDown") dy = step
    else return
    event.preventDefault()
    setCrop((current) => ({
      ...current,
      x: clamp(current.x + dx, 0, 1 - current.w),
      y: clamp(current.y + dy, 0, 1 - current.h),
    }))
  }

  async function confirmCrop() {
    const image = imageRef.current
    if (!file || !image || !image.naturalWidth || !image.naturalHeight) {
      setError("L’image n’a pas pu être chargée.")
      return
    }
    setPreparing(true)
    setError(null)
    try {
      const sourceWidth = image.naturalWidth
      const sourceHeight = image.naturalHeight
      const sx = clamp(Math.round(crop.x * sourceWidth), 0, sourceWidth - 1)
      const sy = clamp(Math.round(crop.y * sourceHeight), 0, sourceHeight - 1)
      const sw = clamp(Math.round(crop.w * sourceWidth), 1, sourceWidth - sx)
      const sh = clamp(Math.round(crop.h * sourceHeight), 1, sourceHeight - sy)
      const scale = Math.min(1, OUTPUT_MAX_EDGE / Math.max(sw, sh))
      const width = Math.max(1, Math.round(sw * scale))
      const height = Math.max(1, Math.round(sh * scale))

      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext("2d")
      if (!context) throw new Error("Recadrage indisponible sur ce navigateur.")
      context.fillStyle = "white"
      context.fillRect(0, 0, width, height)
      context.drawImage(image, sx, sy, sw, sh, 0, 0, width, height)

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9))
      if (!blob) throw new Error("Impossible de préparer la photo recadrée.")
      const baseName = file.name.replace(/\.[^.]+$/, "") || "etiquette"
      onConfirm(new File([blob], `${baseName}-recadree.jpg`, { type: "image/jpeg" }))
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : "Impossible de préparer la photo recadrée.")
    } finally {
      setPreparing(false)
    }
  }

  const handles: Array<{ mode: DragMode; label: string }> = [
    { mode: "nw", label: "Coin haut gauche" },
    { mode: "ne", label: "Coin haut droit" },
    { mode: "sw", label: "Coin bas gauche" },
    { mode: "se", label: "Coin bas droit" },
  ]

  return (
    <Sheet
      open={open}
      onClose={onCancel}
      title="Recadrer l’étiquette"
      description="Cadre la zone lisible : producteur, appellation et millésime. Les reflets et le décor autour sont ignorés."
      className="vinora-crop-sheet"
      footer={(
        <>
          <Button variant="ghost" onClick={onCancel} disabled={preparing}>Annuler</Button>
          <Button onClick={() => void confirmCrop()} loading={preparing} disabled={!loaded}>Lire cette zone</Button>
        </>
      )}
    >
      <div className="vinora-crop">
        {url ? (
          <div className="vinora-crop__stage">
            <div ref={frameRef} className="vinora-crop__frame">
              <img
                ref={imageRef}
                src={url}
                alt="Photo de l’étiquette à recadrer"
                draggable={false}
                onLoad={() => setLoaded(true)}
                onError={() => setError("L’image n’a pas pu être chargée.")}
              />
              <div
                className="vinora-crop__box"
                role="group"
                aria-label="Zone de recadrage. Utilise les flèches du clavier pour la déplacer."
                tabIndex={0}
                style={{
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.w * 100}%`,
                  height: `${crop.h * 100}%`,
                }}
                onKeyDown={moveWithKeyboard}
                onPointerDown={(event) => startDrag("move", event)}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                <span className="vinora-crop__grid" aria-hidden="true" />
                {handles.map((handle) => (
                  <span
                    key={handle.mode}
                    className={`vinora-crop__handle vinora-crop__handle--${handle.mode}`}
                    aria-hidden="true"
                    onPointerDown={(event) => startDrag(handle.mode, event)}
                    onPointerMove={moveDrag}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                  />
                ))}
              </div>
            </div>
          </div>
        ) : null}
        <div className="vinora-crop__toolbar">
          <p className="aura-hint">Fais glisser le cadre pour le déplacer, les coins pour l’ajuster.</p>
          <Button type="button" size="sm" variant="ghost" onClick={() => setCrop(FULL_CROP)} disabled={!loaded || preparing}>
            Toute la photo
          </Button>
        </div>
        {error ? <p className="aura-error-text" role="alert">{error}</p> : null}
      </div>
    </Sheet>
  )
}
