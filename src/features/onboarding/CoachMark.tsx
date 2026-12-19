import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react"
import { createPortal } from "react-dom"
import { Button } from "../../aura/react"
import "./onboarding.css"

interface Rect { top: number; left: number; width: number; height: number }

const GAP = 12
const MARGIN = 12
const PAD = 6

/**
 * Bulle guidée posée sur un élément réel de l'app (`selector`).
 * Le voile et le halo ne bloquent pas les clics : l'utilisateur peut agir
 * directement sur l'élément mis en avant, ou ailleurs.
 */
export function CoachMark({
  selector,
  eyebrow,
  title,
  text,
  progress,
  primaryLabel = "Compris",
  onPrimary,
  onSkip,
}: {
  selector: string
  eyebrow?: string
  title: string
  text: string
  progress?: string
  primaryLabel?: string
  onPrimary: () => void
  onSkip?: () => void
}) {
  const [rect, setRect] = useState<Rect | null>(null)
  const [bubbleHeight, setBubbleHeight] = useState(0)
  const bubbleRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const onPrimaryRef = useRef(onPrimary)
  onPrimaryRef.current = onPrimary

  // La cible peut apparaître après un chargement : on la guette un moment.
  useEffect(() => {
    let frame = 0
    let tries = 0
    let target: Element | null = null
    let scrolled = false
    const measure = () => {
      target = target?.isConnected ? target : document.querySelector(selector)
      if (!target) {
        if (tries++ < 240) frame = requestAnimationFrame(measure)
        else setRect(null)
        return
      }
      if (!scrolled) {
        scrolled = true
        target.scrollIntoView({ block: "center", behavior: "auto" })
      }
      const box = target.getBoundingClientRect()
      setRect({ top: box.top, left: box.left, width: box.width, height: box.height })
    }
    const onChange = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure) }
    measure()
    window.addEventListener("resize", onChange)
    window.addEventListener("scroll", onChange, true)
    const observer = new ResizeObserver(onChange)
    observer.observe(document.body)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("resize", onChange)
      window.removeEventListener("scroll", onChange, true)
      observer.disconnect()
    }
  }, [selector])

  const hasRect = rect != null
  useLayoutEffect(() => {
    if (bubbleRef.current) setBubbleHeight(bubbleRef.current.offsetHeight)
  }, [rect, title, text])

  useEffect(() => {
    // Focus sur l'action principale à l'apparition de la bulle.
    if (hasRect) bubbleRef.current?.querySelector<HTMLButtonElement>("[data-coach-primary]")?.focus({ preventScroll: true })
  }, [hasRect])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onPrimaryRef.current()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [])

  if (typeof document === "undefined") return null

  const viewportHeight = window.innerHeight
  const viewportWidth = window.innerWidth
  const width = Math.min(360, viewportWidth - MARGIN * 2)
  let bubbleStyle: CSSProperties
  let placement: "above" | "below" | "center" = "center"
  let arrowLeft = width / 2
  if (rect) {
    const spaceBelow = viewportHeight - (rect.top + rect.height + PAD)
    const fitsBelow = spaceBelow >= bubbleHeight + GAP + MARGIN
    const fitsAbove = rect.top - PAD >= bubbleHeight + GAP + MARGIN
    placement = fitsBelow || !fitsAbove && spaceBelow > rect.top ? "below" : "above"
    const centerX = rect.left + rect.width / 2
    const left = Math.max(MARGIN, Math.min(viewportWidth - width - MARGIN, centerX - width / 2))
    arrowLeft = Math.max(20, Math.min(width - 20, centerX - left))
    const top = placement === "below"
      ? Math.min(rect.top + rect.height + PAD + GAP, viewportHeight - bubbleHeight - MARGIN)
      : Math.max(MARGIN, rect.top - PAD - GAP - bubbleHeight)
    bubbleStyle = { top, left, width }
  } else {
    bubbleStyle = { left: (viewportWidth - width) / 2, width, bottom: 96 }
  }

  return createPortal(
    <div className="vinora-coach" data-placement={placement}>
      {rect ? (
        <div
          className="vinora-coach__spot"
          aria-hidden="true"
          style={{ top: rect.top - PAD, left: rect.left - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }}
        />
      ) : <div className="vinora-coach__veil" aria-hidden="true" />}
      <div
        ref={bubbleRef}
        className="vinora-coach__bubble"
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        style={{ ...bubbleStyle, "--vinora-coach-arrow": `${arrowLeft}px` } as CSSProperties}
      >
        {eyebrow ? <p className="aura-eyebrow">{eyebrow}</p> : null}
        <h2 id={titleId} className="vinora-coach__title">{title}</h2>
        <p className="vinora-coach__text">{text}</p>
        <div className="vinora-coach__row">
          <span className="vinora-coach__progress">{progress}</span>
          <span className="vinora-coach__actions">
            {onSkip ? <Button size="sm" variant="ghost" onClick={onSkip}>Passer le tuto</Button> : null}
            <Button size="sm" data-coach-primary onClick={onPrimary}>{primaryLabel}</Button>
          </span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
