import { useSyncExternalStore } from "react"

/**
 * Même seuil que `src/vinora-tablet.css`. La hauteur minimale écarte les
 * téléphones tenus à l’horizontale, larges mais trop bas pour deux colonnes.
 */
const TABLET_QUERY = "(min-width: 700px) and (min-height: 480px)"

function subscribe(onChange: () => void) {
  const media = window.matchMedia(TABLET_QUERY)
  media.addEventListener("change", onChange)
  return () => media.removeEventListener("change", onChange)
}

/** Vrai quand la place permet d’afficher la liste et la fiche côte à côte. */
export function useTabletLayout(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(TABLET_QUERY).matches, () => false)
}
