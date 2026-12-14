import { useCallback, useEffect, useId, useRef, useState } from "react"
import { Badge, Button, Card, EmptyState, Input, ListRow, Skeleton } from "../../aura/react"
import { BottleFormSheet, type BottleDraft } from "../bottles/BottleFormSheet"
import { readWineLabel } from "./read-label"
import "./scanner-wine.css"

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

interface WineCandidate {
  id: number
  displayName: string
  color: string | null
  producerName: string | null
  residualSugar: string | null
}

interface WineDetails {
  wineId: number
  displayName: string
  color: string | null
  producer: string | null
  region: string | null
  country: string | null
  grapes: string[]
  drinkingWindow: { fromYear: number; toYear: number } | null
  generationPending: boolean
}

const COLOR_LABELS: Record<string, string> = {
  red: "Rouge",
  white: "Blanc",
  rose: "Rosé",
  orange: "Orange",
  other: "Autre",
}

const BOTTLE_COLORS = ["red", "white", "rose", "orange", "other"] as const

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

  const [wineQuery, setWineQuery] = useState("")
  const [wineVintage, setWineVintage] = useState("")
  const [candidates, setCandidates] = useState<WineCandidate[]>([])
  const [wineError, setWineError] = useState<string | null>(null)
  const [searchingWine, setSearchingWine] = useState(false)
  const [loadingWineId, setLoadingWineId] = useState<number | null>(null)
  const [ocrHint, setOcrHint] = useState<string | null>(null)
  const [ocrText, setOcrText] = useState<string | null>(null)
  const [readingLabel, setReadingLabel] = useState(false)
  const labelInputRef = useRef<HTMLInputElement>(null)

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

  // Après une lecture d'étiquette, plusieurs requêtes (appellation, producteur,
  // mots-clés) sont essayées et leurs résultats fusionnés.
  const searchQueries = useCallback(async (queries: string[]) => {
    const clean = queries.map((query) => query.trim()).filter((query) => query.length >= 3).slice(0, 4)
    if (clean.length === 0) return
    setCandidates([])
    setWineError(null)
    setSearchingWine(true)
    const collected: WineCandidate[] = []
    let firstMatch = clean[0] ?? ""
    let lastError: string | null = null
    for (const query of clean) {
      try {
        const response = await fetch("/api/catalog/wine-search", {
          method: "POST",
          credentials: "same-origin",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ query }),
        })
        const payload = await response.json().catch(() => ({}))
        if (!response.ok) {
          lastError = typeof payload.error === "string" ? payload.error : "La recherche de vins a échoué."
          continue
        }
        const found = Array.isArray(payload.candidates) ? payload.candidates as WineCandidate[] : []
        if (found.length > 0) {
          if (collected.length === 0) firstMatch = query
          collected.push(...found)
        }
      } catch (caught) {
        lastError = messageFrom(caught, "La recherche de vins a échoué.")
      }
    }
    const unique = [...new Map(collected.map((candidate) => [candidate.id, candidate])).values()].slice(0, 12)
    setWineQuery(firstMatch)
    setCandidates(unique)
    if (unique.length === 0 && lastError) setWineError(lastError)
    setSearchingWine(false)
  }, [])

  const chooseWine = useCallback(async (candidate: WineCandidate) => {
    setLoadingWineId(candidate.id)
    setWineError(null)
    const parsedVintage = Number(wineVintage.trim())
    const vintageYear = Number.isInteger(parsedVintage) && parsedVintage >= 1800 && parsedVintage <= 2200 ? parsedVintage : null
    try {
      const response = await fetch("/api/catalog/wine-details", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ wineId: candidate.id, vintageYear }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "La fiche du vin n’a pas pu être chargée.")
      const details = payload as WineDetails
      const color = BOTTLE_COLORS.find((value) => value === details.color)
      setDraft({
        name: details.displayName || candidate.displayName,
        producer: details.producer ?? candidate.producerName,
        region: details.region,
        country: details.country,
        color,
        vintageYear: vintageYear ?? undefined,
        grapes: details.grapes,
        drinkFromYear: details.drinkingWindow?.fromYear,
        drinkToYear: details.drinkingWindow?.toYear,
        barcodeEan: ean || null,
      })
      setFormOpen(true)
      if (details.generationPending) {
        setOcrHint("La fenêtre de garde est en cours de génération chez le fournisseur. Réessaie dans environ 30 secondes pour la préremplir.")
      }
    } catch (caught) {
      setWineError(caught instanceof Error ? caught.message : "La fiche du vin n’a pas pu être chargée.")
    } finally {
      setLoadingWineId(null)
    }
  }, [ean, wineVintage])

  const handleLabel = useCallback(async (file: File) => {
    setReadingLabel(true)
    setOcrText(null)
    setOcrHint("Lecture de l’étiquette…")
    try {
      const reading = await readWineLabel(file, setOcrHint)
      if (reading.name) setWineQuery(reading.name)
      if (reading.vintageYear != null) setWineVintage(String(reading.vintageYear))
      setOcrText(reading.text)
      const queries = reading.suggestions.length ? reading.suggestions : reading.name ? [reading.name] : []
      setOcrHint(queries.length
        ? `Recherche automatique : ${queries[0]}…`
        : "Aucun nom lisible. Saisis le nom du vin manuellement.")
      if (queries.length) void searchQueries(queries)
    } catch (caught) {
      setOcrHint(messageFrom(caught, "Lecture de l’étiquette impossible."))
    } finally {
      setReadingLabel(false)
    }
  }, [searchQueries])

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
    setDraft({ name: wineQuery.trim() || undefined, barcodeEan: ean || null })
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
        <p className="aura-muted">Scanne l’EAN ou photographie l’étiquette. Les informations proposées restent modifiables.</p>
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
          <p className="aura-hint">Source : Open Food Facts (catalogue alimentaire). Le code-barres peut correspondre à un autre produit : vérifie le nom avant d’ajouter.</p>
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

      <form
        className="vinora-wine-search"
        onSubmit={(event) => { event.preventDefault(); void searchQueries([wineQuery]) }}
      >
        <Card variant="soft">
          <div className="aura-stack">
            <h2 className="aura-h3">Rechercher par nom du vin</h2>
            <p className="aura-muted vinora-wine-search__intro">
              La lecture d’étiquette et le catalogue de vins peuvent proposer un nom et les années de garde. Vérifie toujours avant d’ajouter.
            </p>
            <div className="vinora-wine-search__row">
              <Input
                id="wine-name-input"
                label="Nom du vin"
                value={wineQuery}
                onChange={(event) => setWineQuery(event.target.value)}
                placeholder="Ex. Château Margaux, Sancerre…"
                maxLength={255}
              />
              <Input
                className="vinora-wine-search__vintage"
                label="Millésime"
                type="number"
                min={1800}
                max={2200}
                value={wineVintage}
                onChange={(event) => setWineVintage(event.target.value)}
                placeholder="2020"
              />
            </div>
            <div className="vinora-wine-search__actions">
              <Button type="submit" variant="outline" loading={searchingWine} disabled={wineQuery.trim().length < 3}>Rechercher le vin</Button>
              <Button type="button" variant="ghost" loading={readingLabel} onClick={() => labelInputRef.current?.click()}>Lire l’étiquette</Button>
              <input
                ref={labelInputRef}
                className="aura-sr-only"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ""
                  if (file) void handleLabel(file)
                }}
              />
            </div>
            {ocrHint ? (
              <div className="vinora-wine-search__actions">
                <p className="aura-hint vinora-wine-search__ocr" role="status">{ocrHint}</p>
                <Button type="button" size="sm" variant="ghost" onClick={() => document.getElementById("wine-name-input")?.focus()}>Saisir le nom</Button>
              </div>
            ) : null}
            {ocrText ? <p className="aura-muted vinora-wine-search__ocr">Texte reconnu : {ocrText}</p> : null}
          </div>
        </Card>

        {wineError ? (
          <EmptyState
            title="Catalogue de vins indisponible"
            description={`${wineError} Tu peux toujours saisir la fiche manuellement.`}
            action={<Button variant="outline" onClick={openManualForm}>Saisie manuelle</Button>}
          />
        ) : null}

        {candidates.length > 0 ? (
          <Card variant="flat" className="vinora-wine-search">
            <div className="aura-stack">
              <div className="vinora-scanner__result-heading">
                <h2 className="aura-h3">Vins trouvés</h2>
                <Badge tone="neutral">À vérifier</Badge>
              </div>
              <div className="vinora-wine-search__candidates">
                {candidates.map((candidate) => (
                  <ListRow
                    key={candidate.id}
                    className="vinora-wine-search__candidate"
                    title={candidate.displayName}
                    subtitle={[candidate.producerName, candidate.color ? COLOR_LABELS[candidate.color] : null].filter(Boolean).join(" · ")}
                    meta={loadingWineId === candidate.id ? "Chargement…" : undefined}
                    onClick={() => void chooseWine(candidate)}
                  />
                ))}
              </div>
              <p className="aura-hint">Source : grapeminds (catalogue de vins). Les années de garde proposées restent corrigeables dans le formulaire.</p>
            </div>
          </Card>
        ) : null}

        {!searchingWine && candidates.length === 0 && wineQuery.trim().length >= 3 && !wineError ? (
          <div className="vinora-wine-search__actions">
            <p className="aura-hint">Aucun vin trouvé pour ce nom. Vérifie l’orthographe ou saisis la fiche manuellement.</p>
            <Button type="button" size="sm" variant="ghost" onClick={openManualForm}>Saisie manuelle</Button>
          </div>
        ) : null}
      </form>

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

function messageFrom(caught: unknown, fallback: string): string {
  if (caught instanceof Error && caught.message) return caught.message.slice(0, 300)
  if (typeof caught === "string" && caught.trim()) return caught.slice(0, 300)
  if (caught && typeof caught === "object" && "message" in caught) {
    const message = (caught as { message?: unknown }).message
    if (typeof message === "string" && message.trim()) return message.slice(0, 300)
  }
  return fallback
}

function ScannerGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" />
      <path d="M7 12h10M9 10v4m3-4v4m3-4v4" />
    </svg>
  )
}
