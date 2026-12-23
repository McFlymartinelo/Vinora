import { useCallback, useEffect, useRef, useState } from "react"
import { useNotify } from "../../aura/notify/react"
import { Badge, Button, Card, EmptyState, Input, ListRow } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { BottleFormSheet, type BottleDraft } from "../bottles/BottleFormSheet"
import { prepareImage, readWineLabel } from "./read-label"
import { LabelCropSheet } from "./LabelCropSheet"
import { BACK_LEVEL, useBackLayer } from "../../shared/useBackLayer"
import { LiveScanner } from "./LiveScanner"
import { RecognizedWine } from "./RecognizedWine"
import { readBarcodeFromFile } from "./barcode-reader"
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
import { CoachMark } from "../onboarding/CoachMark"
import { useOnboarding } from "../onboarding/OnboardingProvider"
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

export function ScannerPage({ onCreated: onCreatedProp }: {
  onCreated: (id: number) => void
}) {
  const onboarding = useOnboarding()
  const { active: guiding, state: guideState, setFocus: setGuideFocus, skip: skipGuide } = onboarding
  // Pendant le tutoriel, la fiche qui s'ouvre après l'ajout explique la fenêtre de garde.
  const onCreated = useCallback((id: number) => {
    if (guiding && guideState && !guideState.steps.guard) setGuideFocus("guard")
    onCreatedProp(id)
  }, [guiding, guideState, setGuideFocus, onCreatedProp])
  const [scanError, setScanError] = useState<string | null>(null)
  const [ean, setEan] = useState("")
  const [lookup, setLookup] = useState<LookupResult | null>(null)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [lookingUp, setLookingUp] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [draft, setDraft] = useState<BottleDraft | undefined>()
  const [locations, setLocations] = useState<Array<{ id: number; name: string; parentId: number | null }>>([])

  const [wineQuery, setWineQuery] = useState("")
  const [wineVintage, setWineVintage] = useState("")
  const [candidates, setCandidates] = useState<WineCandidate[]>([])
  const [wineError, setWineError] = useState<string | null>(null)
  const [searchingWine, setSearchingWine] = useState(false)
  const [loadingWineId, setLoadingWineId] = useState<number | null>(null)
  const [ocrHint, setOcrHint] = useState<string | null>(null)
  const [ocrText, setOcrText] = useState<string | null>(null)
  const [readingLabel, setReadingLabel] = useState(false)
  const [labelPhotoFile, setLabelPhotoFile] = useState<File | null>(null)
  const [formLabelFile, setFormLabelFile] = useState<File | null>(null)
  // Vin déjà en cave, reconnu par son étiquette (`file`) ou par son code-barres (`ean`).
  const [recognized, setRecognized] = useState<{ wineId: number; name: string; file: File | null; ean: string | null } | null>(null)
  const [visualStatus, setVisualStatus] = useState<VisualSearchStatus | null>(null)
  const [visualNote, setVisualNote] = useState<string | null>(null)
  const [identifyOpen, setIdentifyOpen] = useState(false)
  const [identifyDraft, setIdentifyDraft] = useState<WineIdentificationDraft | null>(null)
  const [identifyingLabel, setIdentifyingLabel] = useState(false)
  const labelInputRef = useRef<HTMLInputElement>(null)
  const identifyInputRef = useRef<HTMLInputElement>(null)
  const bottlePhotoInputRef = useRef<HTMLInputElement>(null)

  const [moreOpen, setMoreOpen] = useState(false)
  const [shoppingMode, setShoppingMode] = useState(false)
  const [shoppingScans, setShoppingScans] = useState<ShoppingScan[]>([])
  const [shoppingSyncing, setShoppingSyncing] = useState(false)
  const [shoppingNotice, setShoppingNotice] = useState<string | null>(null)
  const [readingBottlePhoto, setReadingBottlePhoto] = useState(false)
  const [nearMatch, setNearMatch] = useState<{ candidate: VisualCandidate; photo: File } | null>(null)
  const [editingScan, setEditingScan] = useState<ShoppingScan | null>(null)
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine)
  const scansRef = useRef<ShoppingScan[]>([])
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
        if (candidate && candidate.source === "shared") {
          // Catalogue visuel partagé : suggestion à vérifier, sans toucher à la cave.
          updateScans((current) => mergeScan(current, {
            ...base,
            name: candidate.name,
            producer: candidate.producer,
            color: candidate.color,
            wineType: candidate.wineType,
            vintageYear: candidate.vintageYear,
            drinkFromYear: candidate.drinkFromYear ?? base.drinkFromYear,
            drinkToYear: candidate.drinkToYear ?? base.drinkToYear,
            note: `Reconnue via le catalogue partagé (${Math.round(candidate.score * 100)} %) : à vérifier.`,
          }))
          setShoppingNotice(`${candidate.name} reconnue dans le catalogue partagé : vérifie la fiche avant d’enregistrer.`)
          return
        }
        if (candidate && candidate.wineId != null) {
          const matchedWineId = candidate.wineId
          updateScans((current) => mergeScan(current, {
            ...base,
            name: candidate.name,
            producer: candidate.producer,
            color: candidate.color,
            wineType: candidate.wineType,
            vintageYear: candidate.vintageYear,
            drinkFromYear: candidate.drinkFromYear ?? base.drinkFromYear,
            drinkToYear: candidate.drinkToYear ?? base.drinkToYear,
            status: "existing",
            wineId: matchedWineId,
            note: `Reconnue sur la photo : ${candidate.name} · déjà dans ta cave.`,
          }))
          void confirmVisualMatch(photo, matchedWineId).catch(() => {})
          setShoppingNotice(`${candidate.name} reconnue dans ta cave.`)
          return
        }
        const near = visual.candidates.find((entry) => entry.source === "personal" && entry.wineId != null && entry.score >= 0.72)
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
    setRecognized(null)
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

  // Un code déjà connu de la cave mène droit à l’ajout ; sinon, le catalogue est interrogé.
  const lookUpBarcode = useCallback(async (value: string) => {
    setScanError(null)
    setLookup(null)
    setLookupError(null)
    setEan(value)
    setLookingUp(true)
    try {
      const response = await fetch(`/api/bottles/by-ean/${encodeURIComponent(value)}`, { credentials: "same-origin" })
      const payload = response.ok
        ? await response.json() as { wine: { id: number; name: string; archived: boolean } | null }
        : null
      if (payload?.wine && !payload.wine.archived) {
        setRecognized({ wineId: payload.wine.id, name: payload.wine.name, file: null, ean: value })
        setLookingUp(false)
        return
      }
    } catch {
      // Sans réponse de la cave, le catalogue prend le relais.
    }
    await searchEan(value)
  }, [searchEan])

  const acceptBarcode = useCallback((code: string) => {
    if (shoppingMode) {
      setShoppingNotice(`Bouteille ${code} ajoutée à la session.`)
      void enqueueShoppingEan(code)
    } else {
      void lookUpBarcode(code)
    }
  }, [enqueueShoppingEan, lookUpBarcode, shoppingMode])

  // Photo choisie : code-barres s’il y en a un, sinon cadrage de l’étiquette.
  const handlePickedPhoto = useCallback(async (file: File) => {
    setScanError(null)
    setReadingLabel(true)
    setOcrHint("Lecture de la photo…")
    const code = await readBarcodeFromFile(file)
    setReadingLabel(false)
    setOcrHint(null)
    if (code) acceptBarcode(code)
    else setLabelPhotoFile(file)
  }, [acceptBarcode])

  const runOcrFallback = useCallback(async (file: File) => {
    setFormLabelFile(file)
    setReadingLabel(true)
    setOcrText(null)
    setMoreOpen(true)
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
    setScanError(null)
    setIdentifyingLabel(true)
    setRecognized(null)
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
    setRecognized(null)
    setVisualNote(null)
    setOcrText(null)
    setCandidates([])
    setWineError(null)
    setReadingLabel(true)
    setOcrHint("Analyse de l’étiquette…")
    try {
      const visual = await searchWineByPhoto(file)
      void getVisualSearchStatus().then(setVisualStatus).catch(() => {})
      if (visual.matched && visual.candidates[0]?.source === "personal" && visual.candidates[0].wineId != null) {
        setRecognized({ wineId: visual.candidates[0].wineId, name: visual.candidates[0].name, file, ean: null })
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

  const leaveRecognized = useCallback((wineId: number, file: File | null) => {
    // La photo confirmée enrichit l’index visuel de la cave.
    if (file) void confirmVisualMatch(file, wineId).catch(() => {})
    onCreated(wineId)
  }, [onCreated])

  const rejectRecognized = useCallback(() => {
    if (!recognized) return
    setRecognized(null)
    if (recognized.file) {
      setVisualNote("Correspondance refusée → lecture OCR.")
      void runOcrFallback(recognized.file)
    } else if (recognized.ean) {
      void searchEan(recognized.ean)
    }
  }, [recognized, runOcrFallback, searchEan])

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

  function toggleShoppingMode() {
    if (shoppingMode) {
      setShoppingMode(false)
      setShoppingNotice(null)
      setEditingScan(null)
      return
    }
    setRecognized(null)
    setVisualNote(null)
    setFormOpen(false)
    setLookup(null)
    setLookupError(null)
    setShoppingNotice(null)
    setShoppingMode(true)
  }

  function saveEditedScan(scan: ShoppingScan) {
    updateScans((current) => current.map((item) => item.id === scan.id ? scan : item))
    setEditingScan(null)
  }

  function acceptNearMatch() {
    if (!nearMatch) return
    const { candidate, photo } = nearMatch
    if (candidate.wineId == null) return
    const matchedWineId = candidate.wineId
    const base = createScan({ ean: null, photo })
    updateScans((current) => mergeScan(current, {
      ...base,
      name: candidate.name,
      producer: candidate.producer,
      color: candidate.color,
      wineType: candidate.wineType,
      vintageYear: candidate.vintageYear,
      drinkFromYear: candidate.drinkFromYear ?? base.drinkFromYear,
      drinkToYear: candidate.drinkToYear ?? base.drinkToYear,
      status: "existing",
      wineId: matchedWineId,
      note: `Reconnue après validation (${Math.round(candidate.score * 100)} %).`,
    }))
    void confirmVisualMatch(photo, matchedWineId).catch(() => {})
    setNearMatch(null)
    setShoppingNotice(`${candidate.name} ajoutée à la session.`)
  }

  function openManualForm() {
    // On conserve formLabelFile : si l'utilisateur vient de photographier une
    // étiquette, la saisie manuelle doit quand même l'indexer.
    setRecognized(null)
    setDraft({ name: wineQuery.trim() || undefined, barcodeEan: ean || null })
    setFormOpen(true)
  }

  function createFromSuggestion() {
    setFormLabelFile(null)
    setRecognized(null)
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

  // Retour referme le vin reconnu et relance la caméra, sans quitter le scanner.
  useBackLayer(recognized != null, BACK_LEVEL.view, () => setRecognized(null))

  const sheetOpen = moreOpen || formOpen || identifyOpen || nearMatch != null || labelPhotoFile != null || editingScan != null
  const busyMessage = lookingUp
    ? "Recherche du vin…"
    : readingLabel || identifyingLabel
      ? ocrHint ?? "Lecture de l’étiquette…"
      : readingBottlePhoto ? "Analyse de la photo…" : null

  return (
    <div className="vinora-scanner">
      <h1 className="vinora-scanner__title">Scanner</h1>
      <LiveScanner
        active={!sheetOpen}
        mode={shoppingMode ? "courses" : "cave"}
        frozen={recognized != null || busyMessage != null}
        busyMessage={busyMessage}
        successMessage={recognized ? (recognized.file ? "Étiquette reconnue" : "Code-barres reconnu") : null}
        onBarcode={acceptBarcode}
        onPhoto={handlePhotoCapture}
      />

      <input
        ref={identifyInputRef}
        className="aura-sr-only"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void openIdentifyFromPhoto(file)
        }}
      />
      <input
        ref={bottlePhotoInputRef}
        className="aura-sr-only"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void handleBottlePhoto(file)
        }}
      />
      <input
        ref={labelInputRef}
        className="aura-sr-only"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void handlePickedPhoto(file)
        }}
      />

      <section className="vinora-scanner__panel" aria-label="Ajouter un vin">
      {recognized ? (
        <RecognizedWine
          key={recognized.wineId}
          wineId={recognized.wineId}
          name={recognized.name}
          locations={locations}
          onAdded={() => leaveRecognized(recognized.wineId, recognized.file)}
          onOpen={() => leaveRecognized(recognized.wineId, recognized.file)}
          onReject={rejectRecognized}
        />
      ) : shoppingMode ? (
        <ShoppingSession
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
          <div className="vinora-scanner__ways">
            <button type="button" onClick={() => setMoreOpen(true)}><SearchGlyph />Chercher</button>
            <button type="button" onClick={openManualForm}><PenGlyph />À la main</button>
            <button type="button" onClick={() => labelInputRef.current?.click()}><PhotoGlyph />Photo</button>
          </div>
          {scanError ? <p className="aura-error-text" role="alert">{scanError}</p> : null}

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
        </>
      )}
      {recognized ? null : (
        <label className="vinora-scanner__courses-switch">
          <span><strong>Mode courses</strong><small>Enchaîner plusieurs vins en magasin</small></span>
          <input type="checkbox" role="switch" checked={shoppingMode} onChange={toggleShoppingMode} />
        </label>
      )}
      </section>

      <Sheet
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title="Chercher un vin"
        className="vinora-form-sheet"
      >
        <div className="aura-stack">
          {!shoppingMode ? (
            <>
              <form
                className="vinora-scanner__manual"
                onSubmit={(event) => { event.preventDefault(); setMoreOpen(false); void lookUpBarcode(ean.trim()) }}
              >
                <label className="aura-label" htmlFor="manual-ean">Saisir un code EAN</label>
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
                  <Button type="submit" loading={lookingUp} disabled={ean.length < 8}>Chercher</Button>
                </div>
              </form>

              <form
                className="vinora-wine-search"
                onSubmit={(event) => { event.preventDefault(); void searchQueries([wineQuery]) }}
              >
                <div className="aura-stack">
                  <div className="vinora-wine-search__row">
                    <Input
                      id="wine-name-input"
                      label="Chercher par nom"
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
                  <Button type="submit" variant="outline" loading={searchingWine} disabled={wineQuery.trim().length < 3}>Rechercher le vin</Button>
                  {ocrHint ? <p className="aura-hint vinora-wine-search__ocr" role="status">{ocrHint}</p> : null}
                  {ocrText ? <p className="aura-muted vinora-wine-search__ocr">Texte reconnu : {ocrText}</p> : null}
                  {wineError ? (
                    <p className="aura-error-text" role="alert">{`${wineError} Tu peux toujours saisir la fiche manuellement.`}</p>
                  ) : null}
                  {candidates.length > 0 ? (
                    <div className="vinora-wine-search__candidates">
                      {candidates.map((candidate) => (
                        <ListRow
                          key={candidate.id}
                          className="vinora-wine-search__candidate"
                          title={candidate.displayName}
                          subtitle={[candidate.producerName, candidate.color ? COLOR_LABELS[candidate.color] : null].filter(Boolean).join(" · ")}
                          meta={loadingWineId === candidate.id ? "Chargement…" : undefined}
                          onClick={() => { setMoreOpen(false); void chooseWine(candidate) }}
                        />
                      ))}
                      <p className="aura-hint">Source : grapeminds (catalogue de vins). Les années de garde proposées restent corrigeables dans le formulaire.</p>
                    </div>
                  ) : null}
                  {!searchingWine && candidates.length === 0 && wineQuery.trim().length >= 3 && !wineError ? (
                    <p className="aura-hint">Aucun vin trouvé pour ce nom. Vérifie l’orthographe ou saisis la fiche manuellement.</p>
                  ) : null}
                </div>
              </form>
            </>
          ) : null}

          {visualStatus || visualNote ? (
            <p className="aura-hint vinora-visual-status" role="status">
              {visualNote ?? formatVisualStatus(visualStatus!)}
            </p>
          ) : null}

          <div className="vinora-scanner__options">
            <button type="button" disabled={identifyingLabel} onClick={() => { setMoreOpen(false); identifyInputRef.current?.click() }}>
              <strong>Analyse détaillée de l’étiquette</strong>
              <span>Une photo, puis le millésime, la garde et les accords proposés par l’IA.</span>
            </button>
            {formLabelFile ? (
              <button type="button" onClick={() => { setMoreOpen(false); openManualForm() }}>
                <strong>Remplir la fiche à la main</strong>
                <span>La photo de l’étiquette est conservée.</span>
              </button>
            ) : null}
          </div>
        </div>
      </Sheet>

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

      {onboarding.focus === "scanner" && !shoppingMode && !formOpen ? (
        <CoachMark
          selector='[data-tour="scanner-stage"]'
          eyebrow="Étape 2"
          title="Visez l’étiquette ou le code-barres"
          text="Le scanner reconnaît l’un ou l’autre tout seul. Pas de caméra ou vin introuvable ? « Chercher » et « À la main » sont juste en dessous."
          progress="3 / 5"
          onPrimary={() => setGuideFocus(null)}
          onSkip={skipGuide}
        />
      ) : null}

      <BottleFormSheet
        open={formOpen}
        onClose={() => { setFormOpen(false); setFormLabelFile(null) }}
        onSaved={(id) => { setFormOpen(false); setFormLabelFile(null); onCreated(id) }}
        locations={locations}
        draft={draft}
        draftLabelFile={formLabelFile}
      />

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

function SearchGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM20 20l-4-4" />
    </svg>
  )
}

function PenGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 20h4L19 9l-4-4L4 16z" />
    </svg>
  )
}

function PhotoGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4" />
    </svg>
  )
}
