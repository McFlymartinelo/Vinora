import { useRef, useState, type FormEvent } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Input, Select } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { clearIdempotencyKey, idempotencyKeyFor } from "../../shared/idempotency"
import { announceInventoryChanged } from "../../shared/app-events"

interface LocationOption {
  id: number
  name: string
  parentId: number | null
}

export function PurchaseFormSheet({
  open,
  onClose,
  onSaved,
  wineId,
  wineName,
  locations,
}: {
  open: boolean
  onClose: () => void
  onSaved: () => void
  wineId: number
  wineName: string
  locations: LocationOption[]
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestRef = useRef<{ signature: string; key: string } | null>(null)
  const { notify } = useNotify()
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    const form = new FormData(event.currentTarget)
    const quantity = Number(form.get("quantity"))
    const locationId = Number(form.get("locationId"))
    const priceValue = String(form.get("unitPrice") ?? "").trim()
    const unitPriceCents = priceValue ? euroToCents(priceValue) : null

    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000) {
      setError("La quantité doit être un nombre entier supérieur à zéro.")
      setSaving(false)
      return
    }
    if (!Number.isSafeInteger(locationId) || locationId <= 0) {
      setError("Choisis un emplacement ou crée-en un depuis Ma cave.")
      setSaving(false)
      return
    }
    if (priceValue && unitPriceCents == null) {
      setError("Le prix doit avoir au maximum deux décimales et ne pas dépasser 1 000 000 €.")
      setSaving(false)
      return
    }

    const payload = {
      purchasedOn: String(form.get("purchasedOn") ?? ""),
      supplier: String(form.get("supplier") ?? "").trim() || null,
      notes: null,
      lines: [{ wineId, quantity, unitPriceCents, locationId }],
    }
    try {
      const response = await fetch("/api/purchases", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKeyFor(requestRef, payload),
        },
        body: JSON.stringify(payload),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Impossible d’enregistrer cet achat.")
      clearIdempotencyKey(requestRef)
      announceInventoryChanged()
      notify({ message: `${quantity} ${quantity === 1 ? "bouteille ajoutée" : "bouteilles ajoutées"} au stock.`, tone: "success" })
      onSaved()
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible d’enregistrer cet achat.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Ajouter un achat"
      description={`Nouvel achat pour ${wineName}. L’historique précédent ne sera pas modifié.`}
      className="vinora-form-sheet"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button type="submit" form="purchase-form" loading={saving}>Ajouter au stock</Button>
        </>
      )}
    >
      <form id="purchase-form" className="vinora-form" onSubmit={(event) => void submit(event)}>
        <Input name="purchasedOn" label="Date d’achat" type="date" defaultValue={today} required />
        <Input name="quantity" label="Quantité" type="number" min={1} max={10000} step={1} defaultValue={1} required />
        <Input name="unitPrice" label="Prix unitaire (€)" inputMode="decimal" placeholder="Ex. 18,50" />
        <Select name="locationId" label="Emplacement" defaultValue="" required>
          <option value="" disabled>Choisir un emplacement</option>
          {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
        </Select>
        {locations.length === 0 ? <p className="aura-hint">Crée d’abord un emplacement depuis Ma cave.</p> : null}
        <Input name="supplier" label="Fournisseur" maxLength={180} />
        {error ? <p className="aura-error-text" role="alert">{error}</p> : null}
      </form>
    </Sheet>
  )
}

function euroToCents(value: string) {
  const normalized = value.replace(",", ".")
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null
  const [euros, cents = ""] = normalized.split(".")
  const amount = Number(euros) * 100 + Number(cents.padEnd(2, "0"))
  return Number.isSafeInteger(amount) && amount <= 100_000_000 ? amount : null
}
