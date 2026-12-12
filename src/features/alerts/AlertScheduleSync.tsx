import { useEffect } from "react"
import { createPushClient } from "../../aura/notify/react"
import { buildAlertSchedule, type AlertSnapshot } from "./build-alert-schedule"

const pushClient = createPushClient({ apiBase: "/api", swUrl: "/sw.js" })

/** Syncs deterministic Vinora dates with Aura Notify; never requests permission. */
export function AlertScheduleSync() {
  useEffect(() => {
    let active = true
    let syncing = false

    const sync = async () => {
      if (!active || syncing || document.visibilityState === "hidden") return
      syncing = true
      try {
        const [alertsResponse, pushStatus] = await Promise.all([
          fetch("/api/alerts", { credentials: "same-origin", headers: { Accept: "application/json" } }),
          pushClient.status(),
        ])
        if (!alertsResponse.ok) return
        const snapshot = await alertsResponse.json() as AlertSnapshot
        const items = pushStatus.enabled && pushStatus.subscribed && pushStatus.vapidConfigured
          ? buildAlertSchedule(snapshot)
          : []
        await fetch("/api/notifications/schedule", {
          method: "POST",
          credentials: "same-origin",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ items }),
        })
      } catch {
        // Une synchronisation manquée sera réessayée au focus/retour en ligne.
      } finally {
        syncing = false
      }
    }

    const onVisible = () => {
      if (document.visibilityState === "visible") void sync()
    }
    const onDataChanged = () => void sync()
    void sync()
    window.addEventListener("focus", onVisible)
    window.addEventListener("online", onVisible)
    window.addEventListener("vinora:data-changed", onDataChanged)
    document.addEventListener("visibilitychange", onVisible)

    return () => {
      active = false
      window.removeEventListener("focus", onVisible)
      window.removeEventListener("online", onVisible)
      window.removeEventListener("vinora:data-changed", onDataChanged)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [])

  return null
}
