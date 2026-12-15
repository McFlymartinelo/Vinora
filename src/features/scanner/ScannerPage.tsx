import { useCallback, useEffect, useId, useRef, useState } from "react"
import { useNotify } from "../../aura/notify/react"
import { Badge, Button, Card, EmptyState, Input, ListRow, Sheet, Skeleton, Switch, cn } from "../../aura/react"
import { BottleFormSheet, type BottleDraft } from "../bottles/BottleFormSheet"
import { PurchaseFormSheet } from "../purchases/PurchaseFormSheet"
import { prepareImage, readWineLabel } from "./read-label"
import { LabelCropSheet } from "./LabelCropSheet"
import { BottleCapture } from "./BottleCapture"
import {
  WineIdentifySheet,
  legacyColorForCatalog,
  legacyWineTypeForCatalog,
  type IdentifyResponse,
  type WineIdentificationDraft,
} from "./WineIdentifySheet"
import { createScan, isPlaceholder, mergeScan, type ShoppingScan } from "./shopping-model"
import { loadScans, persistScans } from "./shopping-store"
import { syncShoppingScans } from "./shopping-sync"
import { ShoppingSession } from "./ShoppingSession"
import {
  confirmVisualMatch,
  getVisualSearchStatus,
  searchWineByPhoto,
  type VisualCandidate,
  type VisualSearchStatus,
} from "./visual-search"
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
  const [scanningPhoto, setScanningPhoto] = useState(false)
  const [labelPhotoFile, setLabelPhotoFile] = useState<File | null>(null)
  const [formLabelFile, setFormLabelFile] = useState<File | null>(null)
  const [visualMatch, setVisualMatch] = useState<VisualCandidate | null>(null)
  const [visualStatus, setVisualStatus] = useState<VisualSearchStatus | null>(null)
  const [visualNote, setVisualNote] = useState<string | null>(null)
  const [purchaseMatch, setPurchaseMatch] = useState<VisualCandidate | null>(null)
  const [identifyOpen, setIdentifyOpen] = useState(false)
  const [identifyDraft, setIdentifyDraft] = useState<WineIdentificationDraft | null>(null)
  const [identifyingLabel, setIdentifyingLabel] = useState(false)
  const labelInputRef = useRef<HTMLInputElement>(null)
  const identifyInputRef = useRef<HTMLInputElement>(null)
  const barcodePhotoInputRef = useRef<HTMLInputElement>(null)
  const bottlePhotoInputRef = useRef<HTMLInputElement>(null)

  const [shoppingMode, setShoppingMode] = useState(false)
  const [cameraMode, setCameraMode] = useState<"ean" | "photo">("ean")
  const [shoppingScans, setShoppingScans] = useState<ShoppingScan[]>([])
  const [shoppingSyncing, setShoppingSyncing] = useState(false)
  const [shoppingNotice, setShoppingNotice] = useState<string | null>(null)
  const [readingBottlePhoto, setReadingBottlePhoto] = useState(false)
  const [nearMatch, setNearMatch] = useState<{ candidate: VisualCandidate; photo: File } | null>(null)
  const [editingScan, setEditingScan] = useState<ShoppingScan | null>(null)
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine)
  const scansRef = useRef<ShoppingScan[]>([])
  const cooldownRef = useRef<number | null>(null)
  const { notify } = useNotify()

  const updateScans = useCallback((update: (current: ShoppingScan[]) => ShoppingScan[]) => {
    const next = update(scansRef.current)
    scansRef.current = next
    setShoppingScans(next)
    void persistScans(next)
  }, [])

  const enqueueShoppingEan = useCallback(async (value: string) => {
    try {
      const response = await fetch(`/api/bottles/by-ean/${encodeURIComponent(value)}`, { credentials: "same-origin" })
      if (response.ok) {
        const payload = await response.json() as {
          found: boolean
          wine: { id: number; name: string; archived: boolean; quantityAvailable: number } | null
        }
        if (payload.found && payload.wine) {
          const wine = payload.wine
          const note = wine.archived
            ? `Déjà référencée dans ta cave (archivée) : ${wine.name}.`
            : `Déjà dans ta cave : ${wine.name}${wine.quantityAvailable > 0 ? ` · ${wine.quantityAvailable} en stock` : ""}.`
          updateScans((current) => mergeScan(current, {
            ...createScan({ ean: value }),
            name: wine.name,
            status: "existing",
            wineId: wine.id,
            note,
          }))
          return
        }
      }
    } catch {
      // Sans réseau, la vérification se fera à la synchronisation.
    }

    updateScans((current) => mergeScan(current, createScan({ ean: value })))
    try {
      const response = await fetch("/api/catalog/barcode-lookup", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ ean: value }),
      })
      if (!response.ok) return
      const payload = await response.json() as LookupResult
      const name = payload.suggestions?.name?.trim()
      if (!name) return
      updateScans((current) => current.map((scan) => scan.ean === value && isPlaceholder(scan.name)
        ? { ...scan, name: name.slice(0, 180), producer: payload.suggestions?.producer ?? scan.producer }
        : scan))
    } catch {
      // Hors-ligne ou catalogue indisponible : le nom reste corrigeable plus tard.
    }
  }, [updateScans])

  const handleBottlePhoto = useCallback(async (file: File, skipVisual = false) => {
    setReadingBottlePhoto(true)
    setShoppingNotice("Analyse de la photo de la bouteille…")
    const photo = await prepareImage(file)
    const base = createScan({ ean: null, photo })
    try {
      if (!skipVisual) {
        const visual = await searchWineByPhoto(file)
        const candidate = visual.matched ? visual.candidates[0] : undefined
        if (candidate) {
          updateScans((current) => mergeScan(current, {
            ...base,
            name: candidate.name,
            producer: candidate.producer,
            color: candidate.color,
            wineType: candidate.wineType,
            vintageYear: candidate.vintageYear,
            drinkFromYear: candidate.drinkFromYear,
            drinkToYear: candidate.drinkToYear,
            status: "existing",
            wineId: candidate.wineId,
            note: `Reconnue sur la photo : ${candidate.name} · déjà dans ta cave.`,
          }))
          void confirmVisualMatch(photo, candidate.wineId).catch(() => {})
          setShoppingNotice(`${candidate.name} reconnue dans ta cave.`)
          return
        }
        const near = visual.candidates.find((entry) => entry.score >= 0.72)
        if (near) {
          setNearMatch({ candidate: near, photo })
          setShoppingNotice(`Correspondance possible (${Math.round(near.score * 100)} %) : confirme d’un clic.`)
          return
        }
      }
      const reading = await readWineLabel(file, () => {})
      const name = reading.name?.trim()
      if (name && !isPlaceholder(name)) {
        const details = [
          reading.appellation ? `Appellation : ${reading.appellation}` : null,
          reading.region ? `Région : ${reading.region}` : null,
        ].filter(Boolean).join(" · ")
        updateScans((current) => mergeScan(current, {
          ...base,
          name: name.slice(0, 180),
          producer: reading.producer ?? null,
          vintageYear: reading.vintageYear ?? null,
          note: details || "Nom proposé par la lecture de l’étiquette : à vérifier.",
        }))
        setShoppingNotice(`Lecture de l’étiquette : ${name} ajoutée à la session.`)
      } else {
        updateScans((current) => mergeScan(current, {
          ...base,
          name: "Vin à identifier (photo)",
          note: "Photo non reconnue : corrige le nom avant d’enregistrer.",
        }))
        setShoppingNotice("Photo non reconnue : corrige le nom de cette bouteille avant d’enregistrer.")
      }
    } catch (caught) {
      updateScans((current) => mergeScan(current, {
        ...base,
        name: "Vin à identifier (photo)",
        note: "Analyse impossible : corrige le nom avant d’enregistrer.",
      }))
      setShoppingNotice(messageFrom(caught, "Analyse de la photo impossible."))
    } finally {
      setReadingBottlePhoto(false)
    }
  }, [updateScans])

  const syncNow = useCallback(async () => {
    setShoppingSyncing(true)
    try {
      const result = await syncShoppingScans()
      const scans = await loadScans().catch(() => scansRef.current)
      scansRef.current = scans
      setShoppingScans(scans)
      if (result.offline) {
        setShoppingNotice("Hors-ligne : les fiches restent en attente et partiront au retour du réseau.")
        return
      }
      const messages: string[] = []
      if (result.synced > 0) {
        messages.push(`${result.synced} référence${result.synced === 1 ? "" : "s"} enregistrée${result.synced === 1 ? "" : "s"} dans ta cave.`)
        notify({ message: messages[0]!, tone: "success" })
      }
      if (result.existing > 0) {
        messages.push(`${result.existing} bouteille${result.existing === 1 ? "" : "s"} déjà référencée${result.existing === 1 ? "" : "s"} dans ta cave.`)
      }
      if (result.failed > 0) {
        messages.push(`${result.failed} fiche${result.failed === 1 ? "" : "s"} à corriger avant nouvel essai.`)
      }
      setShoppingNotice(messages.length > 0 ? messages.join(" ") : "Rien à enregistrer pour l’instant.")
    } finally {
      setShoppingSyncing(false)
    }
  }, [notify])

  const searchEan = useCallback(async (value: string) => {
    setFormLabelFile(null)
    setVisualMatch(null)
    setVisualNote(null)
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
      if (!shoppingMode) {
        const result = payload as LookupResult
        setIdentifyDraft({
          barcode: value,
          winery: result.suggestions?.producer ?? "",
          name: result.suggestions?.name ?? "",
          appellation: "",
          region: result.suggestions?.originHint ?? "",
          country: "",
          color: "RED",
          vintage: parseOptionalVintage(wineVintage),
          alcoholByVolume: null,
        })
        setIdentifyOpen(true)
      }
    } catch (caught) {
      setLookupError(caught instanceof Error ? caught.message : "La recherche du code-barres a échoué.")
    } finally {
      setLookingUp(false)
    }
  }, [shoppingMode, wineVintage])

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

  const acceptBarcode = useCallback((raw: string) => {
    const normalized = normalizeGtin(raw)
    if (!normalized) return false
    handledScan.current = true
    if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.(40)
    if (shoppingMode) {
      // La caméra reste ouverte : on réarme après un court délai pour ne pas
      // recompter la même bouteille tant qu'elle est sous l'objectif.
      if (cooldownRef.current != null) window.clearTimeout(cooldownRef.current)
      cooldownRef.current = window.setTimeout(() => { handledScan.current = false }, 1500)
      setShoppingNotice(`Bouteille ${normalized} ajoutée à la session.`)
      void enqueueShoppingEan(normalized)
      return true
    }
    setCameraActive(false)
    setCameraError(null)
    setEan(normalized)
    void searchEan(normalized)
    return true
  }, [enqueueShoppingEan, searchEan, shoppingMode])

  const handleBarcodePhoto = useCallback(async (file: File) => {
    setCameraError(null)
    setScanningPhoto(true)
    const host = document.createElement("div")
    host.id = `vinora-barcode-photo-${Date.now()}`
    host.setAttribute("aria-hidden", "true")
    Object.assign(host.style, { position: "fixed", left: "-10000px", top: "0", width: "640px", height: "480px" })
    document.body.appendChild(host)
    let scanner: import("html5-qrcode").Html5Qrcode | null = null
    try {
      const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode")
      scanner = new Html5Qrcode(host.id, {
        verbose: false,
        formatsToSupport: [
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.UPC_E,
        ],
        useBarCodeDetectorIfSupported: true,
      })
      const decoded = await scanner.scanFile(file, false)
      if (!acceptBarcode(decoded)) throw new Error("Code-barres non reconnu.")
    } catch {
      setCameraError("Aucun code-barres EAN lisible sur cette photo. Rapproche-toi, évite les reflets ou saisis le code manuellement.")
    } finally {
      try { scanner?.clear() } catch { /* ignore */ }
      host.remove()
      setScanningPhoto(false)
    }
  }, [acceptBarcode])

  const runOcrFallback = useCallback(async (file: File) => {
    setFormLabelFile(file)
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

  const openIdentifyFromPhoto = useCallback(async (file: File) => {
    setCameraError(null)
    setIdentifyingLabel(true)
    setVisualMatch(null)
    setVisualNote(null)
    setOcrText(null)
    setCandidates([])
    setWineError(null)
    setOcrHint("Identification de l’étiquette…")
    try {
      const prepared = await prepareImage(file)
      const form = new FormData()
      form.set("photo", prepared)
      form.set("extractOnly", "true")
      const response = await fetch("/api/wines/identify", {
        method: "POST",
        credentials: "same-origin",
        body: form,
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof payload.error === "string" ? payload.error : "Identification de l’étiquette impossible.")
      }
      const result = payload as IdentifyResponse
      const identified = result.identified
      setFormLabelFile(file)
      setIdentifyDraft({
        barcode: ean || null,
        winery: identified.winery ?? "",
        name: identified.name ?? "",
        appellation: identified.appellation ?? "",
        region: identified.region ?? "",
        country: identified.country ?? "",
        color: identified.color ?? "RED",
        vintage: identified.vintage ?? null,
        alcoholByVolume: identified.alcoholByVolume ?? null,
      })
      setIdentifyOpen(true)
      setOcrHint(null)
    } catch (caught) {
      setOcrHint(messageFrom(caught, "Identification de l’étiquette impossible : lecture OCR de secours."))
      await runOcrFallback(file)
    } finally {
      setIdentifyingLabel(false)
    }
  }, [ean, runOcrFallback])

  const handleIdentifyEnriched = useCallback((result: IdentifyResponse, confirmed: WineIdentificationDraft) => {
    const catalog = result.catalog
    if (!catalog) return
    setFormLabelFile(null)
    setIdentifyOpen(false)
    setDraft({
      name: catalog.name,
      domaine: catalog.winery,
      producer: catalog.winery,
      appellation: catalog.appellation,
      region: catalog.region,
      country: catalog.country,
      color: legacyColorForCatalog(catalog.color, catalog.name, catalog.appellation),
      wineType: legacyWineTypeForCatalog(catalog),
      vintageYear: catalog.vintage ?? undefined,
      barcodeEan: confirmed.barcode ?? (ean || null),
      grapes: catalog.grapes,
      drinkFromYear: catalog.drinkFromYear,
      drinkToYear: catalog.drinkUntilYear,
      catalogId: catalog.id,
      peakStartYear: catalog.peakStartYear,
      peakEndYear: catalog.peakEndYear,
      servingTempC: catalog.servingTempC,
      decantingMinutes: catalog.decantingMinutes,
      foodPairings: catalog.foodPairings,
      sommelierNote: catalog.sommelierNote,
      alcoholByVolume: catalog.alcoholByVolume,
    })
    setFormOpen(true)
    if (result.fallback) {
      setOcrHint("Enrichissement IA indisponible : les années de garde ont été estimées par les règles métier. Tu peux les corriger.")
    } else if (result.cached) {
      setOcrHint("Fiche retrouvée dans le cache catalogue partagé, sans nouvel appel IA.")
    } else {
      setOcrHint(null)
    }
  }, [ean])

  const handleIdentifyManual = useCallback((confirmed: WineIdentificationDraft) => {
    setFormLabelFile(null)
    setIdentifyOpen(false)
    setDraft({
      name: confirmed.name,
      domaine: confirmed.winery || null,
      producer: confirmed.winery || null,
      appellation: confirmed.appellation || null,
      region: confirmed.region || null,
      country: confirmed.country || null,
      color: legacyColorForCatalog(
        (confirmed.color as "RED" | "WHITE" | "ROSE" | "SPARKLING" | "SWEET") ?? "RED",
        confirmed.name,
        confirmed.appellation,
      ),
      vintageYear: confirmed.vintage ?? undefined,
      barcodeEan: confirmed.barcode ?? (ean || null),
      alcoholByVolume: confirmed.alcoholByVolume,
    })
    setFormOpen(true)
  }, [ean])

  const handleLabel = useCallback(async (file: File) => {
    setFormLabelFile(file)
    setVisualMatch(null)
    setVisualNote(null)
    setOcrText(null)
    setCandidates([])
    setWineError(null)
    setReadingLabel(true)
    setOcrHint("Analyse de l’étiquette…")
    try {
      const visual = await searchWineByPhoto(file)
      void getVisualSearchStatus().then(setVisualStatus).catch(() => {})
      if (visual.matched && visual.candidates[0]) {
        setVisualMatch(visual.candidates[0])
        setOcrHint(null)
        setReadingLabel(false)
        return
      }
      const thresholdPct = Math.round(visual.threshold * 100)
      if (!visual.available) {
        setVisualNote("Recherche visuelle indisponible sur ce serveur → lecture OCR.")
      } else if (visual.candidates[0]) {
        setVisualNote(
          `Recherche visuelle : meilleur score ${Math.round(visual.candidates[0].score * 100)} %, sous le seuil de ${thresholdPct} % → lecture OCR.`,
        )
      } else {
        setVisualNote(`Recherche visuelle : aucune étiquette indexée ne correspond (seuil ${thresholdPct} %) → lecture OCR.`)
      }
    } catch {
      // La recherche visuelle est un accélérateur : en cas d'échec ou
      // d'indisponibilité, on reprend le parcours OCR + catalogue existant.
      setVisualNote("Recherche visuelle indisponible → lecture OCR.")
      void getVisualSearchStatus().then(setVisualStatus).catch(() => {})
    }
    await runOcrFallback(file)
  }, [runOcrFallback])

  const acceptVisualMatch = useCallback((candidate: VisualCandidate, action: "open" | "purchase") => {
    if (formLabelFile) void confirmVisualMatch(formLabelFile, candidate.wineId).catch(() => {})
    if (action === "open") {
      onCreated(candidate.wineId)
    } else {
      setPurchaseMatch(candidate)
    }
  }, [formLabelFile, onCreated])

  const rejectVisualMatch = useCallback(() => {
    const file = formLabelFile
    setVisualMatch(null)
    setVisualNote("Correspondance refusée → lecture OCR.")
    if (file) void runOcrFallback(file)
  }, [formLabelFile, runOcrFallback])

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
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.UPC_E,
        ],
        useBarCodeDetectorIfSupported: true,
      })
      if (disposed) {
        scanner.clear()
        return
      }
      try {
        await scanner.start(
          { facingMode: { ideal: "environment" } },
          {
            fps: 15,
            qrbox: (width, height) => ({
              width: Math.max(120, Math.min(420, Math.floor(width * 0.9))),
              height: Math.max(70, Math.min(220, Math.floor(height * 0.6))),
            }),
            aspectRatio: 1.777,
            disableFlip: true,
            videoConstraints: {
              facingMode: { ideal: "environment" },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
          },
          (decoded) => {
            if (handledScan.current) return
            acceptBarcode(decoded)
          },
          () => {},
        )
        if (disposed && scanner.isScanning) await scanner.stop()
      } catch {
        if (!disposed) {
          setCameraActive(false)
          setCameraError("La caméra n’est pas accessible. Vérifie la permission, essaie avec une photo du code-barres ou saisis l’EAN manuellement.")
        }
        try { scanner.clear() } catch { /* ignore */ }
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
        try { scanner?.clear() } catch { /* ignore */ }
      }
    }
  }, [acceptBarcode, cameraActive, hostId])

  useEffect(() => {
    let active = true
    void getVisualSearchStatus()
      .then((status) => { if (active) setVisualStatus(status) })
      .catch(() => { if (active) setVisualStatus(null) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void fetch("/api/locations", { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() as Promise<{ data: Array<{ id: number; name: string; parentId: number | null }> }> : null)
      .then((payload) => { if (!controller.signal.aborted && payload) setLocations(payload.data) })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  useEffect(() => {
    void loadScans().then((scans) => {
      scansRef.current = scans
      setShoppingScans(scans)
    }).catch(() => {})
  }, [])

  useEffect(() => {
    const handleOnline = () => setOnline(true)
    const handleOffline = () => setOnline(false)
    window.addEventListener("online", handleOnline)
    window.addEventListener("offline", handleOffline)
    return () => {
      window.removeEventListener("online", handleOnline)
      window.removeEventListener("offline", handleOffline)
    }
  }, [])

  useEffect(() => () => {
    if (cooldownRef.current != null) window.clearTimeout(cooldownRef.current)
  }, [])

  function toggleShoppingMode() {
    if (shoppingMode) {
      setCameraActive(false)
      setShoppingMode(false)
      setCameraMode("ean")
      setShoppingNotice(null)
      setEditingScan(null)
      return
    }
    setVisualMatch(null)
    setVisualNote(null)
    setPurchaseMatch(null)
    setFormOpen(false)
    setShoppingNotice(null)
    handledScan.current = false
    setCameraActive(false)
    setShoppingMode(true)
    setCameraMode("photo")
  }

  function saveEditedScan(scan: ShoppingScan) {
    updateScans((current) => current.map((item) => item.id === scan.id ? scan : item))
    setEditingScan(null)
  }

  function acceptNearMatch() {
    if (!nearMatch) return
    const { candidate, photo } = nearMatch
    updateScans((current) => mergeScan(current, {
      ...createScan({ ean: null, photo }),
      name: candidate.name,
      producer: candidate.producer,
      color: candidate.color,
      wineType: candidate.wineType,
      vintageYear: candidate.vintageYear,
      drinkFromYear: candidate.drinkFromYear,
      drinkToYear: candidate.drinkToYear,
      status: "existing",
      wineId: candidate.wineId,
      note: `Reconnue après validation (${Math.round(candidate.score * 100)} %).`,
    }))
    void confirmVisualMatch(photo, candidate.wineId).catch(() => {})
    setNearMatch(null)
    setShoppingNotice(`${candidate.name} ajoutée à la session.`)
  }

  function startCamera() {
    handledScan.current = false
    setCameraError(null)
    setCameraActive(true)
  }

  function openManualForm() {
    // On conserve formLabelFile : si l'utilisateur vient de photographier une
    // étiquette, la saisie manuelle doit quand même l'indexer.
    setVisualMatch(null)
    setDraft({ name: wineQuery.trim() || undefined, barcodeEan: ean || null })
    setFormOpen(true)
  }

  function createFromSuggestion() {
    setFormLabelFile(null)
    setVisualMatch(null)
    const suggestions = lookup?.suggestions
    setDraft({
      name: suggestions?.name ?? "",
      producer: suggestions?.producer ?? null,
      barcodeEan: ean,
    })
    setFormOpen(true)
  }

  const handlePhotoCapture = useCallback(async (file: File) => {
    if (shoppingMode) await handleBottlePhoto(file)
    else await handleLabel(file)
  }, [handleBottlePhoto, handleLabel, shoppingMode])

  const cameraPanel = cameraMode === "photo" ? (
    <BottleCapture active onCapture={handlePhotoCapture} />
  ) : (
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
          <p className="aura-muted">Tiens le téléphone à 15–20 cm, bien parallèle à l’étiquette. La caméra ne s’ouvre qu’après ton accord.</p>
          <Button block onClick={startCamera}>Ouvrir la caméra</Button>
          <Button block variant="outline" loading={scanningPhoto} onClick={() => barcodePhotoInputRef.current?.click()}>
            Lire une photo de code-barres
          </Button>
          {shoppingMode ? (
            <Button block variant="outline" loading={readingBottlePhoto} onClick={() => bottlePhotoInputRef.current?.click()}>
              Photographier la bouteille entière
            </Button>
          ) : null}
          <input
            ref={barcodePhotoInputRef}
            className="aura-sr-only"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ""
              if (file) void handleBarcodePhoto(file)
            }}
          />
          <input
            ref={bottlePhotoInputRef}
            className="aura-sr-only"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ""
              if (file) void handleBottlePhoto(file)
            }}
          />
        </div>
      )}
      {cameraError ? <p className="aura-error-text" role="alert">{cameraError}</p> : null}
    </Card>
  )

  return (
    <div className="aura-content vinora-scanner">
      <header className="vinora-scanner__heading">
        <p className="aura-eyebrow">AJOUTER À LA CAVE</p>
        <h1 className="aura-h1">Scanner un vin</h1>
        <p className="aura-muted">Scanne l’EAN ou photographie l’étiquette. Les informations proposées restent modifiables.</p>
        <Card variant="soft" className="vinora-scanner__modes">
          <div className="vinora-scanner__modes-head">
            <p className="aura-label">Mode de scan</p>
            <p className="aura-muted">Une bouteille à la fois, ou une session courses.</p>
          </div>
          <div className="vinora-scanner__mode-cards" role="group" aria-label="Mode de capture">
            <button
              type="button"
              aria-pressed={cameraMode === "ean"}
              className={cn("vinora-scanner__mode-choice", cameraMode === "ean" && "is-active")}
              onClick={() => setCameraMode("ean")}
            >
              <span className="vinora-scanner__mode-icon"><BarcodeGlyph /></span>
              <span className="vinora-scanner__mode-name">Code-barres EAN</span>
              <span className="vinora-scanner__mode-hint">Lecture rapide</span>
            </button>
            <button
              type="button"
              aria-pressed={cameraMode === "photo"}
              className={cn("vinora-scanner__mode-choice", cameraMode === "photo" && "is-active")}
              onClick={() => setCameraMode("photo")}
            >
              <span className="vinora-scanner__mode-icon"><BottleGlyph /></span>
              <span className="vinora-scanner__mode-name">Photo bouteille</span>
              <span className="vinora-scanner__mode-hint">Étiquette ou reconnaissance</span>
            </button>
          </div>
          <div className="vinora-scanner__courses">
            <div className="vinora-scanner__courses-copy">
              <span className="vinora-scanner__mode-icon"><BasketGlyph /></span>
              <div>
                <p className="vinora-scanner__mode-name">Mode courses</p>
                <p className="aura-muted">Enchaîne les bouteilles et enregistre à la fin.</p>
              </div>
            </div>
            <Switch
              checked={shoppingMode}
              label="Mode courses"
              onChange={(checked) => { if (checked !== shoppingMode) toggleShoppingMode() }}
            />
          </div>
        </Card>
        {!shoppingMode ? (
          <div className="vinora-scanner__identify-cta">
            <Button block loading={identifyingLabel} onClick={() => identifyInputRef.current?.click()}>
              Scanner l’étiquette
            </Button>
            <input
              ref={identifyInputRef}
              className="aura-sr-only"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ""
                if (file) void openIdentifyFromPhoto(file)
              }}
            />
            <p className="aura-hint">Photo de l’étiquette : extraction Vision, vérification du millésime, puis enrichissement IA.</p>
          </div>
        ) : null}
      </header>

      {shoppingMode ? (
        <ShoppingSession
          camera={cameraPanel}
          scans={shoppingScans}
          online={online}
          syncing={shoppingSyncing}
          notice={shoppingNotice}
          editing={editingScan}
          onEdit={setEditingScan}
          onCancelEdit={() => setEditingScan(null)}
          onSaveEdit={saveEditedScan}
          onRemove={(id) => updateScans((current) => current.filter((scan) => scan.id !== id))}
          onSync={() => { void syncNow() }}
          onClearDone={() => updateScans((current) => current.filter((scan) => scan.status !== "done"))}
          onExit={toggleShoppingMode}
        />
      ) : (
        <>
          {visualStatus || visualNote ? (
            <p className="aura-hint vinora-visual-status" role="status">
              {visualNote ?? formatVisualStatus(visualStatus!)}
            </p>
          ) : null}

          {visualMatch ? (
            <Card variant="flat" className="vinora-visual-match">
              <div className="vinora-scanner__result-heading">
                <h2 className="aura-h3">Bouteille reconnue</h2>
                <Badge tone="success">{Math.round(visualMatch.score * 100)} % de similarité</Badge>
              </div>
              <div className="vinora-visual-match__body">
                {visualMatch.labelAssetId ? (
                  <img
                    className="vinora-visual-match__photo"
                    src={`/api/media/${visualMatch.labelAssetId}`}
                    alt={`Étiquette de ${visualMatch.name}`}
                    loading="lazy"
                  />
                ) : null}
                <div className="aura-stack">
                  <ListRow title="Vin" subtitle={visualMatch.name} />
                  {visualMatch.producer || visualMatch.domaine ? (
                    <ListRow title="Producteur" subtitle={visualMatch.producer ?? visualMatch.domaine ?? ""} />
                  ) : null}
                  {visualMatch.appellation || visualMatch.region ? (
                    <ListRow
                      title="Appellation"
                      subtitle={[visualMatch.appellation, visualMatch.region].filter(Boolean).join(" · ")}
                    />
                  ) : null}
                  <ListRow
                    title="Millésime et garde"
                    subtitle={[
                      visualMatch.vintageYear ? String(visualMatch.vintageYear) : "Sans millésime",
                      `${visualMatch.drinkFromYear}–${visualMatch.drinkToYear}`,
                    ].join(" · ")}
                  />
                  <ListRow
                    title="Stock"
                    subtitle={`${visualMatch.quantityAvailable} bouteille${visualMatch.quantityAvailable === 1 ? "" : "s"} en cave`}
                  />
                </div>
              </div>
              <p className="aura-hint">
                Reconnue parmi les étiquettes de ta cave, sans OCR ni catalogue externe. Vérifie avant d’ajouter du stock.
              </p>
              <div className="vinora-wine-search__actions">
                <Button onClick={() => acceptVisualMatch(visualMatch, "purchase")}>Ajouter un lot</Button>
                <Button variant="outline" onClick={() => acceptVisualMatch(visualMatch, "open")}>Ouvrir la fiche</Button>
                <Button variant="ghost" onClick={rejectVisualMatch} disabled={readingLabel}>Ce n’est pas ce vin</Button>
              </div>
            </Card>
          ) : null}

          {cameraPanel}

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
                  Pour la lecture d’étiquette, cadre l’étiquette seule, droite et sans reflets. Le catalogue de vins peut proposer un nom et les années de garde : vérifie toujours avant d’ajouter.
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
                      if (file) setLabelPhotoFile(file)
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
        </>
      )}

      <Sheet
        open={nearMatch != null}
        onClose={() => setNearMatch(null)}
        title="C'est cette bouteille ?"
        description="La photo ressemble à une bouteille déjà dans ta cave, mais le score est sous le seuil de reconnaissance automatique."
        className="vinora-form-sheet"
        footer={nearMatch ? (
          <>
            <Button variant="ghost" onClick={() => {
              const file = nearMatch.photo
              setNearMatch(null)
              void handleBottlePhoto(file, true)
            }}>Non, lire l’étiquette</Button>
            <Button onClick={acceptNearMatch}>Oui, c’est celle-ci</Button>
          </>
        ) : null}
      >
        {nearMatch ? (
          <div className="aura-stack">
            <ListRow title="Bouteille proposée" subtitle={nearMatch.candidate.name} />
            <ListRow title="Score" subtitle={`${Math.round(nearMatch.candidate.score * 100)} % de similarité`} />
            {nearMatch.candidate.labelAssetId ? (
              <img
                className="vinora-visual-match__photo"
                src={`/api/media/${nearMatch.candidate.labelAssetId}`}
                alt={`Étiquette de ${nearMatch.candidate.name}`}
              />
            ) : null}
            <p className="aura-hint">Si tu confirmes, cette photo sera ajoutée à l’index pour améliorer les prochaines reconnaissances.</p>
          </div>
        ) : null}
      </Sheet>

      <LabelCropSheet
        file={labelPhotoFile}
        open={labelPhotoFile != null}
        onCancel={() => setLabelPhotoFile(null)}
        onConfirm={(cropped) => {
          setLabelPhotoFile(null)
          void handleLabel(cropped)
        }}
      />

      <WineIdentifySheet
        open={identifyOpen}
        initial={identifyDraft}
        onClose={() => setIdentifyOpen(false)}
        onEnriched={handleIdentifyEnriched}
        onManual={handleIdentifyManual}
      />

      <BottleFormSheet
        open={formOpen}
        onClose={() => { setFormOpen(false); setFormLabelFile(null) }}
        onSaved={(id) => { setFormOpen(false); setFormLabelFile(null); onCreated(id) }}
        locations={locations}
        draft={draft}
        draftLabelFile={formLabelFile}
      />

      {purchaseMatch ? (
        <PurchaseFormSheet
          open
          onClose={() => setPurchaseMatch(null)}
          onSaved={() => {
            const wineId = purchaseMatch.wineId
            setPurchaseMatch(null)
            onCreated(wineId)
          }}
          wineId={purchaseMatch.wineId}
          wineName={purchaseMatch.name}
          locations={locations}
        />
      ) : null}
    </div>
  )
}

function formatVisualStatus(status: VisualSearchStatus): string {
  const threshold = Math.round(status.threshold * 100)
  if (!status.available) {
    return "Recherche visuelle indisponible sur ce serveur : l’OCR reste utilisé."
  }
  if (status.indexedWines === 0) {
    const pending = status.pendingPhotos > 0
      ? ` ${status.pendingPhotos} photo${status.pendingPhotos === 1 ? "" : "s"} en attente d’indexation.`
      : ""
    return `Recherche visuelle prête (seuil ${threshold} %) : aucune étiquette indexée pour l’instant.${pending}`
  }
  return `Recherche visuelle active : ${status.indexedWines} vin${status.indexedWines === 1 ? "" : "s"} · ${status.indexedPhotos} photo${status.indexedPhotos === 1 ? "" : "s"} indexée${status.indexedPhotos === 1 ? "" : "s"} · seuil ${threshold} %.`
}

function normalizeGtin(raw: string): string | null {
  const digits = raw.replace(/\D/g, "")
  // UPC-A (12 chiffres) et GTIN-14 à préfixe 0 sont des EAN-13.
  if (digits.length === 12) return `0${digits}`
  if (digits.length === 14 && digits.startsWith("0")) return digits.slice(1)
  return /^(?:\d{8}|\d{13}|\d{14})$/.test(digits) ? digits : null
}

function parseOptionalVintage(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  return Number.isInteger(parsed) && parsed >= 1800 && parsed <= 2200 ? parsed : null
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

function BarcodeGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M4 5v14M8 5v14M12 5v14M17 5v14M20 5v14" />
    </svg>
  )
}

function BottleGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 3h6v3l-1.5 2v3c0 2 3 3.5 3 6v1a3 3 0 0 1-3 3h-3a3 3 0 0 1-3-3v-1c0-2.5 3-4 3-6V8L9 6V3Z" />
      <path d="M9 15c2 1 4 1 6 0" />
    </svg>
  )
}

function BasketGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 11 2-7h10l2 7M4 11h16l-2 9H6l-2-9Z" />
      <path d="M9 15v2m6-2v2" />
    </svg>
  )
}