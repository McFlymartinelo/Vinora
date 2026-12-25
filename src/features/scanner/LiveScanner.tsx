import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "../../aura/react"
import { playSound } from "../../shared/sounds"
import { readBarcodeFromCanvas } from "./barcode-reader"
import { bottleInsideFrame } from "./bottle-frame"
import { evaluateFileQuality } from "./image-quality"

const BARCODE_INTERVAL_MS = 260
const DETECT_INTERVAL_MS = 400
/** Une bouteille doit rester en place assez longtemps pour que le code-barres ait sa chance avant la photo. */
const HOLD_MS = 1600
/** Le même code n’est relu qu’après avoir quitté l’image. */
const SAME_CODE_MS = 2500
const FULL_FRAME = { x: 0, y: 0, width: 1, height: 1 }
/** En visant l’étiquette de près, la bouteille remplit presque toute la vue. */
const CLOSE_UP = { width: 0.9, height: 1 }
const ALLOWED_KEY = "vinora.camera.allowed"

type CameraState = "checking" | "ask" | "starting" | "live" | "blocked"
type ImageCaptureCtor = new (track: MediaStreamTrack) => { takePhoto(): Promise<Blob> }

async function takeBestPhoto(video: HTMLVideoElement, track: MediaStreamTrack | null): Promise<Blob | null> {
  const ctor = (globalThis as unknown as { ImageCapture?: ImageCaptureCtor }).ImageCapture
  if (track && typeof ctor === "function") {
    try {
      const blob = await new ctor(track).takePhoto()
      if (blob && blob.size > 0) return blob
    } catch {
      // Certains navigateurs exposent ImageCapture sans prendre en charge takePhoto.
    }
  }
  const canvas = document.createElement("canvas")
  canvas.width = video.videoWidth
  canvas.height = video.videoHeight
  canvas.getContext("2d")?.drawImage(video, 0, 0)
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92))
}

/** Copie la partie de la vidéo réellement visible à l’écran (`object-fit: cover`). */
function drawVisiblePart(video: HTMLVideoElement, canvas: HTMLCanvasElement): boolean {
  const { videoWidth, videoHeight, clientWidth, clientHeight } = video
  if (!videoWidth || !clientWidth || !clientHeight) return false
  const scale = Math.max(clientWidth / videoWidth, clientHeight / videoHeight)
  const width = Math.min(videoWidth, clientWidth / scale)
  const height = Math.min(videoHeight, clientHeight / scale)
  canvas.width = Math.round(width)
  canvas.height = Math.round(height)
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) return false
  context.drawImage(video, (videoWidth - width) / 2, (videoHeight - height) / 2, width, height, 0, 0, canvas.width, canvas.height)
  return true
}

function wasAllowed() {
  try { return window.localStorage.getItem(ALLOWED_KEY) === "1" } catch { return false }
}

function rememberAllowed(allowed: boolean) {
  try {
    if (allowed) window.localStorage.setItem(ALLOWED_KEY, "1")
    else window.localStorage.removeItem(ALLOWED_KEY)
  } catch { /* stockage indisponible */ }
}

/**
 * Caméra unique du scanner : elle lit les codes-barres en continu et prend la
 * photo de l’étiquette quand une bouteille reste stable. L’obturateur manuel
 * reste toujours disponible.
 */
export function LiveScanner({ active, frozen, mode, busyMessage, successMessage, onBarcode, onPhoto }: {
  /** Faux : la caméra est libérée (formulaire ouvert, écran quitté). */
  active: boolean
  /** Image figée, sans lecture, pendant qu’un résultat est affiché. */
  frozen: boolean
  /** Changer de mode autorise à relire le code déjà devant la caméra. */
  mode: string
  busyMessage?: string | null
  successMessage?: string | null
  onBarcode: (code: string) => void
  onPhoto: (file: File) => Promise<void> | void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const lastCodeRef = useRef({ code: "", seenAt: 0 })
  const holdRef = useRef<number | null>(null)
  const armedRef = useRef(true)
  const capturingRef = useRef(false)
  const suppressUntilRef = useRef(0)
  const callbacksRef = useRef({ onBarcode, onPhoto })
  callbacksRef.current = { onBarcode, onPhoto }
  const [camera, setCamera] = useState<CameraState>("checking")
  const [accepted, setAccepted] = useState(false)
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden")
  const [holding, setHolding] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [torch, setTorch] = useState<{ supported: boolean; on: boolean }>({ supported: false, on: false })

  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState !== "hidden")
    document.addEventListener("visibilitychange", onChange)
    return () => document.removeEventListener("visibilitychange", onChange)
  }, [])

  // La caméra s’ouvre seule, sauf si l’autorisation n’a encore jamais été donnée.
  useEffect(() => {
    let disposed = false
    void (async () => {
      let state: string | null = null
      try {
        state = (await navigator.permissions.query({ name: "camera" as PermissionName })).state
      } catch { /* navigateur sans cette information */ }
      if (disposed) return
      if (state === "granted" || (state !== "denied" && wasAllowed())) setAccepted(true)
      else setCamera(state === "denied" ? "blocked" : "ask")
    })()
    return () => { disposed = true }
  }, [])

  const running = accepted && active && visible
  useEffect(() => {
    if (!running) return
    let disposed = false
    let stream: MediaStream | null = null
    setCamera("starting")
    setNotice(null)
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        })
        const video = videoRef.current
        if (disposed || !video) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        streamRef.current = stream
        video.srcObject = stream
        await video.play()
        if (disposed) return
        rememberAllowed(true)
        lastCodeRef.current.seenAt = performance.now()
        const capabilities = stream.getVideoTracks()[0]?.getCapabilities?.() as { torch?: boolean } | undefined
        setTorch({ supported: Boolean(capabilities?.torch), on: false })
        setCamera("live")
      } catch (caught) {
        if (disposed) return
        if (caught instanceof DOMException && caught.name === "NotAllowedError") rememberAllowed(false)
        setAccepted(false)
        setCamera("blocked")
      }
    })()
    return () => {
      disposed = true
      stream?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
      if (videoRef.current) videoRef.current.srcObject = null
      setTorch({ supported: false, on: false })
      setHolding(false)
    }
  }, [running])

  const reading = camera === "live" && running && !frozen

  useEffect(() => { lastCodeRef.current = { code: "", seenAt: 0 } }, [mode])

  useEffect(() => {
    const video = videoRef.current
    if (camera !== "live" || !video) return
    if (frozen) video.pause()
    else {
      lastCodeRef.current.seenAt = performance.now()
      void video.play().catch(() => {})
    }
  }, [camera, frozen])

  useEffect(() => {
    if (!reading) return
    let disposed = false
    let timer = 0
    const canvas = document.createElement("canvas")
    const tick = async () => {
      const video = videoRef.current
      if (video && !capturingRef.current && drawVisiblePart(video, canvas)) {
        const code = await readBarcodeFromCanvas(canvas)
        if (disposed) return
        if (code && !capturingRef.current) {
          const now = performance.now()
          const last = lastCodeRef.current
          const repeated = last.code === code && now - last.seenAt < SAME_CODE_MS
          lastCodeRef.current = { code, seenAt: now }
          holdRef.current = null
          if (!repeated) {
            navigator.vibrate?.(40)
            playSound("scan")
            callbacksRef.current.onBarcode(code)
          }
        }
      }
      timer = window.setTimeout(() => void tick(), BARCODE_INTERVAL_MS)
    }
    void tick()
    return () => { disposed = true; window.clearTimeout(timer) }
  }, [reading])

  const capture = useCallback(async (auto: boolean) => {
    const video = videoRef.current
    if (capturingRef.current || !video?.videoWidth) return
    capturingRef.current = true
    setCapturing(true)
    setNotice(null)
    try {
      const blob = await takeBestPhoto(video, streamRef.current?.getVideoTracks()[0] ?? null)
      if (!blob) throw new Error("La photo n’a pas pu être prise.")
      const quality = await evaluateFileQuality(blob)
      const problem = quality && !quality.acceptable
        ? quality.errors.join(" ") || "Photo trop floue ou trop sombre : réessayez."
        : auto && quality?.warnings.length ? quality.warnings.join(" ") : null
      if (problem) {
        setNotice(problem)
        suppressUntilRef.current = performance.now() + 3000
        return
      }
      navigator.vibrate?.(60)
      playSound("scan")
      armedRef.current = false
      const type = blob.type || "image/jpeg"
      await callbacksRef.current.onPhoto(new File([blob], `vinora-etiquette-${Date.now()}.${type.includes("png") ? "png" : "jpg"}`, { type }))
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : "La photo n’a pas pu être prise.")
    } finally {
      holdRef.current = null
      capturingRef.current = false
      setCapturing(false)
    }
  }, [])

  // Détection de bouteille : un confort. Sans elle, l’obturateur manuel suffit.
  useEffect(() => {
    if (!reading) return
    let disposed = false
    let timer = 0
    void import("./bottle-detector").then(async (detector) => {
      await detector.getBottleDetector().warmup()
      // Le modèle écrase l’image en carré : sur toute la largeur filmée, une
      // bouteille devient méconnaissable. On n’analyse que ce qui est visible.
      const canvas = document.createElement("canvas")
      const tick = async () => {
        const video = videoRef.current
        if (disposed) return
        if (video && !capturingRef.current && drawVisiblePart(video, canvas)) {
          const boxes = await detector.detectBottles(canvas)
          if (disposed) return
          const now = performance.now()
          const found = boxes.some((box) => bottleInsideFrame(box, FULL_FRAME, canvas.width, canvas.height, CLOSE_UP))
          if (!found) armedRef.current = true
          const codeInView = now - lastCodeRef.current.seenAt < SAME_CODE_MS
          if (found && armedRef.current && !codeInView && now >= suppressUntilRef.current) {
            holdRef.current ??= now
            setHolding(true)
            if (now - holdRef.current >= HOLD_MS) void capture(true)
          } else {
            holdRef.current = null
            setHolding(false)
          }
        }
        timer = window.setTimeout(() => void tick().catch(() => {}), DETECT_INTERVAL_MS)
      }
      await tick()
    }).catch(() => { /* détection indisponible : obturateur manuel */ })
    return () => { disposed = true; window.clearTimeout(timer); holdRef.current = null }
  }, [reading, capture])

  function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track) return
    const on = !torch.on
    void track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] })
      .then(() => setTorch({ supported: true, on }))
      .catch(() => setNotice("La lampe n’est pas disponible sur cette caméra."))
  }

  const message = successMessage ?? busyMessage
    ?? (capturing ? "Lecture de la photo…"
      : notice ?? (camera !== "live" ? "Ouverture de la caméra…"
        : holding ? "Ne bougez plus…" : "Visez l’étiquette ou le code-barres"))
  const prompt = camera === "ask" || camera === "blocked"

  return (
    <div className="vinora-live" data-tour="scanner-stage" data-state={successMessage ? "success" : holding || capturing ? "holding" : undefined}>
      <video ref={videoRef} className="vinora-live__video" playsInline muted aria-label="Vue de la caméra" />
      {prompt ? (
        <div className="vinora-live__prompt">
          <p className="aura-h3">{camera === "ask" ? "Scannez avec la caméra" : "La caméra n’est pas accessible"}</p>
          <p>{camera === "ask"
            ? "Elle lira l’étiquette ou le code-barres. Ensuite, elle s’ouvrira toute seule ici."
            : "Vérifiez l’autorisation dans les réglages du navigateur, ou ajoutez le vin à la main."}</p>
          <Button onClick={() => { setCamera("starting"); setAccepted(true) }}>{camera === "ask" ? "Autoriser la caméra" : "Réessayer"}</Button>
        </div>
      ) : (
        <>
          <div className="vinora-live__frame" aria-hidden="true"><i /><i /><i /><i /></div>
          <div className="vinora-live__bottom">
            <p className="vinora-live__message" role="status">{message}</p>
            {camera === "live" && !frozen && !busyMessage ? (
              <button type="button" className="vinora-live__shutter" disabled={capturing} onClick={() => void capture(false)}>Lire l’étiquette</button>
            ) : null}
          </div>
        </>
      )}
      {torch.supported && !prompt ? (
        <button type="button" className="vinora-live__torch" aria-pressed={torch.on} aria-label={torch.on ? "Éteindre la lampe" : "Allumer la lampe"} onClick={toggleTorch}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M13 2 5 14h6l-1 8 8-12h-6z" /></svg>
        </button>
      ) : null}
    </div>
  )
}
