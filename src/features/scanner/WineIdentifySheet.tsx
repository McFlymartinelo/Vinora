import { useEffect, useState, type FormEvent } from "react"
import { Button, Input, Select } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"

export interface WineIdentificationDraft {
  barcode?: string | null
  winery: string
  name: string
  appellation: string
  region: string
  country: string
  color: string
  vintage: number | null
  alcoholByVolume: number | null
}

export interface IdentifiedWine {
  winery: string | null
  name: string | null
  appellation: string | null
  region?: string | null
  country?: string | null
  color?: string | null
  vintage: number | null
  alcoholByVolume: number | null
}

export interface EnrichedWineCatalog {
  id: number
  name: string
  winery: string
  appellation: string
  region: string
  country: string
  color: "RED" | "WHITE" | "ROSE" | "SPARKLING" | "SWEET"
  vintage: number | null
  grapes: string[]
  drinkFromYear: number
  peakStartYear: number
  peakEndYear: number
  drinkUntilYear: number
  servingTempC: number
  decantingMinutes: number
  foodPairings: string[]
  sommelierNote: string
  alcoholByVolume: number | null
  wineType?: string | null
}

export interface IdentifyResponse {
  identified: IdentifiedWine
  catalog: EnrichedWineCatalog | null
  cached: boolean
  aiUsed: boolean
  fallback: boolean
  requiresManualReview: boolean
  warnings: string[]
}

const EMPTY_DRAFT: WineIdentificationDraft = {
  barcode: null,
  winery: "",
  name: "",
  appellation: "",
  region: "",
  country: "",
  color: "RED",
  vintage: null,
  alcoholByVolume: null,
}

export function WineIdentifySheet({
  open,
  initial,
  onClose,
  onEnriched,
  onManual,
}: {
  open: boolean
  initial: WineIdentificationDraft | null
  onClose: () => void
  onEnriched: (result: IdentifyResponse, confirmed: WineIdentificationDraft) => void
  onManual: (confirmed: WineIdentificationDraft) => void
}) {
  const [draft, setDraft] = useState<WineIdentificationDraft>(EMPTY_DRAFT)
  const [vintageText, setVintageText] = useState("")
  const [alcoholText, setAlcoholText] = useState("")
  const [purchaseDate, setPurchaseDate] = useState(() => localToday())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    const next = initial ?? EMPTY_DRAFT
    setDraft(next)
    setVintageText(next.vintage == null ? "" : String(next.vintage))
    setAlcoholText(next.alcoholByVolume == null ? "" : String(next.alcoholByVolume))
    setError(null)
    setBusy(false)
  }, [initial, open])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const name = draft.name.trim()
    if (!name) {
      setError("Le nom du vin est nécessaire pour lancer l’enrichissement.")
      return
    }
    let vintage: number | null = null
    if (vintageText.trim()) {
      const parsed = Number(vintageText.trim())
      if (!Number.isInteger(parsed) || parsed < 1800 || parsed > 2200) {
        setError("Le millésime doit être une année entre 1800 et 2200, ou vide pour un vin sans millésime.")
        return
      }
      vintage = parsed
    }
    const alcohol = alcoholText.trim() ? Number(alcoholText.trim().replace(",", ".")) : null
    if (alcohol != null && (!Number.isFinite(alcohol) || alcohol < 0 || alcohol > 30)) {
      setError("Le degré alcoolique doit être compris entre 0 et 30 % vol.")
      return
    }
    const confirmed: WineIdentificationDraft = {
      ...draft,
      winery: draft.winery.trim(),
      name,
      appellation: draft.appellation.trim(),
      region: draft.region.trim(),
      country: draft.country.trim(),
      vintage,
      alcoholByVolume: alcohol,
    }
    setBusy(true)
    setError(null)
    try {
      const response = await fetch("/api/wines/identify", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          barcode: confirmed.barcode || undefined,
          winery: confirmed.winery || undefined,
          name: confirmed.name,
          appellation: confirmed.appellation || undefined,
          region: confirmed.region || undefined,
          country: confirmed.country || undefined,
          color: confirmed.color,
          vintage: confirmed.vintage,
          alcoholByVolume: confirmed.alcoholByVolume,
          purchaseDate: purchaseDate || undefined,
        }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof payload.error === "string" ? payload.error : "L’enrichissement de la fiche a échoué.")
      }
      const result = payload as IdentifyResponse
      if (result.catalog) onEnriched(result, confirmed)
      else onManual(confirmed)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "L’enrichissement de la fiche a échoué. Tu peux continuer en saisie manuelle.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Vérifier l’identification"
      description="Corrige rapidement les informations lues, surtout le millésime, puis lance l’enrichissement œnologique."
      className="vinora-form-sheet"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Annuler</Button>
          <Button type="submit" form="wine-identify-form" loading={busy}>
            {busy ? "Enrichissement…" : "Enrichir la fiche"}
          </Button>
        </>
      )}
    >
      <form id="wine-identify-form" className="vinora-form" onSubmit={(event) => void submit(event)}>
        {draft.barcode ? (
          <Input label="Code-barres EAN" value={draft.barcode} readOnly />
        ) : null}
        <Input
          label="Nom du vin / cuvée"
          value={draft.name}
          onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
          maxLength={180}
          required
          autoFocus
        />
        <div className="vinora-form__two-columns">
          <Input
            label="Domaine / producteur"
            value={draft.winery}
            onChange={(event) => setDraft((current) => ({ ...current, winery: event.target.value }))}
            maxLength={180}
          />
          <Input
            label="Appellation"
            value={draft.appellation}
            onChange={(event) => setDraft((current) => ({ ...current, appellation: event.target.value }))}
            maxLength={180}
          />
        </div>
        <div className="vinora-identify__vintage">
          <Input
            label="Millésime"
            type="number"
            inputMode="numeric"
            min={1800}
            max={2200}
            value={vintageText}
            onChange={(event) => setVintageText(event.target.value)}
            placeholder="Ex. 2020 — laisser vide si sans millésime"
            hint="Souvent absent du code-barres EAN : vérifie-le avant l’enrichissement IA. Vide = Champagne BSA / vin sans millésime."
          />
        </div>
        <div className="vinora-form__two-columns">
          <Select
            label="Couleur"
            value={draft.color}
            onChange={(event) => setDraft((current) => ({ ...current, color: event.target.value }))}
          >
            <option value="RED">Rouge</option>
            <option value="WHITE">Blanc</option>
            <option value="ROSE">Rosé</option>
            <option value="SPARKLING">Effervescent / Champagne</option>
            <option value="SWEET">Doux / Liquoreux</option>
          </Select>
          <Input
            label="Degré alcoolique (% vol)"
            inputMode="decimal"
            value={alcoholText}
            onChange={(event) => setAlcoholText(event.target.value)}
            placeholder="Ex. 13.5"
          />
        </div>
        <div className="vinora-form__two-columns">
          <Input
            label="Région"
            value={draft.region}
            onChange={(event) => setDraft((current) => ({ ...current, region: event.target.value }))}
            maxLength={120}
          />
          <Input
            label="Pays"
            value={draft.country}
            onChange={(event) => setDraft((current) => ({ ...current, country: event.target.value }))}
            maxLength={100}
          />
        </div>
        <Input
          label="Date d’achat (pour les effervescents sans millésime)"
          type="date"
          value={purchaseDate}
          onChange={(event) => setPurchaseDate(event.target.value)}
        />
        {error ? <p role="alert" className="aura-error-text">{error}</p> : null}
      </form>
    </Sheet>
  )
}

export function legacyColorForCatalog(color: EnrichedWineCatalog["color"], name = "", appellation = ""): "red" | "white" | "rose" | "orange" | "other" {
  if (color === "RED") return "red"
  if (color === "ROSE") return "rose"
  if (color === "WHITE" || color === "SPARKLING" || color === "SWEET") return "white"
  return "other"
}

export function legacyWineTypeForCatalog(catalog: Pick<EnrichedWineCatalog, "color" | "name" | "appellation" | "wineType">): "still" | "sparkling" | "champagne" | "fortified" | "sweet" | "other" {
  const text = `${catalog.name} ${catalog.appellation}`.toLowerCase()
  if (catalog.wineType && ["still", "sparkling", "champagne", "fortified", "sweet", "other"].includes(catalog.wineType)) {
    return catalog.wineType as "still" | "sparkling" | "champagne" | "fortified" | "sweet" | "other"
  }
  if (catalog.color === "SPARKLING") return text.includes("champagne") ? "champagne" : "sparkling"
  if (catalog.color === "SWEET") return "sweet"
  return "still"
}

function localToday() {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}
