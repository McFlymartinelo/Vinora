import { useCallback, useEffect, useRef, useState } from "react"
import { Button, Card } from "../../aura/react"
import { bottleInsideFrame, type BottleBox, type FrameRect } from "./bottle-frame"
import { evaluateFileQuality } from "./image-quality"

const DETECT_INTERVAL_MS = 350
const HOLD_MS = 700
const FULL_FRAME: FrameRect = { x: 0, y: 0, width: 1, height: 1 }

type CaptureStatus = "loading" | "ready" | "detected" | "capturing" | "unavailable"

type ImageCaptureCtor = new (track: MediaStreamTrack) => { takePhoto(): Promise<Blob> }

/**
 * Capture la meilleure photo possible sans dégrader le flux vidéo de
 * détection : `ImageCapture.takePhoto()` utilise en général la résolution
 * photo native du capteur, sinon on retombe sur la frame vidéo.
 */
async function takeBestPhoto(video: HTMLVideoElement, track: MediaStreamTrack | null): Promise<Blob | null> {
  const ctor = (globalThis as unknown as { ImageCapture?: ImageCaptureCtor }).ImageCapture
  if (track && typeof ctor === "function") {
    try {
      const capture = new ctor(track)
      const blob = await capture.takePhoto()
      if (blob && blob.size > 0) return blob
    } catch {
      // Certains navigateurs exposent ImageCapture sans support takePhoto.
    }
  }
  const canvas = document.createElement("canvas")
  canvas.width = video.videoWidth
  canvas.height = video.videoHeight
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Impossible de préparer la photo.")
  context.drawImage(video, 0, 0)
  return new Promise<Blob | null>((resolveBlob) => canvas.toBlob(resolveBlob, "image/jpeg", 0.92))
}

/**
 * Appareil photo « bouteille » : le détecteur surveille la vidéo et déclenche
 * tout seul dès qu'une bouteille reste stable. Le cadre fixe est optionnel
 * (`frame`) ; sans lui, toutes les bouteilles détectées sont entourées et la
 * plus grande/centrale déclenche la capture. Un obturateur manuel reste
 * disponible si la détection ou le contrôle qualité bloque l'automatisme.
 */
export function BottleCapture({ active, onCapture, frame = null }: {
  active: boolean
  onCapture: (file: File) => Promise<void> | void
  frame?: FrameRect | null
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const loopRef = useRef<number | null>(null)
  const holdRef = useRef<number | null>(null)
  const lastDetectRef = useRef(0)
  const detectingRef = useRef(false)
  const capturingRef = useRef(false)
  const suppressAutoUntilRef = useRef(0)
  const detectorRef = useRef<typeof import("./bottle-detector") | null>(null)
  const [status, setStatus] = useState<CaptureStatus>("loading")
  const [error, setError] = useState<string | null>(null)
  const [qualityWarning, setQualityWarning] = useState<string | null>(null)
  const [boxes, setBoxes] = useState<BottleBox[]>([])
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })

  const capture = useCallback(async (options: { auto?: boolean } = {}) => {
    if (capturingRef.current) return
    const video = videoRef.current
    const track = streamRef.current?.getVideoTracks()[0] ?? null
    if (!video || (!video.videoWidth && !track)) return
    capturingRef.current = true
    setStatus("capturing")
    setError(null)
    try {
      const blob = await takeBestPhoto(video, track)
      if (!blob) throw new Error("Impossible de préparer la photo.")
      const quality = await evaluateFileQuality(blob)
      if (quality && !quality.acceptable) {
        setError(quality.errors.join(" ") || "Photo refusée par le contrôle qualité.")
        setQualityWarning(null)
        holdRef.current = null
        if (options.auto) suppressAutoUntilRef.current = performance.now() + 2500
        setStatus("ready")
        return
      }
      if (quality?.warnings.length) {
        setQualityWarning(quality.warnings.join(" "))
        // En déclenchement automatique, on laisse l'utilisateur choisir de
        // reprendre ou d'envoyer manuellement une photo simplement avertie.
        if (options.auto) {
          holdRef.current = null
          suppressAutoUntilRef.current = performance.now() + 2500
          setStatus("ready")
          return
        }
      } else {
        setQualityWarning(null)
      }
      const type = blob.type || "image/jpeg"
      const extension = type.includes("png") ? "png" : "jpg"
      if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.(60)
      setBoxes([])
      holdRef.current = null
      await onCapture(new File([blob], `vinora-bouteille-${Date.now()}.${extension}`, { type }))
      setStatus("ready")
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "La photo n’a pas pu être prise.")
      setStatus("ready")
    } finally {
      capturingRef.current = false
    }
  }, [onCapture])

  useEffect(() => {
    if (!active) return
    let disposed = false
    setError(null)
    setQualityWarning(null)
    setBoxes([])
    setStatus("loading")
    void (async () => {
      try {
        // La vidéo reste volontairement en 1280×720 pour la détection fluide :
        // la photo finale est prise via ImageCapture en haute résolution.
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        })
        if (disposed) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        streamRef.current = stream
        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        await video.play()
        try {
          const detectorModule = await import("./bottle-detector")
          if (disposed) return
          await detectorModule.getBottleDetector().warmup()
          detectorRef.current = detectorModule
          if (!disposed) setStatus("ready")
        } catch {
          if (!disposed) {
            setStatus("unavailable")
            setError("Détection automatique indisponible : utilise le bouton « Prendre la photo ».")
          }
        }
      } catch {
        if (!disposed) {
          setStatus("unavailable")
          setError("Caméra inaccessible. Vérifie la permission ou utilise la saisie manuelle.")
        }
      }
    })()

    return () => {
      disposed = true
      if (loopRef.current != null) cancelAnimationFrame(loopRef.current)
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
      detectorRef.current = null
      holdRef.current = null
    }
  }, [active])

  useEffect(() => {
    if (!active) return
    let disposed = false
    const tick = () => {
      if (disposed) return
      const video = videoRef.current
      const now = performance.now()
      if (
        video && video.readyState >= 2 && video.videoWidth > 0
        && !detectingRef.current && !capturingRef.current
        && now - lastDetectRef.current >= DETECT_INTERVAL_MS
      ) {
        const detectorModule = detectorRef.current
        if (!detectorModule) {
          loopRef.current = requestAnimationFrame(tick)
          return
        }
        lastDetectRef.current = now
        detectingRef.current = true
        void detectorModule.detectBottles(video).then((foundBoxes) => {
          if (disposed) return
          setBoxes(foundBoxes)
          const frameRect = frame ?? FULL_FRAME
          const found = foundBoxes.find((candidate) => bottleInsideFrame(candidate, frameRect, video.videoWidth, video.videoHeight)) ?? null
          if (found && status !== "unavailable") {
            if (now < suppressAutoUntilRef.current) {
              holdRef.current = null
              setStatus("ready")
              return
            }
            if (holdRef.current == null) holdRef.current = now
            else if (now - holdRef.current >= HOLD_MS) {
              holdRef.current = null
              void capture({ auto: true })
            } else {
              setStatus("detected")
            }
          } else {
            holdRef.current = null
            setStatus((current) => current === "unavailable" ? current : "ready")
          }
        }).catch(() => {
          if (!disposed) {
            setStatus("unavailable")
            setError("Détection automatique interrompue : l’obturateur manuel reste disponible.")
          }
        }).finally(() => {
          detectingRef.current = false
        })
      }
      loopRef.current = requestAnimationFrame(tick)
    }
    loopRef.current = requestAnimationFrame(tick)
    return () => {
      disposed = true
      if (loopRef.current != null) cancelAnimationFrame(loopRef.current)
    }
  }, [active, capture, frame, status])

  if (!active) return null

  const message = status === "loading"
    ? "Chargement du détecteur de bouteilles…"
    : status === "detected"
      ? frame
        ? "Bouteille dans le cadre — stabilise la photo…"
        : "Bouteille détectée — stabilise la photo…"
      : status === "capturing"
        ? "Photo prise, analyse en cours…"
        : status === "unavailable"
          ? "Mode manuel : cadre la bouteille puis appuie sur le bouton."
          : qualityWarning
            ? "Photo passée avec un avertissement qualité : reprends-la ou appuie sur « Prendre la photo » pour l’envoyer."
            : frame
              ? "Place une bouteille dans le cadre : la photo se déclenche toute seule."
              : "Place une bouteille devant la caméra : la photo se déclenche toute seule."

  const frameRect = frame ?? FULL_FRAME

  return (
    <Card variant="soft" className="vinora-capture">
      <div className="vinora-capture__stage">
        <video
          ref={videoRef}
          className="vinora-capture__video"
          playsInline
          muted
          autoPlay
          aria-label="Aperçu de l'appareil photo pour cadrer une bouteille"
          onLoadedMetadata={(event) => setDimensions({
            width: event.currentTarget.videoWidth,
            height: event.currentTarget.videoHeight,
          })}
        />
        {frame ? (
          <div
            className={`vinora-capture__frame${status === "detected" ? " vinora-capture__frame--detected" : ""}`}
            style={{
              left: `${frame.x * 100}%`,
              top: `${frame.y * 100}%`,
              width: `${frame.width * 100}%`,
              height: `${frame.height * 100}%`,
            }}
            aria-hidden="true"
          >
            <span className="vinora-capture__hint">Cadre bouteille</span>
          </div>
        ) : null}
        {boxes.map((box, index) => {
          if (dimensions.width <= 0 || dimensions.height <= 0) return null
          const activeBox = bottleInsideFrame(box, frameRect, dimensions.width, dimensions.height)
          return (
            <div
              key={`${index}-${Math.round(box.x)}-${Math.round(box.y)}-${Math.round(box.width)}`}
              className={`vinora-capture__box${activeBox ? " vinora-capture__box--active" : ""}`}
              style={{
                left: `${(box.x / dimensions.width) * 100}%`,
                top: `${(box.y / dimensions.height) * 100}%`,
                width: `${(box.width / dimensions.width) * 100}%`,
                height: `${(box.height / dimensions.height) * 100}%`,
              }}
              aria-hidden="true"
            />
          )
        })}
      </div>
      <p className="aura-hint" role="status">{message}</p>
      {qualityWarning && status !== "capturing" ? (
        <p className="aura-hint vinora-capture__quality" role="status">Qualité : {qualityWarning}</p>
      ) : null}
      {error ? <p className="aura-error-text" role="alert">{error}</p> : null}
      <Button block onClick={() => void capture()} disabled={status === "loading" || status === "capturing"}>
        Prendre la photo
      </Button>
    </Card>
  )
}
