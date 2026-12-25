import { useEffect, useRef, useState, type FormEvent } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Input, Select, Textarea } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { announceInventoryChanged } from "../../shared/app-events"
import { playSound } from "../../shared/sounds"
import { useOnboarding } from "../onboarding/OnboardingProvider"

export interface PhotoAsset {
  id: number
  mimeType: string
  width: number
  height: number
}

export interface BottleFormValue {
  id: number
  name: string
  domaine: string | null
  producer: string | null
  appellation: string | null
  region: string | null
  country: string | null
  color: "red" | "white" | "rose" | "orange" | "other"
  wineType: "still" | "sparkling" | "champagne" | "fortified" | "sweet" | "other"
  vintageYear: number | null
  barcodeEan: string | null
  drinkFromYear: number
  drinkToYear: number
  personalNotes: string | null
  labelAssetId: number | null
  labelPhotoUrl?: string | null
  catalogId?: number | null
  peakStartYear?: number | null
  peakEndYear?: number | null
  servingTempC?: number | null
  decantingMinutes?: number | null
  foodPairings?: string[] | null
  sommelierNote?: string | null
  alcoholByVolume?: number | null
  grapes: Array<{ name: string }>
  purchaseHistory?: Array<{ id: number; unitPriceCents: number | null }>
}

interface LocationOption {
  id: number
  name: string
  parentId: number | null
}

export type BottleDraft = Partial<Omit<BottleFormValue, "id" | "grapes">> & {
  grapes?: Array<string | { name: string }>
}

export function BottleFormSheet({
  open,
  onClose,
  onSaved,
  locations,
  initial,
  draft,
  draftLabelFile,
}: {
  open: boolean
  onClose: () => void
  onSaved: (id: number) => void
  locations: LocationOption[]
  initial?: BottleFormValue | null
  draft?: BottleDraft
  draftLabelFile?: File | null
}) {
  const onboarding = useOnboarding()
  // Étape 3 du tutoriel : tant qu'aucune bouteille n'est en stock, on guide vers quantité + étagère.
  const guidePlacement = onboarding.active && onboarding.state?.steps.placed === false
  const [saving, setSaving] = useState(false)
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [photoAsset, setPhotoAsset] = useState<PhotoAsset | null>(initial?.labelAssetId ? { id: initial.labelAssetId, mimeType: "image/webp", width: 0, height: 0 } : null)
  const [photoIndexed, setPhotoIndexed] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const autoUploadedFileRef = useRef<File | null>(null)
  const { notify } = useNotify()

  async function uploadPhoto(file: File) {
    setUploadingPhoto(true)
    setError(null)
    try {
      const form = new FormData()
      form.set("photo", file)
      const response = await fetch("/api/media", { method: "POST", credentials: "same-origin", body: form })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Impossible d’enregistrer la photo.")
      setPhotoAsset(result.asset as PhotoAsset)
      setPhotoIndexed(typeof result.visualIndexed === "boolean" ? result.visualIndexed : null)
      notify({
        message: result.visualIndexed === false
          ? "Étiquette enregistrée (indexation visuelle indisponible)."
          : "Étiquette enregistrée et ajoutée à l’index visuel.",
        tone: "success",
      })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible d’enregistrer la photo.")
    } finally {
      setUploadingPhoto(false)
    }
  }

  // La photo recadrée par le scanner est rattachée automatiquement à la
  // nouvelle référence : elle est uploadée puis indexée pour la recherche
  // visuelle dès l'enregistrement.
  useEffect(() => {
    if (!open || initial || !draftLabelFile) return
    if (autoUploadedFileRef.current === draftLabelFile) return
    autoUploadedFileRef.current = draftLabelFile
    void uploadPhoto(draftLabelFile)
  }, [open, initial, draftLabelFile])

  const date = new Date()
  const today = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || uploadingPhoto) return
    setError(null)
    setSaving(true)
    const form = new FormData(event.currentTarget)
    const quantity = integer(form.get("quantity"), 0)
    const priceValue = String(form.get("unitPrice") ?? "").trim()
    const unitPriceCents = priceValue ? euroToCents(priceValue) : null
    const vintageYear = optionalInteger(form, "vintageYear")
    const drinkFromYear = integer(form.get("drinkFromYear"), Number.NaN)
    const drinkToYear = integer(form.get("drinkToYear"), Number.NaN)
    const peakStartYear = nullableInteger(form, "peakStartYear")
    const peakEndYear = nullableInteger(form, "peakEndYear")
    const servingTempC = nullableInteger(form, "servingTempC")
    const decantingMinutes = nullableInteger(form, "decantingMinutes")
    const alcoholText = text(form, "alcoholByVolume").replace(",", ".")
    const alcoholByVolume = alcoholText ? Number(alcoholText) : null

    if (!Number.isSafeInteger(quantity) || quantity < 0) {
      setError("La quantité doit être un nombre entier positif ou nul.")
      setSaving(false)
      return
    }
    if (Number.isNaN(vintageYear) || !Number.isSafeInteger(drinkFromYear) || !Number.isSafeInteger(drinkToYear) || drinkFromYear < 1800 || drinkFromYear > 2200 || drinkToYear < 1800 || drinkToYear > 2200 || drinkFromYear > drinkToYear) {
      setError("Vérifie le millésime et les années de garde.")
      setSaving(false)
      return
    }
    if (
      Number.isNaN(peakStartYear) || Number.isNaN(peakEndYear) || Number.isNaN(servingTempC)
      || Number.isNaN(decantingMinutes) || (peakStartYear != null && (peakStartYear < 1800 || peakStartYear > 2200))
      || (peakEndYear != null && (peakEndYear < 1800 || peakEndYear > 2200))
      || (peakStartYear != null && peakEndYear != null && peakStartYear > peakEndYear)
      || (servingTempC != null && (servingTempC < 0 || servingTempC > 30))
      || (decantingMinutes != null && (decantingMinutes < 0 || decantingMinutes > 240))
      || (alcoholByVolume != null && (!Number.isFinite(alcoholByVolume) || alcoholByVolume < 0 || alcoholByVolume > 30))
    ) {
      setError("Vérifie les années d’apogée, la température de service, le carafage et le degré alcoolique.")
      setSaving(false)
      return
    }
    if (priceValue && unitPriceCents == null) {
      setError("Le prix doit avoir au maximum deux décimales et ne pas dépasser 1 000 000 €.")
      setSaving(false)
      return
    }

    const payload: Record<string, unknown> = {
      name: text(form, "name"),
      domaine: nullableText(form, "domaine"),
      producer: nullableText(form, "producer"),
      appellation: nullableText(form, "appellation"),
      region: nullableText(form, "region"),
      country: nullableText(form, "country"),
      color: text(form, "color"),
      wineType: text(form, "wineType"),
      vintageYear,
      barcodeEan: nullableText(form, "barcodeEan"),
      drinkFromYear,
      drinkToYear,
      personalNotes: nullableText(form, "personalNotes"),
      labelAssetId: photoAsset?.id ?? null,
      catalogId: initial?.catalogId ?? draft?.catalogId ?? null,
      peakStartYear,
      peakEndYear,
      servingTempC,
      decantingMinutes,
      foodPairings: String(form.get("foodPairings") ?? "").split(",").map((item) => item.trim()).filter(Boolean),
      sommelierNote: nullableText(form, "sommelierNote"),
      alcoholByVolume,
      grapes: String(form.get("grapes") ?? "").split(",").map((grape) => grape.trim()).filter(Boolean),
    }

    if (initial && form.has("unitPrice")) {
      payload.unitPriceCents = unitPriceCents
    }

    if (!initial && quantity > 0) {
      const locationId = optionalInteger(form, "locationId")
      const purchasedOn = text(form, "purchasedOn")
      if (!locationId) {
        setError("Choisis un emplacement ou ajoute d’abord un emplacement à ta cave.")
        setSaving(false)
        return
      }
      payload.openingPurchase = {
        purchasedOn,
        supplier: nullableText(form, "supplier"),
        quantity,
        unitPriceCents,
        locationId,
      }
    }

    try {
      const endpoint = initial ? `/api/bottles/${initial.id}` : "/api/bottles"
      const response = await fetch(endpoint, {
        method: initial ? "PUT" : "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Impossible d’enregistrer la référence.")
      const bottleId = initial ? initial.id : Number(result.id)
      if (payload.openingPurchase) playSound("shelf")
      announceInventoryChanged()
      notify({ message: initial ? "Référence mise à jour." : "Référence ajoutée à la cave.", tone: "success" })
      onSaved(bottleId)
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible d’enregistrer la référence.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={initial ? "Modifier la référence" : "Ajouter un vin"}
      description={initial ? "Les quantités et les dégustations restent inchangées." : "Les informations pourront être complétées ensuite."}
      className="vinora-form-sheet"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button type="submit" form="bottle-form" loading={saving} disabled={uploadingPhoto}>
            {initial ? "Enregistrer" : "Ajouter"}
          </Button>
        </>
      )}
    >
      <form id="bottle-form" className="vinora-form" onSubmit={(event) => void submit(event)}>
        <Input name="name" label="Nom du vin" defaultValue={initial?.name ?? draft?.name ?? ""} required maxLength={180} autoFocus />
        <div className="vinora-form__two-columns">
          <Input name="domaine" label="Domaine" defaultValue={initial?.domaine ?? draft?.domaine ?? ""} maxLength={180} />
          <Input name="producer" label="Producteur" defaultValue={initial?.producer ?? draft?.producer ?? ""} maxLength={180} />
        </div>
        <div className="vinora-form__two-columns">
          <Input name="appellation" label="Appellation" defaultValue={initial?.appellation ?? draft?.appellation ?? ""} maxLength={180} />
          <Input name="region" label="Région" defaultValue={initial?.region ?? draft?.region ?? ""} maxLength={120} />
        </div>
        <div className="vinora-form__two-columns">
          <Input name="country" label="Pays" defaultValue={initial?.country ?? draft?.country ?? ""} maxLength={100} />
          <Input name="vintageYear" label="Millésime" type="number" min={1800} max={2200} defaultValue={initial?.vintageYear ?? draft?.vintageYear ?? ""} />
        </div>
        <div className="vinora-form__two-columns">
          <Select name="color" label="Couleur" defaultValue={initial?.color ?? draft?.color ?? ""}>
            <option value="" disabled>Choisir la couleur</option>
            <option value="red">Rouge</option>
            <option value="white">Blanc</option>
            <option value="rose">Rosé</option>
            <option value="orange">Orange</option>
            <option value="other">Autre</option>
          </Select>
          <Select name="wineType" label="Type" defaultValue={initial?.wineType ?? draft?.wineType ?? ""}>
            <option value="" disabled>Choisir le type</option>
            <option value="still">Tranquille</option>
            <option value="sparkling">Effervescent</option>
            <option value="champagne">Champagne</option>
            <option value="fortified">Muté</option>
            <option value="sweet">Doux</option>
            <option value="other">Autre</option>
          </Select>
        </div>
        <Input name="barcodeEan" label="Code-barres EAN" inputMode="numeric" defaultValue={initial?.barcodeEan ?? draft?.barcodeEan ?? ""} maxLength={14} />
        <Input name="grapes" label="Cépages" hint="Sépare les cépages par une virgule." defaultValue={initial?.grapes.map((grape) => grape.name).join(", ") ?? draft?.grapes?.map((grape) => typeof grape === "string" ? grape : grape.name).join(", ") ?? ""} />
        <div className="vinora-form__two-columns">
          <Input name="drinkFromYear" label="À boire à partir de" type="number" min={1800} max={2200} defaultValue={initial?.drinkFromYear ?? draft?.drinkFromYear ?? ""} required />
          <Input name="drinkToYear" label="À boire jusqu’à" type="number" min={1800} max={2200} defaultValue={initial?.drinkToYear ?? draft?.drinkToYear ?? ""} required />
        </div>
        <fieldset className="vinora-form__fieldset">
          <legend>Apogée et service (issus de l’enrichissement)</legend>
          <div className="vinora-form__two-columns">
            <Input name="peakStartYear" label="Début d’apogée" type="number" min={1800} max={2200} defaultValue={initial?.peakStartYear ?? draft?.peakStartYear ?? ""} />
            <Input name="peakEndYear" label="Fin d’apogée" type="number" min={1800} max={2200} defaultValue={initial?.peakEndYear ?? draft?.peakEndYear ?? ""} />
          </div>
          <div className="vinora-form__two-columns">
            <Input name="servingTempC" label="Température de service (°C)" type="number" min={0} max={30} defaultValue={initial?.servingTempC ?? draft?.servingTempC ?? ""} />
            <Input name="decantingMinutes" label="Carafage (minutes)" type="number" min={0} max={240} defaultValue={initial?.decantingMinutes ?? draft?.decantingMinutes ?? ""} />
          </div>
          <div className="vinora-form__two-columns">
            <Input name="foodPairings" label="Accords mets-vins" hint="Sépare par une virgule." defaultValue={(initial?.foodPairings ?? draft?.foodPairings ?? []).join(", ")} />
            <Input name="alcoholByVolume" label="Degré alcoolique (% vol)" inputMode="decimal" defaultValue={initial?.alcoholByVolume ?? draft?.alcoholByVolume ?? ""} />
          </div>
          <Textarea name="sommelierNote" label="Conseil du sommelier" defaultValue={initial?.sommelierNote ?? draft?.sommelierNote ?? ""} maxLength={1000} rows={2} />
        </fieldset>
        <Textarea name="personalNotes" label="Notes personnelles" defaultValue={initial?.personalNotes ?? draft?.personalNotes ?? ""} maxLength={4000} rows={3} />

        {initial ? (
          <fieldset className="vinora-form__fieldset">
            <legend>Prix d’achat</legend>
            {initial.purchaseHistory?.length ? (
              <>
                <Input
                  name="unitPrice"
                  label="Prix unitaire du dernier achat (€)"
                  inputMode="decimal"
                  placeholder="Ex. 18,50"
                  defaultValue={centsToInput(initial.purchaseHistory[0]?.unitPriceCents ?? null)}
                />
                <p className="aura-hint">Corrige le prix du dernier achat de cette référence. Les quantités et les dégustations restent inchangées.</p>
              </>
            ) : (
              <p className="aura-hint">Aucun achat enregistré pour cette référence. Ajoute un achat depuis sa fiche pour renseigner un prix.</p>
            )}
          </fieldset>
        ) : null}

        <fieldset className="vinora-form__fieldset">
          <legend>Photo de l’étiquette (facultatif)</legend>
          <label className="aura-label" htmlFor="label-photo">Importer depuis la galerie ou l’appareil photo</label>
          <input
            id="label-photo"
            className="vinora-file-input"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            disabled={uploadingPhoto}
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void uploadPhoto(file)
            }}
          />
          {uploadingPhoto ? <p className="aura-hint" role="status">Traitement de la photo…</p> : null}
          {photoAsset ? (
            <>
              <div className="vinora-form__photo-preview">
                <img src={`/api/media/${photoAsset.id}`} alt="Aperçu de l’étiquette importée" loading="lazy" />
                <Button variant="ghost" size="sm" onClick={() => { setPhotoAsset(null); setPhotoIndexed(null) }}>Retirer la photo</Button>
              </div>
              {photoIndexed === true ? <p className="aura-hint" role="status">Étiquette indexée pour la recherche visuelle.</p> : null}
              {photoIndexed === false ? <p className="aura-hint" role="status">Photo enregistrée, mais non indexée (recherche visuelle indisponible).</p> : null}
            </>
          ) : null}
        </fieldset>

        {!initial ? (
          <fieldset className={guidePlacement ? "vinora-form__fieldset vinora-guide-target" : "vinora-form__fieldset"}>
            <legend>Premier achat (facultatif)</legend>
            {guidePlacement ? (
              <div className="vinora-guide-callout" role="note">
                <span className="aura-eyebrow">Étape 3 · Premiers pas</span>
                <strong>Rangez-la sur une étagère</strong>
                <p>Indiquez combien de bouteilles vous avez et choisissez l’étagère créée à l’étape 1 : c’est ce qui crée votre stock.</p>
              </div>
            ) : null}
            <p className="aura-hint">Ajoute une quantité uniquement si tu as déjà acheté ce vin.</p>
            <div className="vinora-form__two-columns">
              <Input name="quantity" label="Quantité" type="number" min={0} max={10000} defaultValue={0} />
              <Input name="unitPrice" label="Prix unitaire (€)" inputMode="decimal" placeholder="Ex. 18,50" />
            </div>
            <div className="vinora-form__two-columns vinora-form__two-columns--date">
              <Input name="purchasedOn" label="Date d’achat" type="date" defaultValue={today} />
              <Select name="locationId" label="Emplacement" defaultValue="">
                <option value="">Choisir</option>
                {locations.map((location) => <option value={location.id} key={location.id}>{location.name}</option>)}
              </Select>
            </div>
            <Input name="supplier" label="Fournisseur" maxLength={180} />
            {locations.length === 0 ? <p className="aura-hint">Crée d’abord un emplacement pour enregistrer du stock.</p> : null}
          </fieldset>
        ) : null}

        {error ? <p role="alert" className="aura-error-text">{error}</p> : null}
      </form>
    </Sheet>
  )
}

function text(form: FormData, key: string) {
  return String(form.get(key) ?? "").trim()
}

function nullableText(form: FormData, key: string) {
  return text(form, key) || null
}

function integer(value: FormDataEntryValue | null, fallback: number) {
  const raw = String(value ?? "").trim()
  if (!raw) return fallback
  const parsed = Number(raw)
  return Number.isSafeInteger(parsed) ? parsed : Number.NaN
}

function optionalInteger(form: FormData, key: string) {
  const raw = text(form, key)
  if (!raw) return null
  const parsed = Number(raw)
  return Number.isSafeInteger(parsed) ? parsed : Number.NaN
}

function nullableInteger(form: FormData, key: string): number | null {
  const raw = text(form, key)
  if (!raw) return null
  const parsed = Number(raw)
  return Number.isSafeInteger(parsed) ? parsed : Number.NaN
}

function centsToInput(cents: number | null) {
  return cents == null ? "" : (cents / 100).toFixed(2).replace(".", ",")
}

function euroToCents(value: string) {
  const normalized = value.replace(",", ".")
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null
  const [euros, cents = ""] = normalized.split(".")
  const amount = Number(euros) * 100 + Number(cents.padEnd(2, "0"))
  return Number.isSafeInteger(amount) && amount <= 100_000_000 ? amount : null
}
