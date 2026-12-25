import { useEffect, useRef, useState, type FormEvent } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Input } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { clearIdempotencyKey, idempotencyKeyFor } from "../../shared/idempotency"
import { announceInventoryChanged } from "../../shared/app-events"
import { playSound } from "../../shared/sounds"
import type { SpiritDetail } from "./spirit-types"

export function SpiritStockSheet({
  open,
  onClose,
  onSaved,
  spirit,
}: {
  open: boolean
  onClose: () => void
  onSaved: () => void
  spirit: SpiritDetail
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestRef = useRef<{ signature: string; key: string } | null>(null)
  const { notify } = useNotify()

  useEffect(() => {
    if (!open) return
    setError(null)
    clearIdempotencyKey(requestRef)
  }, [open, spirit.id])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setError(null)
    const form = new FormData(event.currentTarget)
    const quantity = Number(form.get("quantity"))
    const priceRaw = String(form.get("price") ?? "").trim()
    const unitPriceCents = priceRaw ? euroToCents(priceRaw) : null

    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000) {
      setError("La quantité doit être un nombre entier compris entre 1 et 10 000.")
      return
    }
    if (priceRaw && unitPriceCents == null) {
      setError("Le prix doit avoir au maximum deux décimales et ne pas dépasser 1 000 000 €.")
      return
    }

    setSaving(true)
    const payload = { quantity, unitPriceCents }
    try {
      const response = await fetch(`/api/spirits/${spirit.id}/stock`, {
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
      if (!response.ok) {
        throw new Error(typeof result.error === "string" ? result.error : "Impossible d’ajouter du stock.")
      }
      clearIdempotencyKey(requestRef)
      playSound("shelf")
      announceInventoryChanged()
      notify({ message: `${quantity} bouteille${quantity > 1 ? "s" : ""} scellée${quantity > 1 ? "s" : ""} ajoutée${quantity > 1 ? "s" : ""}.`, tone: "success" })
      onSaved()
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible d’ajouter du stock.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Ajouter du stock"
      description={`${spirit.name} · ${spirit.sealedQuantity} bouteille${spirit.sealedQuantity > 1 ? "s" : ""} scellée${spirit.sealedQuantity > 1 ? "s" : ""} en stock.`}
      className="vinora-form-sheet"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button type="submit" form="spirit-stock-form" loading={saving}>Ajouter au stock</Button>
        </>
      )}
    >
      <form id="spirit-stock-form" className="vinora-form" onSubmit={(event) => void submit(event)}>
        <Input name="quantity" label="Bouteilles scellées à ajouter" type="number" min={1} max={10000} step={1} defaultValue={1} required autoFocus />
        <Input
          name="price"
          label="Prix unitaire (€)"
          inputMode="decimal"
          placeholder="Ex. 89,00"
          defaultValue={spirit.priceCents == null ? "" : (spirit.priceCents / 100).toFixed(2).replace(".", ",")}
          hint="Facultatif. Mis à jour pour la référence si renseigné."
        />
        {error ? <p role="alert" className="aura-error-text">{error}</p> : null}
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
