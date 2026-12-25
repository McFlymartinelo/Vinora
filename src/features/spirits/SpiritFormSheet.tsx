import { useEffect, useState, type FormEvent } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Input, Select, Switch, Textarea } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { announceInventoryChanged } from "../../shared/app-events"
import { playSound } from "../../shared/sounds"
import { SPIRIT_CATEGORIES, SPIRIT_CATEGORY_LABELS } from "../../../lib/spirits"
import { GiftGlyph } from "./GiftGlyph"
import type { SpiritDetail } from "./spirit-types"

export function SpiritFormSheet({
  open,
  onClose,
  onSaved,
  initial = null,
}: {
  open: boolean
  onClose: () => void
  onSaved: (id: number) => void
  initial?: SpiritDetail | null
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isGift, setIsGift] = useState(initial?.isGift ?? false)
  const { notify } = useNotify()

  useEffect(() => {
    if (!open) return
    setError(null)
    setIsGift(initial?.isGift ?? false)
  }, [open, initial])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setError(null)
    const form = new FormData(event.currentTarget)
    const name = text(form, "name")
    const category = text(form, "category")
    const volumeCl = integer(form.get("volumeCl"), 70)
    const bottledYear = nullableInteger(form, "bottledYear")
    const abvRaw = text(form, "abvTenths")
    const priceRaw = text(form, "price")
    const priceCents = priceRaw ? euroToCents(priceRaw) : null
    const aromas = [...new Set(String(form.get("aromas") ?? "").split(",").map((item) => item.trim()).filter(Boolean))]
    const initialSealedQuantity = integer(form.get("initialSealedQuantity"), 0)

    if (!name) {
      setError("Le nom du spiritueux est obligatoire.")
      return
    }
    if (!(SPIRIT_CATEGORIES as readonly string[]).includes(category)) {
      setError("Choisis une famille de spiritueux.")
      return
    }
    if (!Number.isSafeInteger(volumeCl) || volumeCl < 1 || volumeCl > 1000) {
      setError("La contenance doit être un nombre entier compris entre 1 et 1 000 cl.")
      return
    }
    if (Number.isNaN(bottledYear) || (bottledYear != null && (bottledYear < 1800 || bottledYear > 2200))) {
      setError("L’année d’embouteillage doit être comprise entre 1800 et 2200.")
      return
    }
    let abvTenths: number | null = null
    if (abvRaw) {
      if (!/^\d+(?:[.,]\d)?$/.test(abvRaw)) {
        setError("Le degré alcoolique doit être compris entre 1 et 100 % (une décimale maximum).")
        return
      }
      const value = Number(abvRaw.replace(",", "."))
      if (!Number.isFinite(value) || value < 1 || value > 100) {
        setError("Le degré alcoolique doit être compris entre 1 et 100 %.")
        return
      }
      abvTenths = Math.round(value * 10)
    }
    if (priceRaw && priceCents == null) {
      setError("Le prix doit avoir au maximum deux décimales et ne pas dépasser 1 000 000 €.")
      return
    }
    if (aromas.length > 16 || aromas.some((aroma) => aroma.length > 40)) {
      setError("Indique au maximum 16 arômes de 40 caractères chacun.")
      return
    }
    if (!initial && (!Number.isSafeInteger(initialSealedQuantity) || initialSealedQuantity < 0 || initialSealedQuantity > 10000)) {
      setError("Le stock initial doit être un nombre entier compris entre 0 et 10 000.")
      return
    }

    const payload: Record<string, unknown> = {
      name,
      category,
      spiritType: nullableText(form, "spiritType"),
      producer: nullableText(form, "producer"),
      region: nullableText(form, "region"),
      ageLabel: nullableText(form, "ageLabel"),
      abvTenths,
      volumeCl,
      cask: nullableText(form, "cask"),
      bottledYear,
      locationLabel: nullableText(form, "locationLabel"),
      priceCents,
      aromas,
      personalNotes: nullableText(form, "personalNotes"),
      isGift,
      giftFrom: isGift ? nullableText(form, "giftFrom") : null,
      giftOccasion: isGift ? nullableText(form, "giftOccasion") : null,
    }
    if (!initial) payload.initialSealedQuantity = initialSealedQuantity

    setSaving(true)
    try {
      const response = await fetch(initial ? `/api/spirits/${initial.id}` : "/api/spirits", {
        method: initial ? "PUT" : "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof result.error === "string" ? result.error : "Impossible d’enregistrer le spiritueux.")
      }
      const spiritId = initial ? initial.id : Number(result.id)
      if (!initial) playSound("shelf")
      announceInventoryChanged()
      notify({ message: initial ? "Spiritueux mis à jour." : "Spiritueux ajouté à votre bar.", tone: "success" })
      onSaved(spiritId)
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible d’enregistrer le spiritueux.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={initial ? "Modifier le spiritueux" : "Ajouter un spiritueux"}
      description={initial ? "Le stock et les dégustations restent inchangés." : "Tu pourras compléter la fiche et ajouter du stock ensuite."}
      className="vinora-form-sheet"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button type="submit" form="spirit-form" loading={saving}>{initial ? "Enregistrer" : "Ajouter"}</Button>
        </>
      )}
    >
      <form id="spirit-form" className="vinora-form" onSubmit={(event) => void submit(event)}>
        <Input name="name" label="Nom du spiritueux" defaultValue={initial?.name ?? ""} required maxLength={180} autoFocus />
        <div className="vinora-form__two-columns">
          <Select name="category" label="Famille" defaultValue={initial?.category ?? ""} required>
            <option value="" disabled>Choisir une famille</option>
            {SPIRIT_CATEGORIES.map((category) => (
              <option key={category} value={category}>{SPIRIT_CATEGORY_LABELS[category]}</option>
            ))}
          </Select>
          <Input name="spiritType" label="Type" placeholder="Single malt, VSOP…" defaultValue={initial?.spiritType ?? ""} maxLength={120} />
        </div>
        <div className="vinora-form__two-columns">
          <Input name="producer" label="Distillerie / maison" defaultValue={initial?.producer ?? ""} maxLength={180} />
          <Input name="region" label="Région / origine" placeholder="Islay, Écosse…" defaultValue={initial?.region ?? ""} maxLength={160} />
        </div>
        <div className="vinora-form__two-columns">
          <Input name="ageLabel" label="Âge" placeholder="12 ans, VSOP…" defaultValue={initial?.ageLabel ?? ""} maxLength={60} />
          <Input name="abvTenths" label="Degré alcoolique (% vol)" inputMode="decimal" placeholder="Ex. 43 ou 46,3" defaultValue={abvToInput(initial?.abvTenths ?? null)} />
        </div>
        <div className="vinora-form__two-columns">
          <Input name="volumeCl" label="Contenance (cl)" type="number" min={1} max={1000} step={1} defaultValue={initial?.volumeCl ?? 70} required />
          <Input name="bottledYear" label="Année d’embouteillage" type="number" min={1800} max={2200} defaultValue={initial?.bottledYear ?? ""} />
        </div>
        <Input name="cask" label="Fût / finition" placeholder="Ex-bourbon, fût de xérès…" defaultValue={initial?.cask ?? ""} maxLength={160} />
        <div className="vinora-form__two-columns">
          <Input name="locationLabel" label="Emplacement" placeholder="Bar · Étagère haute" defaultValue={initial?.locationLabel ?? ""} maxLength={160} />
          <Input name="price" label="Prix unitaire (€)" inputMode="decimal" placeholder="Ex. 89,00" defaultValue={centsToInput(initial?.priceCents ?? null)} />
        </div>
        <Input
          name="aromas"
          label="Profil aromatique"
          hint="Sépare les arômes par une virgule (16 maximum)."
          placeholder="Tourbe, iode, vanille…"
          defaultValue={(initial?.aromas ?? []).join(", ")}
        />
        <Textarea name="personalNotes" label="Notes personnelles" rows={3} maxLength={4000} defaultValue={initial?.personalNotes ?? ""} />

        {!initial ? (
          <fieldset className="vinora-form__fieldset">
            <legend>Premier stock (facultatif)</legend>
            <p className="aura-hint">Indique les bouteilles déjà scellées dans ton bar. Les bouteilles entamées s’ajoutent depuis la fiche.</p>
            <Input
              name="initialSealedQuantity"
              label="Bouteilles scellées"
              type="number"
              min={0}
              max={10000}
              step={1}
              defaultValue={1}
            />
          </fieldset>
        ) : null}

        <div className="vinora-spirit-gift-card" data-on={isGift}>
          <div className="vinora-spirit-gift-card__row">
            <span className="vinora-spirit-gift-card__icon" aria-hidden="true"><GiftGlyph /></span>
            <div className="vinora-spirit-gift-card__text">
              <strong>C’est un cadeau</strong>
              <small>
                {isGift
                  ? "Compté dans les cadeaux du bar et repéré sur la fiche."
                  : "Ce spiritueux sera compté dans les cadeaux de votre bar."}
              </small>
            </div>
            <Switch checked={isGift} onChange={setIsGift} label="C’est un cadeau" />
          </div>
          <div className="vinora-spirit-gift-card__extra" hidden={!isGift}>
            <div className="vinora-form__two-columns">
              <Input name="giftFrom" label="Offert par" placeholder="Ex. Camille" maxLength={120} defaultValue={initial?.giftFrom ?? ""} />
              <Input name="giftOccasion" label="Occasion" placeholder="Ex. Anniversaire" maxLength={120} defaultValue={initial?.giftOccasion ?? ""} />
            </div>
            <p className="vinora-spirit-gift-card__preview"><GiftGlyph />Repère « Cadeau » ajouté dans le bar et sur la fiche.</p>
          </div>
        </div>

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

function nullableInteger(form: FormData, key: string) {
  const raw = text(form, key)
  if (!raw) return null
  const parsed = Number(raw)
  return Number.isSafeInteger(parsed) ? parsed : Number.NaN
}

function abvToInput(abvTenths: number | null) {
  if (abvTenths == null) return ""
  return abvTenths % 10 === 0 ? String(abvTenths / 10) : (abvTenths / 10).toFixed(1).replace(".", ",")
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
