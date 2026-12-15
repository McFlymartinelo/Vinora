/**
 * File d'attente locale des scans de courses. IndexedDB conserve les sessions
 * entre deux visites ; un stockage en mémoire prend le relais si le navigateur
 * ne l'expose pas (tests, mode privé).
 */
import type { ShoppingScan } from "./shopping-model"

const DB_NAME = "vinora-shopping"
const STORE_NAME = "scans"
const DB_VERSION = 1

const fallback = new Map<string, ShoppingScan>()

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined"
}

function remember(scans: ShoppingScan[]): void {
  fallback.clear()
  for (const scan of scans) fallback.set(scan.id, scan)
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("IndexedDB indisponible."))
  })
}

async function runRequest<T>(
  mode: IDBTransactionMode,
  execute: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, mode)
      const request = execute(transaction.objectStore(STORE_NAME))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error("Accès à la file d'attente impossible."))
      transaction.oncomplete = () => db.close()
      transaction.onerror = () => db.close()
      transaction.onabort = () => db.close()
    })
  } catch (error) {
    db.close()
    throw error
  }
}

function sorted(scans: ShoppingScan[]): ShoppingScan[] {
  return scans.sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
}

export async function loadScans(): Promise<ShoppingScan[]> {
  if (!hasIndexedDb()) return sorted([...fallback.values()])
  try {
    const scans = await runRequest("readonly", (store) => store.getAll() as IDBRequest<ShoppingScan[]>)
    remember(scans)
    return sorted(scans)
  } catch {
    return sorted([...fallback.values()])
  }
}

export async function persistScans(scans: ShoppingScan[]): Promise<void> {
  remember(scans)
  if (!hasIndexedDb()) return
  try {
    await runRequest("readwrite", (store) => {
      store.clear()
      for (const scan of scans) store.put(scan)
      return store.count()
    })
  } catch {
    // Le stockage mémoire reste la source de secours pour cette session.
  }
}

export async function saveScan(scan: ShoppingScan): Promise<void> {
  const scans = await loadScans()
  const index = scans.findIndex((item) => item.id === scan.id)
  const next = index < 0 ? [...scans, scan] : scans.map((item, position) => position === index ? scan : item)
  await persistScans(next)
}

export async function deleteScan(id: string): Promise<void> {
  const scans = await loadScans()
  await persistScans(scans.filter((scan) => scan.id !== id))
}
