import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { Button, Input } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import {
  clampBox,
  clampBoxes,
  defaultBox,
  moveBox,
  resizeBox,
  type DatasetBox,
} from "./dataset-model"

type DragState = {
  mode: "move" | "resize"
  pointerId: number
  startX: number
  startY: number
  index: number
  box: DatasetBox
}

/**
 * Annotation tactile des boîtes sur une photo de rayon : les boîtes
 * pré-remplies par le détecteur sont déplaçables au doigt et redimensionnables
 * par la poignée, avec équivalents clavier (flèches + Maj pour redimensionner).
 */
export function BoxAnnotator({
  open,
  file,
  initialBoxes,
  onCancel,
  onConfirm,
}: {
  open: boolean
  file: File | null
  initialBoxes: DatasetBox[]
  onCancel: () => void
  onConfirm: (boxes: DatasetBox[]) => void
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [boxes, setBoxes] = useState<DatasetBox[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragState | null>(null)

  useEffect(() => {
    if (!open || !file) return
    setBoxes(clampBoxes(initialBoxes))
    setSelected(initialBoxes.length > 0 ? 0 : null)
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file, initialBoxes, open])

  function updateBox(index: number, next: DatasetBox) {
    setBoxes((current) => current.map((box, position) => position === index ? clampBox(next) : box))
  }

  function startDrag(mode: "move" | "resize", index: number, event: PointerEvent<HTMLElement>) {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    setSelected(index)
    dragRef.current = {
      mode,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      index,
      box: { ...boxes[index]! },
    }
  }

  function moveDrag(event: PointerEvent<HTMLElement>) {
    const drag = dragRef.current
    const stage = stageRef.current
    if (!drag || !stage || drag.pointerId !== event.pointerId) return
    const bounds = stage.getBoundingClientRect()
    if (bounds.width <= 0 || bounds.height <= 0) return
    const dx = (event.clientX - drag.startX) / bounds.width
    const dy = (event.clientY - drag.startY) / bounds.height
    const next = drag.mode === "move" ? moveBox(drag.box, dx, dy) : resizeBox(drag.box, dx, dy)
    updateBox(drag.index, next)
  }

  function endDrag(event: PointerEvent<HTMLElement>) {
    if (dragRef.current?.pointerId !== event.pointerId) return
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>, index: number) {
    const box = boxes[index]
    if (!box) return
    const step = event.shiftKey ? 0.05 : 0.01
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault()
      removeBox(index)
      return
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return
    event.preventDefault()
    const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0
    const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0
    updateBox(index, event.shiftKey ? resizeBox(box, dx, dy) : moveBox(box, dx, dy))
  }

  function addBox() {
    const box = defaultBox()
    setBoxes((current) => [...current, box])
    setSelected(boxes.length)
  }

  function removeBox(index: number) {
    setBoxes((current) => {
      const next = current.filter((_, position) => position !== index)
      setSelected((currentSelected) => {
        if (currentSelected == null) return null
        if (currentSelected === index) return next.length > 0 ? Math.max(0, index - 1) : null
        return currentSelected > index ? currentSelected - 1 : currentSelected
      })
      return next
    })
  }

  const selectedBox = selected != null ? boxes[selected] : undefined

  return (
    <Sheet
      open={open}
      onClose={onCancel}
      title="Annoter les bouteilles du rayon"
      description={boxes.length > 0
        ? `${boxes.length} boîte${boxes.length === 1 ? "" : "s"} · déplace au doigt, poignée en bas à droite pour redimensionner.`
        : "Aucune boîte détectée : ajoute-les manuellement autour des bouteilles."}
      className="vinora-dataset-annotator"
      footer={(
        <>
          <Button variant="ghost" onClick={onCancel}>Annuler</Button>
          <Button onClick={() => onConfirm(clampBoxes(boxes))} disabled={boxes.length === 0}>
            Valider les boîtes
          </Button>
        </>
      )}
    >
      <div className="vinora-dataset-annotator__layout">
        <div className="vinora-dataset-annotator__stage" ref={stageRef}>
          {url ? <img src={url} alt="Photo de rayon à annoter" draggable={false} /> : null}
          {boxes.map((box, index) => {
            const active = selected === index
            return (
              <div
                key={index}
                role="group"
                tabIndex={0}
                aria-label={`Boîte ${index + 1}${box.label ? ` : ${box.label}` : ""}. Flèches pour déplacer, Maj+flèches pour redimensionner, Suppr pour retirer.`}
                className={`vinora-dataset-annotator__box${active ? " is-selected" : ""}`}
                style={{
                  left: `${box.x * 100}%`,
                  top: `${box.y * 100}%`,
                  width: `${box.width * 100}%`,
                  height: `${box.height * 100}%`,
                }}
                onPointerDown={(event) => startDrag("move", index, event)}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onFocus={() => setSelected(index)}
                onKeyDown={(event) => handleKeyDown(event, index)}
              >
                <span className="vinora-dataset-annotator__label">{index + 1}{box.label ? ` · ${box.label}` : ""}</span>
                <span
                  role="button"
                  tabIndex={-1}
                  aria-label={`Redimensionner la boîte ${index + 1}`}
                  className="vinora-dataset-annotator__handle"
                  onPointerDown={(event) => startDrag("resize", index, event)}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                />
              </div>
            )
          })}
        </div>
        <div className="vinora-dataset-annotator__toolbar">
          <div className="vinora-dataset-annotator__actions">
            <Button size="sm" variant="outline" onClick={addBox}>Ajouter une boîte</Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={selected == null}
              onClick={() => { if (selected != null) removeBox(selected) }}
            >
              Retirer la boîte
            </Button>
          </div>
          {selectedBox ? (
            <Input
              label={`Étiquette de la boîte ${selected != null ? selected + 1 : ""}`}
              value={selectedBox.label ?? ""}
              maxLength={80}
              placeholder="bottle"
              onChange={(event) => updateBox(selected!, { ...selectedBox, label: event.target.value })}
            />
          ) : null}
          <p className="aura-hint">
            Les boîtes sont enregistrées en coordonnées normalisées (0–1) et exportées en COCO ou YOLO.
          </p>
        </div>
      </div>
    </Sheet>
  )
}
