import { useRef, useState, type FormEvent } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Input, Select } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { clearIdempotencyKey, idempotencyKeyFor } from "../../shared/idempotency"
import { announceInventoryChanged } from "../../shared/app-events"

interface StockPosition {
  id: number
  locationId: number
  locationName: string
  quantityAvailable: number
}

interface LocationOption {
  id: number
  name: string
  parentId: number | null
}

type OperationMode = "transfer" | "adjustment"

export function StockOperationSheet({
  mode,
  source,
  locations,
  open,
  onClose,
  onSaved,
}: {
  mode: OperationMode
  source: StockPosition
  locations: LocationOption[]
  open: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestRef = useRef<{ signature: string; key: string } | null>(null)
  const { notify } = useNotify()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    const form = new FormData(event.currentTarget)
    const quantity = Number(form.get("quantity"))
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000) {
      setError("La quantité doit être un nombre entier positif.")
      setSaving(false)
      return
    }

    let path: string
    let payload: Record<string, unknown>
    if (mode === "transfer") {
      const targetLocationId = Number(form.get("targetLocationId"))
      if (!Number.isSafeInteger(targetLocationId) || targetLocationId <= 0 || targetLocationId === source.locationId) {
        setError("Choisis un autre emplacement de destination.")
        setSaving(false)
        return
      }
      if (quantity > source.quantityAvailable) {
        setError(`Il ne reste que ${source.quantityAvailable} bouteille${source.quantityAvailable === 1 ? "" : "s"} à cet emplacement.`)
        setSaving(false)
        return
      }
      path = "/api/stock/transfers"
      payload = { sourcePositionId: source.id, targetLocationId, quantity }
    } else {
      const direction = String(form.get("direction"))
      const reason = String(form.get("reason") ?? "").trim()
      if (direction !== "increase" && direction !== "decrease") {
        setError("Choisis le sens de la correction.")
        setSaving(false)
        return
      }
      if (!reason) {
        setError("Indique la raison de la correction pour garder une trace.")
        setSaving(false)
        return
      }
      if (direction === "decrease" && quantity > source.quantityAvailable) {
        setError(`Il ne reste que ${source.quantityAvailable} bouteille${source.quantityAvailable === 1 ? "" : "s"} à cet emplacement.`)
        setSaving(false)
        return
      }
      path = "/api/stock/adjustments"
      payload = { stockPositionId: source.id, delta: direction === "increase" ? quantity : -quantity, reason }
    }

    try {
      const response = await fetch(path, {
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
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Impossible de mettre à jour le stock.")
      clearIdempotencyKey(requestRef)
      announceInventoryChanged()
      notify({ message: mode === "transfer" ? "Transfert enregistré." : "Correction de stock enregistrée.", tone: "success" })
      onSaved()
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible de mettre à jour le stock.")
    } finally {
      setSaving(false)
    }
  }

  const targets = locations.filter((location) => location.id !== source.locationId)

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={mode === "transfer" ? "Déplacer des bouteilles" : "Corriger le stock"}
      description={`Source : ${source.locationName} · ${source.quantityAvailable} bouteille${source.quantityAvailable === 1 ? "" : "s"} disponible${source.quantityAvailable === 1 ? "" : "s"}.`}
      className="vinora-form-sheet"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button type="submit" form="stock-operation-form" loading={saving}>
            {mode === "transfer" ? "Confirmer le transfert" : "Enregistrer la correction"}
          </Button>
        </>
      )}
    >
      <form id="stock-operation-form" className="vinora-form" onSubmit={(event) => void submit(event)}>
        {mode === "transfer" ? (
          <>
            <Select name="targetLocationId" label="Destination" defaultValue="" required>
              <option value="" disabled>Choisir un emplacement</option>
              {targets.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
            </Select>
            {targets.length === 0 ? <p className="aura-hint">Ajoute d’abord un autre emplacement à la cave.</p> : null}
          </>
        ) : (
          <Select name="direction" label="Sens de la correction" defaultValue="decrease" required>
            <option value="decrease">Retirer des bouteilles</option>
            <option value="increase">Ajouter des bouteilles</option>
          </Select>
        )}
        <Input name="quantity" label="Quantité" type="number" min={1} max={mode === "transfer" ? source.quantityAvailable : 10000} step={1} defaultValue={1} required />
        {mode === "adjustment" ? <Input name="reason" label="Raison de la correction" maxLength={500} required /> : null}
        {error ? <p className="aura-error-text" role="alert">{error}</p> : null}
      </form>
    </Sheet>
  )
}
