import { useEffect, useLayoutEffect, useRef, type MouseEvent, type ReactNode, type RefObject } from "react"
import { WINE_REGIONS } from "../../../lib/wine-regions"
import { Button } from "../../aura/react"
import { playSound } from "../../shared/sounds"
import { BACK_LEVEL, useBackLayer } from "../../shared/useBackLayer"
import { FRANCE_MAP_VIEWBOX, FRANCE_OUTLINE_PATH, projectLonLat } from "../statistics/france-map"
import type { Celebration } from "./celebration-model"
import { Medal } from "./Medal"
import "./badges.css"
import "./celebration.css"

export interface CelebrationViewProps {
  celebration: Celebration
  /** Dernière annonce de la file : on peut proposer d'ouvrir l'atlas. */
  last: boolean
  onClose: () => void
  onOpenAtlas: () => void
}

type Of<K extends Celebration["kind"]> = Omit<CelebrationViewProps, "celebration"> & { celebration: Extract<Celebration, { kind: K }> }

export function CelebrationView({ celebration, ...rest }: CelebrationViewProps) {
  if (celebration.kind === "tier") return <TierBanner celebration={celebration} {...rest} />
  if (celebration.kind === "regions") return <RegionMap celebration={celebration} {...rest} />
  return <CollectionPour celebration={celebration} {...rest} />
}

/* ---------- Mouvement ---------- */

const OUT = "cubic-bezier(.22,1,.36,1)"
const IN = "cubic-bezier(.55,0,.9,.45)"
const SPRING = "cubic-bezier(.34,1.46,.64,1)"
const IN_OUT = "cubic-bezier(.65,0,.35,1)"

/** Le vin atteint le bas de l'écran. */
const POUR_AT = 200

type Animate = (selector: string, frames: Keyframe[], delay: number, duration: number, easing: string, stagger?: number) => void

/**
 * Joue la chorégraphie une fois au montage. Le rendu React est l'état final :
 * sans animation (mouvement réduit), l'écran est déjà complet. Les verres
 * trinquent à `toastAt`, quand la médaille apparaît ; avec `pour`, on entend
 * d'abord le vin couler.
 */
function useChoreography(root: RefObject<HTMLElement | null>, toastAt: number, play: (animate: Animate, element: HTMLElement) => void, pour = false) {
  const running = useRef<Animation[]>([])
  const playRef = useRef(play)
  const toastTimer = useRef(0)
  const stopPour = useRef(() => {})

  function toast() {
    toastTimer.current = 0
    playSound("toast")
  }

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    toastTimer.current = window.setTimeout(toast, reduced ? 0 : toastAt)
    if (pour && !reduced) {
      const pourTimer = window.setTimeout(() => { stopPour.current = playSound("pour") }, POUR_AT)
      stopPour.current = () => window.clearTimeout(pourTimer)
    }
    return () => {
      window.clearTimeout(toastTimer.current)
      stopPour.current()
    }
  }, [toastAt, pour])

  useLayoutEffect(() => {
    const element = root.current
    if (!element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const animations: Animation[] = []
    playRef.current((selector, frames, delay, duration, easing, stagger = 0) => {
      element.querySelectorAll(selector).forEach((target, index) => {
        // La courbe porte sur chaque segment, sauf mention contraire.
        const keyframes = frames.map((frame) => ({ easing, ...frame }))
        animations.push(target.animate(keyframes, { delay: delay + index * stagger, duration, fill: "both" }))
      })
    }, element)
    running.current = animations
    return () => animations.forEach((animation) => animation.cancel())
  }, [root])

  /** Termine l'animation en cours ; faux si elle l'était déjà. */
  return () => {
    const active = running.current.filter((animation) => animation.playState === "running")
    active.forEach((animation) => animation.finish())
    if (active.length > 0 && toastTimer.current) {
      window.clearTimeout(toastTimer.current)
      stopPour.current()
      toast()
    }
    return active.length > 0
  }
}

function revealCopy(animate: Animate, delay: number) {
  animate(".vinora-fete__copy > *", [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], delay, 420, OUT, 70)
}

function shine(animate: Animate, delay: number) {
  animate(".vinora-fete__glint i", [{ transform: "translateX(-260%) rotate(20deg)" }, { transform: "translateX(260%) rotate(20deg)" }], delay, 750, IN_OUT)
}

/* ---------- Plein écran ---------- */

function Stage({ celebration, last, onClose, onOpenAtlas, className, tone, toastAt, pour, play, children }: CelebrationViewProps & {
  className: string
  tone?: string
  toastAt: number
  pour?: boolean
  play: (animate: Animate, element: HTMLElement) => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useBackLayer(true, BACK_LEVEL.celebration, onClose)

  // Avant la chorégraphie : une boîte fermée n'a pas de dimensions.
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    dialog.showModal()
    dialog.focus({ preventScroll: true })
    return () => dialog.close()
  }, [])
  const finish = useChoreography(ref, toastAt, play, pour)

  // Un toucher pendant l'animation la termine, sans déclencher un bouton encore
  // invisible. `detail` vaut 0 au clavier et avec un lecteur d'écran.
  function skipAnimation(event: MouseEvent) {
    if (event.detail > 0 && finish()) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      className={`vinora-badges vinora-fete ${className}`}
      data-tone={tone}
      aria-labelledby="badge-celebration-title"
      aria-describedby="badge-celebration-text"
      onClickCapture={skipAnimation}
      onCancel={(event) => { event.preventDefault(); onClose() }}
    >
      <div className="vinora-fete__stage">
        {children}
        <div className="vinora-fete__copy">
          <h2 id="badge-celebration-title">{celebration.title}</h2>
          <p id="badge-celebration-text">{celebration.text}</p>
          <p className="vinora-fete__next">{celebration.next}</p>
          {last ? <Button block size="lg" className="vinora-fete__cta" onClick={onOpenAtlas}>Voir mon atlas</Button> : null}
          <Button block size="lg" variant={last ? "ghost" : "primary"} className={last ? "vinora-fete__later" : "vinora-fete__cta"} onClick={onClose}>Continuer</Button>
        </div>
      </div>
    </dialog>
  )
}

/* ---------- Nouvelle région : la tache sur la carte ---------- */

const CENTER = { x: FRANCE_MAP_VIEWBOX.width / 2, y: FRANCE_MAP_VIEWBOX.height / 2 }
const ZOOM = 2.1
// Plus petite que la médaille au zoom normal, l'île disparaîtrait dessous.
const CORSICA_ZOOM = 3.6

/** Contour irrégulier d'une goutte étalée. */
function stainPath(radius: number, seed: number) {
  const count = 14
  const points = Array.from({ length: count }, (_, index) => {
    const angle = index / count * 2 * Math.PI
    const reach = radius * (1 + 0.13 * Math.sin(index * 2.3 + seed) + 0.07 * Math.sin(index * 4.1 + seed * 2))
    return [reach * Math.cos(angle), reach * Math.sin(angle)]
  })
  const middle = (a: number[], b: number[]) => `${((a[0] + b[0]) / 2).toFixed(1)} ${((a[1] + b[1]) / 2).toFixed(1)}`
  return `M${middle(points[count - 1], points[0])}${points.map((point, index) =>
    `Q${point[0].toFixed(1)} ${point[1].toFixed(1)} ${middle(point, points[(index + 1) % count])}`).join("")}Z`
}

function RegionMap(props: Of<"regions">) {
  const { regions, unlockedCount } = props.celebration
  const alone = regions.length === 1
  const points = regions.map((region) => ({ region, ...projectLonLat(region.position) }))
  const discovered = new Set(regions.map((region) => region.id))
  const zoom = regions[0].id === "corse" ? CORSICA_ZOOM : ZOOM
  const zoomed = alone
    ? `translate(${CENTER.x - points[0].x * zoom}px, ${CENTER.y - points[0].y * zoom}px) scale(${zoom})`
    : "none"

  function play(animate: Animate) {
    animate(".vinora-fete__stage", [{ opacity: 0 }, { opacity: 1 }], 0, 350, "ease")
    if (alone) {
      animate(".vinora-fete__france", [{ transform: "none" }, { transform: zoomed }], 400, 900, IN_OUT)
      animate(".vinora-fete__drop", [
        { transform: "translateY(-340px)", opacity: 1 },
        { transform: "none", opacity: 1, offset: 0.98 },
        { transform: "none", opacity: 0 },
      ], 900, 430, IN)
      animate(".vinora-fete__stain", [{ transform: "scale(0)" }, { transform: "scale(.75)", offset: 0.35 }, { transform: "scale(1)" }], 1310, 1100, OUT)
      animate(".vinora-fete__ring", [
        { transform: "scale(.6)", opacity: 0 },
        { transform: "scale(.8)", opacity: 0.9, offset: 0.1 },
        { transform: "scale(2.1)", opacity: 0 },
      ], 1850, 900, OUT)
      animate(".vinora-fete__medal", [{ transform: "scale(0) rotate(-25deg)" }, { transform: "none" }], 1700, 620, SPRING)
      shine(animate, 2300)
      revealCopy(animate, 2000)
    } else {
      animate(".vinora-fete__stain", [{ transform: "scale(0)" }, { transform: "scale(1)" }], 500, 650, OUT, 200)
      animate(".vinora-fete__pin", [{ transform: "scale(0)" }, { transform: "scale(1)" }], 650, 420, SPRING, 200)
      revealCopy(animate, 900 + regions.length * 200)
    }
  }

  return (
    <Stage {...props} className="vinora-fete--map" toastAt={alone ? 1850 : 750} play={play}>
      <p className="vinora-fete__count"><span>Mon atlas</span><span><b className="aura-num">{unlockedCount}</b> / {WINE_REGIONS.length} régions</span></p>
      <div className="vinora-fete__art" aria-hidden="true">
        <svg viewBox={`0 0 ${FRANCE_MAP_VIEWBOX.width} ${FRANCE_MAP_VIEWBOX.height}`} className="vinora-fete__map">
          <clipPath id="badge-celebration-france"><path d={FRANCE_OUTLINE_PATH} clipRule="evenodd" /></clipPath>
          <g className="vinora-fete__france" style={{ transform: zoomed }}>
            <path d={FRANCE_OUTLINE_PATH} fillRule="evenodd" className="vinora-fete__land" />
            <g clipPath="url(#badge-celebration-france)">
              {points.map(({ region, x, y }, index) => (
                <g key={region.id} transform={`translate(${x} ${y})`}>
                  <path className="vinora-fete__stain" data-tone={region.tone} d={stainPath(alone ? 58 : 27, index + 1)} />
                </g>
              ))}
            </g>
            {WINE_REGIONS.filter((region) => !discovered.has(region.id)).map((region) => {
              const { x, y } = projectLonLat(region.position)
              return <circle key={region.id} cx={x} cy={y} r="4.5" className="vinora-badges__pin-locked" />
            })}
            {alone ? null : points.map(({ region, x, y }) => (
              <circle key={region.id} cx={x} cy={y} r="8" className="vinora-fete__pin" data-tier={region.tier} />
            ))}
          </g>
          {alone ? (
            <>
              <path className="vinora-fete__drop" data-tone={regions[0].tone} d={`M${CENTER.x} ${CENTER.y - 28}c0 12 14 18 14 29a14 14 0 0 1-28 0c0-11 14-17 14-29Z`} />
              <circle className="vinora-fete__ring" data-tier={regions[0].tier} cx={CENTER.x} cy={CENTER.y} r="75" />
            </>
          ) : null}
        </svg>
        {alone ? <CelebrationMedal><Medal tier={regions[0].tier} tone={regions[0].tone} /></CelebrationMedal> : null}
      </div>
    </Stage>
  )
}

function CelebrationMedal({ children }: { children: ReactNode }) {
  return (
    <div className="vinora-fete__medal">
      {children}
      <span className="vinora-fete__glint"><i /></span>
    </div>
  )
}

/* ---------- Collection : l'écran se remplit ---------- */

function CollectionPour(props: Of<"collection">) {
  function play(animate: Animate, element: HTMLElement) {
    const height = element.clientHeight
    animate(".vinora-fete__veil", [{ opacity: 0 }, { opacity: 1 }], 200, 1100, "ease")
    animate(".vinora-fete__stream", [
      { transform: `translateY(${-height}px)` },
      { transform: "none", offset: 0.2 },
      { transform: "none", offset: 0.78 },
      { transform: `translateY(${height}px)` },
    ], 0, 1700, IN)
    animate(".vinora-fete__liquid", [{ transform: `translateY(${height * 0.7}px)` }, { transform: "none" }], 280, 1700, IN_OUT)
    animate(".vinora-fete__wave", [{ transform: "translateX(-22%)" }, { transform: "none" }], 280, 3800, OUT)
    animate(".vinora-fete__bubble", [
      { transform: "translateY(45vh)", opacity: 0 },
      { opacity: 0.6, offset: 0.3 },
      { transform: "none", opacity: 0 },
    ], 1100, 1200, "ease-out", 170)
    animate(".vinora-fete__medal", [
      { transform: `translateY(${height * 0.75}px) rotate(-30deg)` },
      { transform: "translateY(-26px) rotate(9deg)", offset: 0.45, easing: IN_OUT },
      { transform: "translateY(11px) rotate(-5deg)", offset: 0.65, easing: IN_OUT },
      { transform: "translateY(-4px) rotate(2deg)", offset: 0.84, easing: IN_OUT },
      { transform: "none" },
    ], 1300, 2300, OUT)
    revealCopy(animate, 2150)
    shine(animate, 2800)
  }

  return (
    <Stage {...props} className="vinora-fete--pour" toastAt={2100} pour play={play}>
      <div className="vinora-fete__veil" aria-hidden="true" />
      <div className="vinora-fete__stream" aria-hidden="true" />
      <div className="vinora-fete__liquid" aria-hidden="true"><Wave back /><Wave /></div>
      <div className="vinora-fete__art" aria-hidden="true">
        <CelebrationMedal><Medal tier={3} tone="wine" collection /></CelebrationMedal>
      </div>
      <div className="vinora-fete__liquid vinora-fete__liquid--front" aria-hidden="true">
        <Wave />
        {[20, 35, 65, 79, 50, 27, 73].map((left, index) => (
          <i key={left} className="vinora-fete__bubble" style={{ left: `${left}%`, width: 10 + index % 3 * 4, height: 10 + index % 3 * 4 }} />
        ))}
      </div>
    </Stage>
  )
}

function Wave({ back = false }: { back?: boolean }) {
  return (
    <svg className={`vinora-fete__wave${back ? " is-back" : ""}`} viewBox="0 0 900 30" preserveAspectRatio="none">
      <path d={`M0 15${[0, 1, 2, 3, 4, 5].map((index) => `q75 ${index % 2 ? 22 : -22} 150 0`).join("")}V31H0Z`} />
    </svg>
  )
}

/* ---------- Argent et or : le bandeau ---------- */

const BANNER_MS = 7000

function TierBanner({ celebration, onClose, onOpenAtlas }: Of<"tier">) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  const { region, progress } = celebration

  useEffect(() => { closeRef.current = onClose })

  useChoreography(ref, 1100, (animate) => {
    animate(".vinora-fete-banner__card", [{ transform: "translateY(-200%)" }, { transform: "none" }], 0, 650, SPRING)
    animate(".vinora-fete-banner__coin", [
      { transform: "rotateY(0deg) scale(1)" },
      { transform: "rotateY(330deg) scale(1.14)", offset: 0.55 },
      { transform: "rotateY(540deg) scale(1)" },
    ], 650, 1100, OUT)
    animate(".vinora-fete-banner__track i", [{ transform: `scaleX(${progress.from})` }, { transform: `scaleX(${progress.to})` }], 1150, 800, OUT)
    shine(animate, 1600)
  })

  // Le bandeau repart seul, sauf si on est en train de l'utiliser.
  useEffect(() => {
    let leaving: Animation | undefined
    let timer = window.setTimeout(function leave() {
      const element = ref.current
      if (element?.matches(":hover, :focus-within")) {
        timer = window.setTimeout(leave, 1500)
        return
      }
      if (!element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        closeRef.current()
        return
      }
      leaving = element.animate([{ transform: "none" }, { transform: "translateY(-120%)" }], { duration: 320, easing: IN, fill: "forwards" })
      leaving.onfinish = () => closeRef.current()
    }, BANNER_MS)
    return () => {
      window.clearTimeout(timer)
      leaving?.cancel()
    }
  }, [])

  return (
    <div ref={ref} className="vinora-badges vinora-fete-banner" role="status">
      <div className="vinora-fete-banner__card">
        <button type="button" className="vinora-fete-banner__open" onClick={onOpenAtlas}>
          <span className="vinora-fete-banner__scene" aria-hidden="true">
            <span className="vinora-fete-banner__coin">
              <span><Medal tier={region.previousTier} tone={region.tone} /></span>
              <span><Medal tier={region.tier} tone={region.tone} /><span className="vinora-fete__glint"><i /></span></span>
            </span>
          </span>
          <span className="vinora-fete-banner__copy">
            <strong>{celebration.title}</strong>
            <span>{celebration.text}</span>
          </span>
          <span className="vinora-fete-banner__track">
            {celebration.next}
            <span aria-hidden="true"><i style={{ transform: `scaleX(${progress.to})` }} /></span>
          </span>
        </button>
        <button type="button" className="vinora-fete-banner__close" aria-label="Fermer" onClick={onClose}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>
        </button>
      </div>
    </div>
  )
}
