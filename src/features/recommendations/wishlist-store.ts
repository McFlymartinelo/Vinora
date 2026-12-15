/**
 * Liste d'envies locale : les vins à découvrir sont enregistrés sur l'appareil,
 * jamais dans la cave et jamais envoyés au serveur.
 */
const STORAGE_KEY = "vinora-pairing-wishlist"

export function loadWishlist(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const values: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(values) ? values.filter((value): value is string => typeof value === "string") : []
  } catch {
    return []
  }
}

export function saveWishlist(names: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(names))
  } catch {
    // Navigation privée ou stockage saturé : la liste reste en mémoire.
  }
}
