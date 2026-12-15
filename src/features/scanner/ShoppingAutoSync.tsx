import { useEffect } from "react"
import { syncShoppingScans } from "./shopping-sync"

/**
 * Vide la file d'attente des courses dès que l'application redevient active
 * avec du réseau, même si l'utilisateur n'est plus sur l'onglet Scanner.
 */
export function ShoppingAutoSync() {
  useEffect(() => {
    let active = true
    const run = () => {
      if (active && typeof navigator !== "undefined" && navigator.onLine) {
        void syncShoppingScans().catch(() => {})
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
