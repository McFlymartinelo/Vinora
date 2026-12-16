/**
 * File d'attente locale de la collecte dataset (IndexedDB, avec repli mémoire
 * pour les tests et le mode privé). Les photos (Blob) sont conservées avec
 * l'échantillon jusqu'à la synchronisation.
 */
import type { DatasetSampleRecord, DatasetSessionRecord } from "./dataset-model"

const DB_NAME = "vinora-dataset"
const DB_VERSION = 1
const SESSIONS_STORE = "sessions"
const SAMPLES_STORE = "samples"

const fallbackSessions = new Map<string, DatasetSessionRecord>()
const fallbackSamples = new Map<string, DatasetSampleRecord>()

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined"
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        db.createObjectStore(SESSIONS_STORE, { keyPath: "localId" })
      }
      if (!db.objectStoreNames.contains(SAMPLES_STORE)) {
        db.createObjectStore(SAMPLES_STORE, { keyPath: "id" })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("IndexedDB indisponible."))
  })
}

async function runRequest<T>(
  storeName: string,
  mode: IDBTransactionMode,
  execute: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(storeName, mode)
      const request = execute(transaction.objectStore(storeName))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error("Accès à la file dataset impossible."))
      transaction.oncomplete = () => db.close()
      transaction.onerror = () => db.close()
      transaction.onabort = () => db.close()
    })
  } catch (error) {
    db.close()
    throw error
  }
}

function sortSessions(sessions: DatasetSessionRecord[]): DatasetSessionRecord[] {
  return sessions.sort((left, right) => right.startedAt.localeCompare(left.startedAt) || left.localId.localeCompare(right.localId))
}

function sortSamples(samples: DatasetSampleRecord[]): DatasetSampleRecord[] {
  return samples.sort((left, right) => right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id))
}

export async function loadDatasetSessions(): Promise<DatasetSessionRecord[]> {
  if (!hasIndexedDb()) return sortSessions([...fallbackSessions.values()])
  try {
    const sessions = await runRequest(SESSIONS_STORE, "readonly", (store) => store.getAll() as IDBRequest<DatasetSessionRecord[]>)
    fallbackSessions.clear()
    for (const session of sessions) fallbackSessions.set(session.localId, session)
    return sortSessions(sessions)
  } catch {
    return sortSessions([...fallbackSessions.values()])
  }
}

export async function saveDatasetSession(session: DatasetSessionRecord): Promise<void> {
  fallbackSessions.set(session.localId, session)
  if (!hasIndexedDb()) return
  try {
    await runRequest(SESSIONS_STORE, "readwrite", (store) => store.put(session))
  } catch {
    // Le stockage mémoire reste la source de secours pour cette session.
  }
}

export async function loadDatasetSamples(): Promise<DatasetSampleRecord[]> {
  if (!hasIndexedDb()) return sortSamples([...fallbackSamples.values()])
  try {
    const samples = await runRequest(SAMPLES_STORE, "readonly", (store) => store.getAll() as IDBRequest<DatasetSampleRecord[]>)
    fallbackSamples.clear()
    for (const sample of samples) fallbackSamples.set(sample.id, sample)
    return sortSamples(samples)
  } catch {
    return sortSamples([...fallbackSamples.values()])
  }
}

export async function saveDatasetSample(sample: DatasetSampleRecord): Promise<void> {
  fallbackSamples.set(sample.id, sample)
  if (!hasIndexedDb()) return
  try {
    await runRequest(SAMPLES_STORE, "readwrite", (store) => store.put(sample))
  } catch {
    // Le stockage mémoire reste la source de secours pour cette session.
  }
}

export async function deleteDatasetSampleRecord(id: string): Promise<void> {
  fallbackSamples.delete(id)
  if (!hasIndexedDb()) return
  try {
    await runRequest(SAMPLES_STORE, "readwrite", (store) => store.delete(id))
  } catch {
    // déjà retiré de la carte mémoire
  }
}
