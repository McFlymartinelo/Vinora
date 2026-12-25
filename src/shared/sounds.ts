/** Origine et licence de chaque son : voir « Sons » dans DESIGN.md. */
const SOURCES = {
  /** Une bouteille est ouverte. */
  cork: "/sounds/cork.mp3",
  /** Une bouteille entre en cave. */
  shelf: "/sounds/shelf.mp3",
  /** Le scanner a lu un code ou pris l'étiquette. */
  scan: "/sounds/scan.mp3",
  /** Un badge apparaît. */
  toast: "/sounds/toast.mp3",
  /** Un badge de collection remplit l'écran. */
  pour: "/sounds/pour.mp3",
} as const

export type SoundName = keyof typeof SOURCES

const STORAGE_KEY = "vinora.sounds"
/** Passé ce délai, le son ne correspond plus à ce qui est à l'écran. */
const LATE_MS = 600

let context: AudioContext | null = null
const buffers = new Map<SoundName, Promise<AudioBuffer>>()

/** Réglage propre à l'appareil ; activé par défaut. */
export function soundsEnabled(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "off"
  } catch {
    return true
  }
}

export function setSoundsEnabled(enabled: boolean) {
  try { window.localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off") } catch { /* stockage indisponible */ }
  if (enabled) unlock()
}

/**
 * Prépare l'audio au premier geste : les navigateurs refusent tout son avant.
 * L'écoute reste en place car iOS peut suspendre l'audio en arrière-plan.
 */
export function installSounds() {
  window.addEventListener("click", unlock, true)
  window.addEventListener("keydown", unlock, true)
}

function unlock() {
  if (!soundsEnabled() || typeof AudioContext === "undefined") return
  try {
    if (!context) {
      // Safari : respecte le mode silencieux et ne coupe pas la musique en cours.
      const { audioSession } = navigator as Navigator & { audioSession?: { type: string } }
      if (audioSession) audioSession.type = "ambient"
      context = new AudioContext()
    }
    if (context.state !== "running") void context.resume().catch(() => {})
    for (const name of Object.keys(SOURCES) as SoundName[]) void load(context, name).catch(() => {})
  } catch { /* audio indisponible */ }
}

function load(audio: AudioContext, name: SoundName): Promise<AudioBuffer> {
  let buffer = buffers.get(name)
  if (!buffer) {
    buffer = fetch(SOURCES[name]).then(async (response) => {
      if (!response.ok) throw new Error(`Son indisponible : ${name}`)
      return audio.decodeAudioData(await response.arrayBuffer())
    })
    buffers.set(name, buffer)
    // Un échec (hors ligne, par exemple) sera retenté au prochain geste.
    buffer.catch(() => buffers.delete(name))
  }
  return buffer
}

/**
 * Joue un son si c'est possible, et renvoie de quoi l'arrêter en fondu.
 * Un son est un bonus : il n'échoue jamais.
 */
export function playSound(name: SoundName): () => void {
  const audio = context
  if (!audio || !soundsEnabled()) return () => {}
  const askedAt = performance.now()
  const volume = audio.createGain()
  let stopped = false

  void (async () => {
    try {
      const buffer = await load(audio, name)
      if (audio.state !== "running") await audio.resume()
      if (stopped || document.hidden || performance.now() - askedAt > LATE_MS) return
      const source = audio.createBufferSource()
      source.buffer = buffer
      source.connect(volume).connect(audio.destination)
      source.start()
    } catch { /* son indisponible */ }
  })()

  return () => {
    stopped = true
    volume.gain.setTargetAtTime(0, audio.currentTime, 0.04)
  }
}
