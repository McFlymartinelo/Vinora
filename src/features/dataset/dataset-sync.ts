/**
 * Synchronisation de la file de collecte dataset : crée les sessions et envoie
 * les échantillons avec les mêmes clés d'idempotence entre deux tentatives,
 * reprend les envois interrompus et pousse les modifications/suppressions.
 */
import {
  datasetPatchPayload,
  datasetSampleFields,
  datasetSampleIdempotencyKey,
  datasetSessionIdempotencyKey,
  type DatasetSampleRecord,
  type DatasetSessionRecord,
  type ServerDatasetSample,
} from "./dataset-model"
import {
  deleteDatasetSampleRecord,
  loadDatasetSamples,
  loadDatasetSessions,
  saveDatasetSample,
  saveDatasetSession,
} from "./dataset-store"

export interface DatasetSyncResult {
  sessionsSynced: number
  synced: number
  updates: number
  failed: number
  offline: boolean
}

let inFlight: Promise<DatasetSyncResult> | null = null

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false
}

function messageFrom(caught: unknown, fallback: string): string {
  if (caught instanceof Error && caught.message) return caught.message.slice(0, 240)
  return fallback
}

export function syncDatasetQueue(): Promise<DatasetSyncResult> {
  if (inFlight) return inFlight
  inFlight = run().finally(() => { inFlight = null })
  return inFlight
}

function adoptServerSample(local: DatasetSampleRecord, server: ServerDatasetSample): DatasetSampleRecord {
  return {
    ...local,
    serverId: server.id,
    mediaAssetId: server.mediaAssetId,
    kind: server.kind,
    ean: server.ean,
    winery: server.winery,
    name: server.name,
    appellation: server.appellation,
    vintage: server.vintage,
    color: server.color,
    boxes: server.boxes,
    quality: server.quality,
    labelStatus: server.labelStatus,
    createdAt: server.createdAt || local.createdAt,
    status: "done",
    error: null,
    needsSync: false,
    deleted: false,
  }
}

async function run(): Promise<DatasetSyncResult> {
  const [rawSessions, rawSamples] = await Promise.all([loadDatasetSessions(), loadDatasetSamples()])
  // Une session interrompue pendant l'envoi reprend dans un état propre.
  for (const sample of rawSamples.filter((entry) => entry.status === "syncing")) {
    await saveDatasetSample({ ...sample, status: "pending" })
  }
  const samples = await loadDatasetSamples()
  const sessions = await loadDatasetSessions()
  const pendingSamples = samples.filter((sample) => (
    sample.deleted
    || sample.needsSync
    || sample.serverId == null
    || sample.status === "pending"
    || sample.status === "error"
  ))
  const pendingSessions = sessions.filter((session) => session.serverId == null || Boolean(session.endedAt && session.status !== "synced"))
  if (pendingSamples.length === 0 && pendingSessions.length === 0) {
    return { sessionsSynced: 0, synced: 0, updates: 0, failed: 0, offline: false }
  }
  if (isOffline()) return { sessionsSynced: 0, synced: 0, updates: 0, failed: 0, offline: true }

  let sessionsSynced = 0
  let synced = 0
  let updates = 0
  let failed = 0

  for (const queuedSession of pendingSessions) {
    if (queuedSession.serverId != null) {
      // Session déjà créée : on clôture côté serveur si nécessaire.
      if (!queuedSession.endedAt) continue
      try {
        const response = await fetch(`/api/dataset/sessions/${queuedSession.serverId}/close`, {
          method: "PATCH",
          credentials: "same-origin",
          headers: { Accept: "application/json" },
        })
        if (response.status === 401) {
          await saveDatasetSession({ ...queuedSession, status: "error", error: "Session expirée : reconnecte-toi." })
          failed += 1
          break
        }
        if (response.ok) await saveDatasetSession({ ...queuedSession, status: "synced", error: null })
      } catch {
        if (isOffline()) return { sessionsSynced, synced, updates, failed, offline: true }
      }
      continue
    }
    try {
      const response = await fetch("/api/dataset/sessions", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "Idempotency-Key": datasetSessionIdempotencyKey(queuedSession),
        },
        body: JSON.stringify({ storeLabel: queuedSession.storeLabel, notes: queuedSession.notes }),
      })
      const payload = await response.json().catch(() => ({})) as { session?: { id?: number }; error?: string }
      if (response.status === 401) {
        await saveDatasetSession({ ...queuedSession, status: "error", error: "Session expirée : reconnecte-toi." })
        failed += 1
        break
      }
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Création de session impossible.")
      const serverId = Number(payload.session?.id)
      if (!Number.isFinite(serverId)) throw new Error("Réponse de session invalide.")
      await saveDatasetSession({ ...queuedSession, serverId, status: "synced", error: null })
      sessionsSynced += 1
    } catch (caught) {
      if (isOffline()) return { sessionsSynced, synced, updates, failed, offline: true }
      await saveDatasetSession({ ...queuedSession, status: "error", error: messageFrom(caught, "Création de session impossible.") })
      failed += 1
    }
  }

  const latestSessions = await loadDatasetSessions()
  const sessionById = new Map<string, DatasetSessionRecord>(latestSessions.map((session) => [session.localId, session]))
  let stop = false

  for (const queued of samples) {
    if (stop) break
    const session = sessionById.get(queued.sessionLocalId)
    if (queued.deleted) {
      if (queued.serverId == null) {
        await deleteDatasetSampleRecord(queued.id)
        continue
      }
      try {
        const response = await fetch(`/api/dataset/samples/${queued.serverId}`, {
          method: "DELETE",
          credentials: "same-origin",
        })
        if (response.status === 401) {
          await saveDatasetSample({ ...queued, status: "error", error: "Session expirée : reconnecte-toi." })
          failed += 1
          stop = true
          break
        }
        if (response.ok || response.status === 404) {
          await deleteDatasetSampleRecord(queued.id)
          continue
        }
        throw new Error("Suppression impossible.")
      } catch (caught) {
        if (isOffline()) return { sessionsSynced, synced, updates, failed, offline: true }
        await saveDatasetSample({ ...queued, status: "error", error: messageFrom(caught, "Suppression impossible.") })
        failed += 1
        continue
      }
    }
    if (!session?.serverId) {
      if (queued.serverId == null) {
        await saveDatasetSample({ ...queued, status: "error", error: "Session non synchronisée." })
        failed += 1
        continue
      }
    }

    if (queued.serverId == null) {
      if (!queued.photo) {
        await saveDatasetSample({ ...queued, status: "error", error: "Photo manquante pour cet échantillon." })
        failed += 1
        continue
      }
      await saveDatasetSample({ ...queued, status: "syncing", error: null })
      try {
        const form = new FormData()
        form.set("photo", queued.photo, `dataset-${queued.kind}-${queued.id}.jpg`)
        // Un échantillon de bouteille incomplet (même avec un EAN seul) est
        // pré-labellisé côté serveur via Open Food Facts + Vision/OCR.
        const missingIdentity = !queued.winery || !queued.name || !queued.appellation
          || queued.vintage == null || !queued.color
        const needsAuto = queued.kind !== "shelf" && missingIdentity
        for (const [key, value] of Object.entries(datasetSampleFields(queued, { autoLabel: needsAuto }))) {
          form.set(key, value)
        }
        const response = await fetch(`/api/dataset/sessions/${session!.serverId}/samples`, {
          method: "POST",
          credentials: "same-origin",
          headers: { Accept: "application/json", "Idempotency-Key": datasetSampleIdempotencyKey(queued) },
          body: form,
        })
        const payload = await response.json().catch(() => ({})) as { sample?: ServerDatasetSample; error?: string; code?: string }
        if (response.status === 401) {
          await saveDatasetSample({ ...queued, status: "error", error: "Session expirée : reconnecte-toi pour envoyer." })
          failed += 1
          stop = true
          break
        }
        if (!response.ok || !payload.sample) {
          throw new Error(typeof payload.error === "string" ? payload.error : "Envoi de l’échantillon impossible.")
        }
        let adopted = adoptServerSample(queued, payload.sample)
        if (queued.labelStatus === "confirmed" && adopted.labelStatus !== "confirmed") {
          const confirmResponse = await fetch(`/api/dataset/samples/${payload.sample.id}/confirm`, {
            method: "POST",
            credentials: "same-origin",
            headers: { Accept: "application/json" },
          })
          const confirmPayload = await confirmResponse.json().catch(() => ({})) as { sample?: ServerDatasetSample; error?: string }
          if (!confirmResponse.ok || !confirmPayload.sample) {
            throw new Error(typeof confirmPayload.error === "string" ? confirmPayload.error : "Confirmation impossible.")
          }
          adopted = adoptServerSample(queued, confirmPayload.sample)
        }
        await saveDatasetSample(adopted)
        synced += 1
      } catch (caught) {
        if (isOffline()) {
          await saveDatasetSample({ ...queued, status: "pending", error: null })
          return { sessionsSynced, synced, updates, failed, offline: true }
        }
        await saveDatasetSample({ ...queued, status: "error", error: messageFrom(caught, "Envoi de l’échantillon impossible.") })
        failed += 1
      }
      continue
    }

    if (!queued.needsSync) continue
    await saveDatasetSample({ ...queued, status: "syncing", error: null })
    try {
      const response = await fetch(`/api/dataset/samples/${queued.serverId}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(datasetPatchPayload(queued)),
      })
      const payload = await response.json().catch(() => ({})) as { sample?: ServerDatasetSample; error?: string }
      if (response.status === 401) {
        await saveDatasetSample({ ...queued, status: "error", error: "Session expirée : reconnecte-toi pour envoyer." })
        failed += 1
        stop = true
        break
      }
      if (!response.ok || !payload.sample) {
        throw new Error(typeof payload.error === "string" ? payload.error : "Mise à jour impossible.")
      }
      await saveDatasetSample(adoptServerSample(queued, payload.sample))
      updates += 1
    } catch (caught) {
      if (isOffline()) {
        await saveDatasetSample({ ...queued, status: "pending", error: null })
        return { sessionsSynced, synced, updates, failed, offline: true }
      }
      await saveDatasetSample({ ...queued, status: "error", error: messageFrom(caught, "Mise à jour impossible.") })
      failed += 1
    }
  }

  // Clôture différée des sessions dont la création vient d'aboutir.
  if (!stop) {
    const updatedSessions = await loadDatasetSessions()
    for (const session of updatedSessions) {
      if (!session.endedAt || session.serverId == null || session.status === "synced" && !pendingSessions.some((entry) => entry.localId === session.localId && entry.serverId == null)) continue
      try {
        const response = await fetch(`/api/dataset/sessions/${session.serverId}/close`, {
          method: "PATCH",
          credentials: "same-origin",
          headers: { Accept: "application/json" },
        })
        if (response.ok) await saveDatasetSession({ ...session, status: "synced", error: null })
      } catch {
        if (isOffline()) return { sessionsSynced, synced, updates, failed, offline: true }
      }
    }
  }

  return { sessionsSynced, synced, updates, failed, offline: false }
}

export function pendingDatasetCount(samples: DatasetSampleRecord[]): number {
  return samples.filter((sample) => (
    !sample.deleted
    && (sample.status === "pending" || sample.status === "syncing" || sample.status === "error" || sample.needsSync)
  )).length + samples.filter((sample) => sample.deleted).length
}
