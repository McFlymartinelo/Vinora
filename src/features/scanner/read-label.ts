/**
 * Lecture d'étiquette déléguée au serveur : le navigateur envoie seulement la
 * photo. Tesseract s'exécute côté serveur, ce qui évite les blocages d'initia-
 * lisation WASM observés sur mobile. Le texte renvoyé reste une suggestion.
 */

export interface LabelReading {
  name: string | null
  vintageYear: number | null
  text: string
  suggestions: string[]
}

export async function readWineLabel(
  file: File,
  onProgress?: (message: string) => void,
): Promise<LabelReading> {
  if (file.size > 12_000_000) throw new Error("Image trop volumineuse (12 Mo maximum).")

  onProgress?.("Envoi de la photo…")
  const form = new FormData()
  form.set("photo", file)
  const response = await fetch("/api/catalog/label-reading", {
    method: "POST",
    credentials: "same-origin",
    body: form,
  })
  onProgress?.("Lecture de l’étiquette sur le serveur…")
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : "Lecture de l’étiquette impossible.")
  }
  return payload as LabelReading
}
