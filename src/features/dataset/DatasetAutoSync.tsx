import { useEffect } from "react"
import { syncDatasetQueue } from "./dataset-sync"

/** Synchronise la file dataset au retour du réseau et à la reprise de l'app. */
export function DatasetAutoSync() {
  useEffect(() => {
    let active = true
    const run = () => {
      if (active && typeof navigator !== "undefined" && navigator.onLine) {
        void syncDatasetQueue().catch(() => {})
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === "visible") run()
    }
    run()
    window.addEventListener("online", run)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      active = false
      window.removeEventListener("online", run)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [])
  return null
}
