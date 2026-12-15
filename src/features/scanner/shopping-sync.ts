/**
 * Envoie les références en attente à l'API. Chaque scan garde la même clé
 * d'idempotence entre deux tentatives : une coupure réseau après l'écriture
 * côté serveur ne crée donc pas de doublon lors de la reprise.
 */
import { announceInventoryChanged } from "../../shared/app-events"
import { idempotencyKey, toBottlePayload, type ShoppingScan } from "./shopping-model"
import { loadScans, saveScan } from "./shopping-store"

export interface SyncResult {
  synced: number
  existing: number
  failed: number
  offline: boolean
}

let inFlight: Promise<SyncResult> | null = null

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false
}

function messageFrom(caught: unknown, fallback: string): string {
  if (caught instanceof Error && caught.message) return caught.message.slice(0, 240)
  return fallback
}

export function syncShoppingScans(): Promise<SyncResult> {
  if (inFlight) return inFlight
  inFlight = run().finally(() => { inFlight = null })
  return inFlight
}

async function run(): Promise<SyncResult> {
  const scans = await loadScans()
  // Une session interrompue pendant l'envoi reprend avec un état propre.
  const stale = scans.filter((scan) => scan.status === "syncing")
  for (const scan of stale) await saveScan({ ...scan, status: "pending" })
  const pending = [...stale, ...scans.filter((scan) => scan.status === "pending" || scan.status === "error")]
  if (pending.length === 0) return { synced: 0, existing: 0, failed: 0, offline: false }
  if (isOffline()) return { synced: 0, existing: 0, failed: 0, offline: true }

  let synced = 0
  let existing = 0
  let failed = 0

  for (const scan of pending) {
    await saveScan({ ...scan, status: "syncing", error: null })
    try {
      const response = await fetch("/api/bottles", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey(scan),
        },
        body: JSON.stringify(toBottlePayload(scan)),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 409 && (payload as { code?: unknown }).code === "duplicate_ean") {
        await saveScan({ ...scan, status: "existing", note: "Déjà référencée dans ta cave.", error: null })
        existing += 1
        continue
      }
      if (response.status === 401) {
        await saveScan({ ...scan, status: "error", error: "Session expirée : reconnecte-toi pour enregistrer." })
        failed += 1
        break
      }
      if (!response.ok) {
        throw new Error(typeof payload.error === "string" ? payload.error : "Enregistrement impossible.")
      }
      const wineId = Number((payload as { id?: unknown }).id)
      await saveScan({ ...scan, status: "done", wineId: Number.isFinite(wineId) ? wineId : undefined, error: null })
      synced += 1
    } catch (caught) {
      if (isOffline()) {
        await saveScan({ ...scan, status: "pending", error: null })
        return { synced, existing, failed, offline: true }
      }
      await saveScan({ ...scan, status: "error", error: messageFrom(caught, "Enregistrement impossible.") })
      failed += 1
    }
  }

  if (synced > 0) announceInventoryChanged()
  return { synced, existing, failed, offline: false }
}

export function pendingCount(scans: ShoppingScan[]): number {
  return scans.filter((scan) => scan.status === "pending" || scan.status === "syncing" || scan.status === "error").length
}
