import { useCallback, useEffect, useRef, useState } from "react"
import { Button, Card } from "../../aura/react"
import { bottleInsideFrame, type BottleBox } from "./bottle-frame"

const FRAME = { x: 0.28, y: 0.1, width: 0.44, height: 0.8 }
const DETECT_INTERVAL_MS = 350
const HOLD_MS = 700

type CaptureStatus = "loading" | "ready" | "detected" | "capturing" | "unavailable"

/**
 * Appareil photo « bouteille » : le détecteur surveille la vidéo et déclenche
 * tout seul dès qu'une bouteille reste dans le cadre. Un obturateur manuel
 * reste disponible si la détection échoue.
 */
export function BottleCapture({ active, onCapture }: {
  active: boolean
  onCapture: (file: File) => Promise<void> | void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const loopRef = useRef<number | null>(null)
  const holdRef = useRef<number | null>(null)
  const lastDetectRef = useRef(0)
  const detectingRef = useRef(false)
  const capturingRef = useRef(false)
  const detectorRef = useRef<typeof import("./bottle-detector") | null>(null)
  const [status, setStatus] = useState<CaptureStatus>("loading")
  const [error, setError] = useState<string | null>(null)
  const [box, setBox] = useState<BottleBox | null>(null)
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })

  const capture = useCallback(async () => {
    if (capturingRef.current) return
    const video = videoRef.current
    if (!video || !video.videoWidth) return
    capturingRef.current = true
    setStatus("capturing")
    try {
      const canvas = document.createElement("canvas")
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const context = canvas.getContext("2d")
      if (!context) throw new Error("Impossible de préparer la photo.")
      context.drawImage(video, 0, 0)
      const blob = await new Promise<Blob | null>((resolveBlob) => canvas.toBlob(resolveBlob, "image/jpeg", 0.9))
      if (!blob) throw new Error("Impossible de préparer la photo.")
      if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.(60)
      setBox(null)
      holdRef.current = null
      await onCapture(new File([blob], `vinora-bouteille-${Date.now()}.jpg`, { type: "image/jpeg" }))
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
    setStatus("loading")
    void (async () => {
      try {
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
          await detectorModule.getBottleDetector()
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
        void detectorModule.detectBottles(video).then((boxes) => {
          if (disposed) return
          const found = boxes.find((candidate) => bottleInsideFrame(candidate, FRAME, video.videoWidth, video.videoHeight)) ?? null
          setBox(found)
          if (found && status !== "unavailable") {
            if (holdRef.current == null) holdRef.current = now
            else if (now - holdRef.current >= HOLD_MS) {
              holdRef.current = null
              void capture()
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
  }, [active, capture, status])

  if (!active) return null

  const message = status === "loading"
    ? "Chargement du détecteur de bouteilles…"
    : status === "detected"
      ? "Bouteille dans le cadre — stabilise la photo…"
      : status === "capturing"
        ? "Photo prise, analyse en cours…"
        : status === "unavailable"
          ? "Mode manuel : cadre la bouteille puis appuie sur le bouton."
          : "Place une bouteille dans le cadre : la photo se déclenche toute seule."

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
        <div
          className={`vinora-capture__frame${status === "detected" ? " vinora-capture__frame--detected" : ""}`}
          style={{
            left: `${FRAME.x * 100}%`,
            top: `${FRAME.y * 100}%`,
            width: `${FRAME.width * 100}%`,
            height: `${FRAME.height * 100}%`,
          }}
          aria-hidden="true"
        >
          <span className="vinora-capture__hint">Cadre bouteille</span>
        </div>
        {box && dimensions.width > 0 ? (
          <div
            className="vinora-capture__box"
            style={{
              left: `${(box.x / dimensions.width) * 100}%`,
              top: `${(box.y / dimensions.height) * 100}%`,
              width: `${(box.width / dimensions.width) * 100}%`,
              height: `${(box.height / dimensions.height) * 100}%`,
            }}
            aria-hidden="true"
          />
        ) : null}
      </div>
      <p className="aura-hint" role="status">{message}</p>
      {error ? <p className="aura-error-text" role="alert">{error}</p> : null}
      <Button block onClick={() => void capture()} disabled={status === "loading" || status === "capturing"}>
        Prendre la photo
      </Button>
    </Card>
  )
}
