import { useEffect, useRef } from "react"
import { createBackStack } from "./back-stack"

/** Ordre de superposition : un onglet, un sous-écran, une fiche, un panneau, un badge fêté. */
export const BACK_LEVEL = { tab: 0, view: 1, detail: 2, sheet: 3, celebration: 4 } as const

const DEPTH_KEY = "vinoraDepth"

const stack = createBackStack({
  depth: () => Number(window.history.state?.[DEPTH_KEY] ?? 0),
  push: (depth) => window.history.pushState({ [DEPTH_KEY]: depth }, ""),
  go: (delta) => window.history.go(delta),
  // Laisse React fermer ou ouvrir les écrans avant de comparer les profondeurs.
  defer: (task) => { window.setTimeout(task, 0) },
})

window.addEventListener("popstate", stack.onPop)
// Après un rechargement, l'app repart de l'accueil : on aligne l'historique.
stack.schedule()

/** Tant que `active` est vrai, le Retour du navigateur appelle `onBack`. */
export function useBackLayer(active: boolean, level: number, onBack: () => void) {
  const onBackRef = useRef(onBack)

  useEffect(() => {
    onBackRef.current = onBack
  })

  useEffect(() => {
    if (!active) return
    return stack.open({ level, close: () => onBackRef.current() })
  }, [active, level])
}
