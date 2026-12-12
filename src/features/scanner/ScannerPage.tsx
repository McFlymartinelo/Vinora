import { useCallback, useEffect, useId, useRef, useState } from "react"
import { Badge, Button, Card, EmptyState, ListRow, Skeleton } from "../../aura/react"
import { BottleFormSheet, type BottleDraft } from "../bottles/BottleFormSheet"

interface LookupResult {
  found: boolean
  ean: string
  suggestions: {
    name: string | null
    producer: string | null
    originHint: string | null
    packagingHint: string | null
  } | null
  source: "Open Food Facts"
}

export function ScannerPage({ onCreated }: { onCreated: (id: number) => void }) {
  const hostId = `vinora-reader-${useId().replace(/:/g, "")}`
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [ean, setEan] = useState("")
  const [lookup, setLookup] = useState<LookupResult | null>(null)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [lookingUp, setLookingUp] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [draft, setDraft] = useState<BottleDraft | undefined>()
  const [locations, setLocations] = useState<Array<{ id: number; name: string; parentId: number | null }>>([])
  const handledScan = useRef(false)

  const searchEan = useCallback(async (value: string) => {
    setEan(value)
    setLookup(null)
    setLookupError(null)
    setLookingUp(true)
    try {
      const response = await fetch("/api/catalog/barcode-lookup", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ ean: value }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "La recherche du code-barres a échoué.")
      setLookup(payload as LookupResult)
    } catch (caught) {
      setLookupError(caught instanceof Error ? caught.message : "La recherche du code-barres a échoué.")
    } finally {
      setLookingUp(false)
    }
  }, [])

  useEffect(() => {
    if (!cameraActive) return
    let disposed = false
    let scanner: import("html5-qrcode").Html5Qrcode | null = null

    void import("html5-qrcode").then(async ({ Html5Qrcode, Html5QrcodeSupportedFormats }) => {
      scanner = new Html5Qrcode(hostId, {
        verbose: false,
        formatsToSupport: [
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.ITF,
        ],
        useBarCodeDetectorIfSupported: true,
      })
      if (disposed) {
        scanner.clear()
        return
      }
      try {
        await scanner.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 260, height: 130 }, aspectRatio: 1.777 },
          (decoded) => {
            if (handledScan.current) return
            handledScan.current = true
            setCameraActive(false)
            void searchEan(decoded.trim())
          },
          () => {},
        )
        if (disposed && scanner.isScanning) await scanner.stop()
      } catch {
        if (!disposed) {
          setCameraActive(false)
          setCameraError("La caméra n’est pas accessible. Vérifie la permission ou saisis le code EAN manuellement.")
        }
        scanner.clear()
      }
    }).catch(() => {
      if (!disposed) {
        setCameraActive(false)
        setCameraError("Le lecteur de code-barres n’a pas pu démarrer. Tu peux saisir le code manuellement.")
      }
    })

    return () => {
      disposed = true
      if (scanner?.isScanning) {
        void scanner.stop().then(() => scanner?.clear()).catch(() => scanner?.clear())
      } else {
        scanner?.clear()
      }
    }
  }, [cameraActive, hostId, searchEan])

  useEffect(() => {
    const controller = new AbortController()
    void fetch("/api/locations", { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() as Promise<{ data: Array<{ id: number; name: string; parentId: number | null }> }> : null)
      .then((payload) => { if (!controller.signal.aborted && payload) setLocations(payload.data) })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  function startCamera() {
    handledScan.current = false
    setCameraError(null)
    setCameraActive(true)
  }

  function openManualForm() {
    setDraft({ barcodeEan: ean || null })
    setFormOpen(true)
  }

  function createFromSuggestion() {
    const suggestions = lookup?.suggestions
    setDraft({
      name: suggestions?.name ?? "",
      producer: suggestions?.producer ?? null,
      barcodeEan: ean,
    })
    setFormOpen(true)
  }

  return (
    <div className="aura-content vinora-scanner">
      <header className="vinora-scanner__heading">
        <p className="aura-eyebrow">AJOUTER À LA CAVE</p>
        <h1 className="aura-h1">Scanner un vin</h1>
        <p className="aura-muted">Scanne l’EAN pour chercher une fiche. Les informations proposées restent modifiables.</p>
      </header>

      <Card variant="soft" className="vinora-scanner__camera-card">
        {cameraActive ? (
          <>
            <div id={hostId} className="vinora-scanner__reader" aria-label="Vue de la caméra pour scanner un code-barres" />
            <Button variant="outline" block onClick={() => setCameraActive(false)}>Fermer la caméra</Button>
          </>
        ) : (
          <div className="vinora-scanner__camera-prompt">
            <span className="vinora-scanner__mark" aria-hidden="true"><ScannerGlyph /></span>
            <p className="aura-h3">Place le code-barres dans le cadre</p>
            <p className="aura-muted">La caméra ne s’ouvre qu’après ton accord.</p>
            <Button block onClick={startCamera}>Ouvrir la caméra</Button>
          </div>
        )}
        {cameraError ? <p className="aura-error-text" role="alert">{cameraError}</p> : null}
      </Card>

      <form className="vinora-scanner__manual" onSubmit={(event) => { event.preventDefault(); void searchEan(ean.trim()) }}>
        <label className="aura-label" htmlFor="manual-ean">Ou saisir le code EAN</label>
        <div className="vinora-scanner__manual-row">
          <input
            id="manual-ean"
            className="aura-input"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={14}
            value={ean}
            onChange={(event) => setEan(event.target.value.replace(/\D/g, "").slice(0, 14))}
            placeholder="8, 13 ou 14 chiffres"
          />
          <Button type="submit" variant="outline" loading={lookingUp} disabled={ean.length < 8}>Rechercher</Button>
        </div>
      </form>

      {lookingUp ? (
        <div className="aura-stack" aria-live="polite" aria-busy="true">
          <Skeleton height={92} />
          <span className="aura-sr-only">Recherche dans le catalogue</span>
        </div>
      ) : null}

      {lookupError ? (
        <EmptyState
          title="Recherche indisponible"
          description={`${lookupError} Tu peux toujours saisir la fiche manuellement.`}
          action={<Button variant="outline" onClick={openManualForm}>Saisie manuelle</Button>}
        />
      ) : null}

      {lookup?.found && lookup.suggestions ? (
        <Card variant="flat" className="vinora-scanner__result">
          <div className="vinora-scanner__result-heading">
            <h2 className="aura-h3">Suggestion du catalogue</h2>
            <Badge tone="neutral">À vérifier</Badge>
          </div>
          <div className="aura-stack">
            {lookup.suggestions.name ? <ListRow title="Nom proposé" subtitle={lookup.suggestions.name} /> : null}
            {lookup.suggestions.producer ? <ListRow title="Marque / producteur" subtitle={lookup.suggestions.producer} /> : null}
            {lookup.suggestions.originHint ? <ListRow title="Origine indiquée" subtitle={lookup.suggestions.originHint} /> : null}
            {lookup.suggestions.packagingHint ? <ListRow title="Contenance indiquée" subtitle={lookup.suggestions.packagingHint} /> : null}
          </div>
          <p className="aura-hint">La couleur, le millésime et l’appellation sont à confirmer manuellement.</p>
          <Button onClick={createFromSuggestion}>Corriger et continuer</Button>
        </Card>
      ) : null}

      {lookup && !lookup.found ? (
        <EmptyState
          title="EAN non trouvé"
          description="Aucune fiche correspondante. Tu peux saisir les informations du vin manuellement."
          action={<Button onClick={openManualForm}>Créer une référence</Button>}
        />
      ) : null}

      <BottleFormSheet
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onSaved={(id) => { setFormOpen(false); onCreated(id) }}
        locations={locations}
        draft={draft}
      />
    </div>
  )
}

function ScannerGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" />
      <path d="M7 12h10M9 10v4m3-4v4m3-4v4" />
    </svg>
  )
}
