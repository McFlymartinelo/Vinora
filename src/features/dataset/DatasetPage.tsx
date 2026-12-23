import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Badge, Button, Card, EmptyState, Input, Textarea } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { evaluateFileQuality } from "../scanner/image-quality"
import { BoxAnnotator } from "./BoxAnnotator"
import { detectBoxesFromFile, readBarcodeFromFile } from "./dataset-browser"
import {
  DATASET_COLORS,
  DATASET_KINDS,
  confirmDatasetSample,
  createDatasetSample,
  createDatasetSession,
  datasetCounts,
  mergeDatasetSamples,
  markDatasetSampleDeleted,
  normalizeDatasetEan,
  updateDatasetSampleFields,
  type DatasetBox,
  type DatasetKind,
  type DatasetLabelFields,
  type DatasetQuality,
  type DatasetSampleRecord,
  type DatasetSessionRecord,
  type ServerDatasetSample,
  type UnifiedDatasetSample,
} from "./dataset-model"
import {
  deleteDatasetSampleRecord,
  loadDatasetSamples,
  loadDatasetSessions,
  saveDatasetSample,
  saveDatasetSession,
} from "./dataset-store"
import { syncDatasetQueue } from "./dataset-sync"
import { SampleEditSheet } from "./SampleEditSheet"
import "./dataset.css"

const BOTTLE_KINDS: DatasetKind[] = ["label", "back_label", "neck", "full_bottle"]

function kindLabel(kind: DatasetKind): string {
  return DATASET_KINDS.find((entry) => entry.value === kind)?.label ?? kind
}

function kindHint(kind: DatasetKind): string {
  return DATASET_KINDS.find((entry) => entry.value === kind)?.hint ?? ""
}

function colorLabel(color: string | null): string | null {
  if (!color) return null
  return DATASET_COLORS.find((entry) => entry.value === color)?.label ?? color
}

function messageFrom(caught: unknown, fallback: string): string {
  if (caught instanceof Error && caught.message) return caught.message.slice(0, 300)
  return fallback
}

function qualityPayload(quality: Awaited<ReturnType<typeof evaluateFileQuality>>): DatasetQuality | null {
  if (!quality) return null
  return {
    ...quality.metrics,
    level: quality.level,
    warnings: quality.warnings,
    errors: quality.errors,
  }
}

function remoteToLocal(sample: UnifiedDatasetSample): DatasetSampleRecord {
  return {
    id: `remote-${sample.serverId}`,
    sessionLocalId: "remote",
    serverId: sample.serverId,
    mediaAssetId: sample.mediaAssetId,
    kind: sample.kind,
    ean: sample.ean,
    winery: sample.winery,
    name: sample.name,
    appellation: sample.appellation,
    vintage: sample.vintage,
    color: sample.color,
    boxes: sample.boxes,
    quality: sample.quality,
    labelStatus: sample.labelStatus,
    photo: sample.photo,
    createdAt: sample.createdAt,
    status: "done",
    error: null,
    needsSync: false,
    deleted: false,
  }
}

function SampleThumbnail({ sample }: { sample: UnifiedDatasetSample }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!sample.photo) {
      setUrl(null)
      return
    }
    const objectUrl = URL.createObjectURL(sample.photo)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [sample.photo])
  const source = url ?? (sample.mediaAssetId != null ? `/api/media/${sample.mediaAssetId}` : null)
  if (!source) {
    return <div className="vinora-dataset__thumb" aria-hidden="true" />
  }
  return (
    <img
      className="vinora-dataset__thumb"
      src={source}
      alt={`Aperçu de l’échantillon ${kindLabel(sample.kind).toLowerCase()}`}
      loading="lazy"
    />
  )
}

export function DatasetPage({ onBack }: { onBack: () => void }) {
  const [sessions, setSessionsState] = useState<DatasetSessionRecord[]>([])
  const sessionsRef = useRef<DatasetSessionRecord[]>([])
  const [samples, setSamplesState] = useState<DatasetSampleRecord[]>([])
  const samplesRef = useRef<DatasetSampleRecord[]>([])
  const [remoteSamples, setRemoteSamples] = useState<ServerDatasetSample[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [storeLabel, setStoreLabel] = useState("")
  const [sessionNotes, setSessionNotes] = useState("")
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine)
  const [syncing, setSyncing] = useState(false)
  const syncingRef = useRef(false)
  const [exporting, setExporting] = useState<"coco" | "yolo" | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [qualitySummary, setQualitySummary] = useState<string | null>(null)
  const [busyKind, setBusyKind] = useState<DatasetKind | null>(null)
  const [currentBottle, setCurrentBottle] = useState<{ ean: string; captured: Partial<Record<DatasetKind, string>> }>({
    ean: "",
    captured: {},
  })
  const [validationOpen, setValidationOpen] = useState(false)
  const [editing, setEditing] = useState<UnifiedDatasetSample | null>(null)
  const [shelfPending, setShelfPending] = useState<{
    file: File
    boxes: DatasetBox[]
    quality: DatasetQuality | null
    ean: string | null
  } | null>(null)
  const fileInputs = useRef<Partial<Record<DatasetKind, HTMLInputElement | null>>>({})

  const applySessions = useCallback((next: DatasetSessionRecord[]) => {
    sessionsRef.current = next
    setSessionsState(next)
  }, [])

  const applySamples = useCallback((next: DatasetSampleRecord[]) => {
    samplesRef.current = next
    setSamplesState(next)
  }, [])

  const refreshLocal = useCallback(async () => {
    const [loadedSessions, loadedSamples] = await Promise.all([loadDatasetSessions(), loadDatasetSamples()])
    applySessions(loadedSessions)
    applySamples(loadedSamples)
  }, [applySamples, applySessions])

  const refreshRemote = useCallback(async () => {
    try {
      const response = await fetch("/api/dataset/samples?limit=200", {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      })
      if (!response.ok) return
      const payload = await response.json() as { data?: ServerDatasetSample[] }
      if (Array.isArray(payload.data)) setRemoteSamples(payload.data)
    } catch {
      // Hors-ligne : la file locale reste la source d'affichage.
    }
  }, [])

  const syncNow = useCallback(async () => {
    if (syncingRef.current) return
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setNotice("Hors-ligne : les échantillons restent sur ce téléphone et partiront au retour du réseau.")
      return
    }
    syncingRef.current = true
    setSyncing(true)
    try {
      const result = await syncDatasetQueue()
      await Promise.all([refreshLocal(), refreshRemote()])
      if (result.offline) {
        setNotice("Hors-ligne : la file reste en attente.")
        return
      }
      const parts: string[] = []
      if (result.sessionsSynced > 0) parts.push(`${result.sessionsSynced} session${result.sessionsSynced === 1 ? "" : "s"} créée${result.sessionsSynced === 1 ? "" : "s"}`)
      if (result.synced > 0) parts.push(`${result.synced} échantillon${result.synced === 1 ? "" : "s"} envoyé${result.synced === 1 ? "" : "s"}`)
      if (result.updates > 0) parts.push(`${result.updates} modification${result.updates === 1 ? "" : "s"} envoyée${result.updates === 1 ? "" : "s"}`)
      if (result.failed > 0) parts.push(`${result.failed} échec${result.failed === 1 ? "" : "s"} à corriger`)
      setNotice(parts.length > 0 ? `${parts.join(" · ")}.` : "File à jour.")
    } catch (caught) {
      setError(messageFrom(caught, "Synchronisation impossible."))
    } finally {
      syncingRef.current = false
      setSyncing(false)
    }
  }, [refreshLocal, refreshRemote])

  useEffect(() => {
    let active = true
    void (async () => {
      const [loadedSessions, loadedSamples] = await Promise.all([loadDatasetSessions(), loadDatasetSamples()])
      if (!active) return
      applySessions(loadedSessions)
      applySamples(loadedSamples)
      const open = loadedSessions.find((session) => !session.endedAt)
      if (open) setActiveSessionId((current) => current ?? open.localId)
    })()
    void refreshRemote()
    if (typeof navigator !== "undefined" && navigator.onLine) void syncNow()
    return () => { active = false }
  }, [applySamples, applySessions, refreshRemote, syncNow])

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true)
      void syncNow()
    }
    const handleOffline = () => setOnline(false)
    window.addEventListener("online", handleOnline)
    window.addEventListener("offline", handleOffline)
    return () => {
      window.removeEventListener("online", handleOnline)
      window.removeEventListener("offline", handleOffline)
    }
  }, [syncNow])

  const activeSession = useMemo(() => {
    const selected = sessions.find((session) => session.localId === activeSessionId)
    if (selected && !selected.endedAt) return selected
    return sessions.find((session) => !session.endedAt) ?? null
  }, [activeSessionId, sessions])

  const unified = useMemo(() => mergeDatasetSamples(samples, remoteSamples), [remoteSamples, samples])
  const counts = useMemo(() => datasetCounts(samples, remoteSamples), [remoteSamples, samples])

  const ensureSession = useCallback(async (): Promise<DatasetSessionRecord> => {
    const current = sessionsRef.current
    const active = current.find((session) => session.localId === activeSessionId && !session.endedAt)
      ?? current.find((session) => !session.endedAt)
    if (active) {
      setActiveSessionId(active.localId)
      return active
    }
    const created = createDatasetSession({
      storeLabel: storeLabel.trim() || null,
      notes: sessionNotes.trim() || null,
    })
    await saveDatasetSession(created)
    applySessions([created, ...current])
    setActiveSessionId(created.localId)
    setStoreLabel("")
    setSessionNotes("")
    return created
  }, [activeSessionId, applySessions, sessionNotes, storeLabel])

  async function startSession() {
    const created = createDatasetSession({
      storeLabel: storeLabel.trim() || null,
      notes: sessionNotes.trim() || null,
    })
    await saveDatasetSession(created)
    applySessions([created, ...sessionsRef.current])
    setActiveSessionId(created.localId)
    setStoreLabel("")
    setSessionNotes("")
    setNotice("Session de collecte démarrée.")
  }

  async function closeSession() {
    if (!activeSession) return
    const endedAt = new Date().toISOString()
    let next: DatasetSessionRecord = { ...activeSession, endedAt, status: activeSession.serverId == null ? "pending" : activeSession.status }
    if (activeSession.serverId != null && typeof navigator !== "undefined" && navigator.onLine) {
      try {
        const response = await fetch(`/api/dataset/sessions/${activeSession.serverId}/close`, {
          method: "PATCH",
          credentials: "same-origin",
          headers: { Accept: "application/json" },
        })
        if (response.ok) next = { ...next, status: "synced", error: null }
      } catch {
        // La clôture sera retentée à la synchronisation.
      }
    }
    await saveDatasetSession(next)
    applySessions(sessionsRef.current.map((session) => session.localId === next.localId ? next : session))
    setActiveSessionId(null)
    setNotice("Session clôturée.")
    if (typeof navigator !== "undefined" && navigator.onLine) void syncNow()
  }

  async function addSample(sample: DatasetSampleRecord, message: string) {
    await saveDatasetSample(sample)
    applySamples([sample, ...samplesRef.current])
    setNotice(message)
    if (typeof navigator !== "undefined" && navigator.onLine) void syncNow()
  }

  async function handlePhoto(kind: DatasetKind, file: File) {
    setError(null)
    setNotice(null)
    setQualitySummary(null)
    setBusyKind(kind)
    try {
      const quality = await evaluateFileQuality(file)
      if (quality && !quality.acceptable) {
        setError(quality.errors.join(" ") || "Photo refusée par le contrôle qualité.")
        return
      }
      if (quality?.warnings.length) setQualitySummary(`Qualité : ${quality.warnings[0]}`)
      else if (quality) setQualitySummary(quality.summary)
      const qualityJson = qualityPayload(quality)

      if (kind === "shelf") {
        const boxes = await detectBoxesFromFile(file)
        setShelfPending({
          file,
          boxes,
          quality: qualityJson,
          ean: normalizeDatasetEan(currentBottle.ean),
        })
        return
      }

      let ean = normalizeDatasetEan(currentBottle.ean)
      if (!ean) {
        const scanned = await readBarcodeFromFile(file).catch(() => null)
        if (scanned) {
          ean = scanned
          setCurrentBottle((previous) => ({ ...previous, ean: scanned }))
          setNotice(`Code-barres lu sur la photo : ${scanned}.`)
        }
      }
      const session = await ensureSession()
      const sample = createDatasetSample({
        sessionLocalId: session.localId,
        kind,
        photo: file,
        ean,
        quality: qualityJson,
      })
      setCurrentBottle((previous) => ({
        ...previous,
        captured: { ...previous.captured, [kind]: new Date().toISOString() },
      }))
      await addSample(sample, `${kindLabel(kind)} ajoutée à la file locale.`)
    } catch (caught) {
      setError(messageFrom(caught, "La photo n’a pas pu être ajoutée."))
    } finally {
      setBusyKind(null)
    }
  }

  async function handleShelfConfirm(boxes: DatasetBox[]) {
    const pending = shelfPending
    setShelfPending(null)
    if (!pending) return
    setBusyKind("shelf")
    try {
      const session = await ensureSession()
      const sample = createDatasetSample({
        sessionLocalId: session.localId,
        kind: "shelf",
        photo: pending.file,
        ean: pending.ean,
        boxes,
        quality: pending.quality,
      })
      await addSample(sample, `Photo de rayon ajoutée avec ${boxes.length} boîte${boxes.length === 1 ? "" : "s"}.`)
    } catch (caught) {
      setError(messageFrom(caught, "La photo de rayon n’a pas pu être ajoutée."))
    } finally {
      setBusyKind(null)
    }
  }

  async function handleSaveEdit(sample: UnifiedDatasetSample, patch: Partial<DatasetLabelFields>, confirm: boolean) {
    const current = samplesRef.current
    const existing = sample.localId ? current.find((entry) => entry.id === sample.localId) : undefined
    if (!existing && sample.serverId == null) throw new Error("Échantillon introuvable dans la file locale.")
    const base = existing ?? remoteToLocal(sample)
    const updated = confirm
      ? confirmDatasetSample(updateDatasetSampleFields(base, patch))
      : updateDatasetSampleFields(base, patch)
    await saveDatasetSample(updated)
    applySamples(existing
      ? current.map((entry) => entry.id === updated.id ? updated : entry)
      : [updated, ...current])
    setNotice(confirm ? "Échantillon confirmé." : "Corrections enregistrées.")
    if (typeof navigator !== "undefined" && navigator.onLine) {
      await syncNow()
    } else {
      setNotice("Modifications enregistrées localement : elles partiront au retour du réseau.")
    }
  }

  async function handleConfirm(sample: UnifiedDatasetSample) {
    await handleSaveEdit(sample, {}, true)
  }

  async function handleDelete(sample: UnifiedDatasetSample) {
    const current = samplesRef.current
    const existing = sample.localId ? current.find((entry) => entry.id === sample.localId) : undefined
    const base = existing ?? remoteToLocal(sample)
    if (base.serverId == null) {
      await deleteDatasetSampleRecord(base.id)
      applySamples(current.filter((entry) => entry.id !== base.id))
      setNotice("Échantillon retiré de la file.")
      return
    }
    const deleted = markDatasetSampleDeleted(base)
    await saveDatasetSample(deleted)
    applySamples(existing
      ? current.map((entry) => entry.id === deleted.id ? deleted : entry)
      : [deleted, ...current])
    setNotice("Suppression enregistrée ; elle part vers le serveur à la synchronisation.")
    if (typeof navigator !== "undefined" && navigator.onLine) await syncNow()
  }

  async function handleExport(annotations: "coco" | "yolo") {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setError("Connexion requise pour exporter le dataset.")
      return
    }
    setExporting(annotations)
    setError(null)
    try {
      const response = await fetch(`/api/dataset/export?annotations=${annotations}&split=train`, {
        credentials: "same-origin",
        headers: { Accept: "application/zip" },
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string }
        throw new Error(typeof payload.error === "string" ? payload.error : "Export impossible.")
      }
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = `vinora-dataset-${new Date().toISOString().slice(0, 10)}-${annotations}.zip`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1500)
      setNotice(`Export ${annotations.toUpperCase()} téléchargé (${unified.length} échantillon${unified.length === 1 ? "" : "s"}).`)
    } catch (caught) {
      setError(messageFrom(caught, "Export impossible."))
    } finally {
      setExporting(null)
    }
  }

  function resetBottle() {
    setCurrentBottle({ ean: "", captured: {} })
    setQualitySummary(null)
    setNotice("Nouvelle bouteille : prête à être photographiée.")
  }

  return (
    <div className="vinora-dataset">
      <header className="vinora-dataset__heading">
        <div className="vinora-dataset__topbar">
          <div>
            <p className="aura-eyebrow">MODE COLLECTE</p>
            <h1 className="aura-h1">Jeu de données</h1>
          </div>
          <Button variant="outline" size="sm" onClick={onBack}>Retour au scanner</Button>
        </div>
        <p className="aura-muted">
          Photographie des bouteilles en magasin pour constituer un dataset d’entraînement. Rien n’est ajouté à ta cave.
        </p>
      </header>

      <Card variant="soft" className="vinora-dataset__summary">
        <div className="vinora-dataset__topbar">
          <p className="vinora-dataset__counter aura-num">
            <strong>{counts.total}</strong>
            <span>échantillon{counts.total === 1 ? "" : "s"}</span>
          </p>
          <Badge tone={online ? "success" : "warn"}>{online ? "En ligne" : "Hors-ligne"}</Badge>
        </div>
        <div className="vinora-dataset__counts">
          <span>{counts.confirmed} confirmé{counts.confirmed === 1 ? "" : "s"}</span>
          <span>{counts.auto} pré-labellisé{counts.auto === 1 ? "" : "s"}</span>
          <span>{counts.unlabeled} à labelliser</span>
          <span>{counts.shelf} rayon{counts.shelf === 1 ? "" : "s"}</span>
          {counts.pending > 0 ? <span>{counts.pending} en attente d’envoi</span> : null}
        </div>
        <div className="vinora-dataset__actions">
          <Button onClick={() => { void refreshRemote(); setValidationOpen(true) }} disabled={unified.length === 0}>
            Valider les échantillons
          </Button>
          <Button
            variant="outline"
            loading={syncing}
            disabled={counts.pending === 0 || !online}
            onClick={() => void syncNow()}
          >
            Synchroniser ({counts.pending})
          </Button>
          <Button
            variant="outline"
            loading={exporting === "coco"}
            disabled={!online || exporting != null}
            onClick={() => void handleExport("coco")}
          >
            Export COCO
          </Button>
          <Button
            variant="outline"
            loading={exporting === "yolo"}
            disabled={!online || exporting != null}
            onClick={() => void handleExport("yolo")}
          >
            Export YOLO
          </Button>
        </div>
        {!online ? (
          <p className="aura-hint vinora-dataset__notice" role="status">
            Pas de réseau : photos et labels restent sur ce téléphone et seront synchronisés automatiquement.
          </p>
        ) : null}
        {notice ? <p className="aura-hint vinora-dataset__notice" role="status">{notice}</p> : null}
        {qualitySummary ? <p className="aura-hint vinora-dataset__notice" role="status">{qualitySummary}</p> : null}
        {error ? <p className="aura-error-text vinora-dataset__error" role="alert">{error}</p> : null}
      </Card>

      <Card variant="soft" className="vinora-dataset__price">
        {activeSession ? (
          <div className="vinora-dataset__topbar">
            <div>
              <p className="aura-eyebrow">SESSION EN COURS</p>
              <h2 className="aura-h3">{activeSession.storeLabel || "Collecte sans magasin"}</h2>
              <p className="aura-hint">
                Démarrée le {new Date(activeSession.startedAt).toLocaleDateString("fr-FR")} à {new Date(activeSession.startedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
                {activeSession.notes ? ` · ${activeSession.notes}` : ""}
                {activeSession.serverId == null ? " · création serveur en attente" : ""}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => void closeSession()}>Clôturer la session</Button>
          </div>
        ) : (
          <>
            <div>
              <p className="aura-eyebrow">NOUVELLE SESSION</p>
              <p className="aura-hint">Optionnel : nomme le magasin. Une session sera créée automatiquement à la première photo.</p>
            </div>
            <div className="vinora-form__two-columns">
              <Input
                label="Magasin / enseigne"
                value={storeLabel}
                maxLength={180}
                onChange={(event) => setStoreLabel(event.target.value)}
                placeholder="Ex. Carrefour, caviste…"
              />
              <Textarea
                label="Notes"
                value={sessionNotes}
                maxLength={2000}
                rows={2}
                onChange={(event) => setSessionNotes(event.target.value)}
                placeholder="Rayon, ville, conditions…"
              />
            </div>
            <Button variant="outline" onClick={() => void startSession()}>Démarrer une session</Button>
          </>
        )}
      </Card>

      <Card variant="soft" className="vinora-dataset__price">
        <div>
          <p className="aura-eyebrow">BOUTEILLE EN COURS</p>
          <p className="aura-hint">Capture guidée : face, contre-étiquette, goulot, puis bouteille entière. Le code-barres est lu sur la photo si visible.</p>
        </div>
        <Input
          label="Code-barres EAN (optionnel)"
          inputMode="numeric"
          value={currentBottle.ean}
          maxLength={14}
          onChange={(event) => setCurrentBottle((previous) => ({
            ...previous,
            ean: event.target.value.replace(/\D/g, "").slice(0, 14),
          }))}
          hint="Rempli automatiquement si un EAN est lisible sur la photo."
        />
        <div className="vinora-dataset__grid">
          {BOTTLE_KINDS.map((kind) => {
            const done = Boolean(currentBottle.captured[kind])
            return (
              <div key={kind} className={`vinora-dataset__angle${done ? " is-done" : ""}`}>
                <h3>{kindLabel(kind)}</h3>
                <p className="aura-hint">{kindHint(kind)}</p>
                <div className="vinora-dataset__angle-actions">
                  <Button
                    size="sm"
                    variant={done ? "outline" : "primary"}
                    loading={busyKind === kind}
                    disabled={busyKind != null && busyKind !== kind}
                    onClick={() => fileInputs.current[kind]?.click()}
                  >
                    {done ? "Reprendre" : "Photographier"}
                  </Button>
                  {done ? <Badge tone="success">Fait</Badge> : null}
                </div>
                <input
                  ref={(node) => { fileInputs.current[kind] = node }}
                  className="aura-sr-only"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  tabIndex={-1}
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ""
                    if (file) void handlePhoto(kind, file)
                  }}
                />
              </div>
            )
          })}
        </div>
        <Button variant="ghost" size="sm" onClick={resetBottle}>Bouteille suivante</Button>
      </Card>

      <Card variant="soft" className="vinora-dataset__price">
        <div>
          <p className="aura-eyebrow">PHOTO DE RAYON</p>
          <p className="aura-hint">Plusieurs bouteilles sur une étagère : les boîtes sont pré-remplies par le détecteur puis ajustables au doigt.</p>
        </div>
        <div className="vinora-dataset__actions">
          <Button
            variant="outline"
            loading={busyKind === "shelf"}
            disabled={busyKind != null && busyKind !== "shelf"}
            onClick={() => fileInputs.current.shelf?.click()}
          >
            Photographier un rayon
          </Button>
          <input
            ref={(node) => { fileInputs.current.shelf = node }}
            className="aura-sr-only"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            tabIndex={-1}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ""
              if (file) void handlePhoto("shelf", file)
            }}
          />
        </div>
      </Card>

      <Sheet
        open={validationOpen && editing == null && shelfPending == null}
        onClose={() => setValidationOpen(false)}
        title="Valider les échantillons"
        description={`${unified.length} échantillon${unified.length === 1 ? "" : "s"} · ${counts.confirmed} confirmé${counts.confirmed === 1 ? "" : "s"} · ${counts.pending} en attente d’envoi`}
        className="vinora-dataset-validation"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setValidationOpen(false)}>Fermer</Button>
            <Button loading={syncing} disabled={counts.pending === 0 || !online} onClick={() => void syncNow()}>
              Synchroniser ({counts.pending})
            </Button>
          </>
        )}
      >
        {unified.length === 0 ? (
          <EmptyState
            title="Aucun échantillon pour l’instant"
            description="Prends une photo de bouteille ou de rayon : elle apparaîtra ici pour correction et confirmation."
          />
        ) : (
          <ul className="vinora-dataset__items">
            {unified.map((sample) => {
              const statusTone = sample.labelStatus === "confirmed" ? "success" : sample.labelStatus === "auto" ? "warn" : "neutral"
              const statusText = sample.labelStatus === "confirmed" ? "Confirmé" : sample.labelStatus === "auto" ? "Pré-label auto" : "À labelliser"
              const syncTone = sample.status === "error" ? "danger" : sample.needsSync || sample.status === "pending" || sample.status === "syncing" ? "accent" : "neutral"
              const syncText = sample.status === "error"
                ? "À corriger"
                : sample.status === "syncing"
                  ? "Envoi…"
                  : sample.needsSync
                    ? "Synchro en attente"
                    : sample.status === "pending"
                      ? "En attente"
                      : sample.status === "remote"
                        ? "Serveur"
                        : "Envoyé"
              return (
                <li key={sample.key} className="vinora-dataset__item">
                  <SampleThumbnail sample={sample} />
                  <div className="vinora-dataset__item-body">
                    <p className="vinora-dataset__item-title">{sample.name || sample.winery || "Sans nom"}</p>
                    <p className="vinora-dataset__item-meta">
                      {[
                        kindLabel(sample.kind),
                        sample.ean ? `EAN ${sample.ean}` : null,
                        sample.vintage ? String(sample.vintage) : null,
                        colorLabel(sample.color),
                        sample.appellation,
                        sample.boxes.length > 0 ? `${sample.boxes.length} boîte${sample.boxes.length === 1 ? "" : "s"}` : null,
                      ].filter(Boolean).join(" · ")}
                    </p>
                    <div className="vinora-dataset__badges">
                      <Badge tone={statusTone}>{statusText}</Badge>
                      <Badge tone={syncTone}>{syncText}</Badge>
                    </div>
                    {sample.error ? <p className="aura-error-text" role="alert">{sample.error}</p> : null}
                  </div>
                  <div className="vinora-dataset__item-actions">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(sample)}>Corriger</Button>
                    {sample.labelStatus !== "confirmed" ? (
                      <Button size="sm" variant="outline" onClick={() => void handleConfirm(sample)}>Confirmer</Button>
                    ) : null}
                    <Button size="sm" variant="ghost" onClick={() => void handleDelete(sample)}>Supprimer</Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Sheet>

      <SampleEditSheet
        sample={editing}
        onClose={() => setEditing(null)}
        onSave={handleSaveEdit}
      />

      <BoxAnnotator
        open={shelfPending != null}
        file={shelfPending?.file ?? null}
        initialBoxes={shelfPending?.boxes ?? []}
        onCancel={() => setShelfPending(null)}
        onConfirm={(boxes) => void handleShelfConfirm(boxes)}
      />
    </div>
  )
}
