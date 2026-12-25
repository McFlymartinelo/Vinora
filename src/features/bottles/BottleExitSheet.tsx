import { useRef, useState, type FormEvent } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Input, Select } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { clearIdempotencyKey, idempotencyKeyFor } from "../../shared/idempotency"
import { announceInventoryChanged } from "../../shared/app-events"
import { playSound } from "../../shared/sounds"

export function BottleExitSheet({
  open,
  onClose,
  onSaved,
  bottle,
}: {
  open: boolean
  onClose: () => void
  onSaved: () => void
  bottle: { id: number; name: string; quantityAvailable: number }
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
    const reason = String(form.get("reason") ?? "")

    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > bottle.quantityAvailable) {
      setError(`Choisis une quantité entre 1 et ${bottle.quantityAvailable}.`)
      setSaving(false)
      return
    }
    if (!["drunk", "gifted", "sold", "broken", "other"].includes(reason)) {
      setError("Choisis un motif de sortie.")
      setSaving(false)
      return
    }

    const payload = {
      quantity,
      reason,
      note: String(form.get("note") ?? "").trim() || null,
    }
    try {
      const response = await fetch(`/api/bottles/${bottle.id}/exit`, {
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
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Impossible d’enregistrer la sortie.")
      clearIdempotencyKey(requestRef)
      if (reason === "drunk") void playSound("cork")
      announceInventoryChanged()
      notify({ message: `${quantity} bouteille${quantity === 1 ? "" : "s"} retirée${quantity === 1 ? "" : "s"} de la cave.`, tone: "success" })
      onSaved()
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible d’enregistrer la sortie.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Sortir de la cave"
      description={`${bottle.quantityAvailable} bouteille${bottle.quantityAvailable === 1 ? "" : "s"} disponible${bottle.quantityAvailable === 1 ? "" : "s"} pour ${bottle.name}. La référence reste dans ta cave.`}
      className="vinora-form-sheet"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button type="submit" form="bottle-exit-form" loading={saving}>Enregistrer la sortie</Button>
        </>
      )}
    >
      <form id="bottle-exit-form" className="vinora-form" onSubmit={(event) => void submit(event)}>
        <Input name="quantity" label="Quantité à sortir" type="number" min={1} max={bottle.quantityAvailable} step={1} defaultValue={1} required />
        <Select name="reason" label="Motif" defaultValue="drunk" required>
          <option value="drunk">Bue</option>
          <option value="gifted">Offerte</option>
          <option value="sold">Vendue</option>
          <option value="broken">Cassée</option>
          <option value="other">Autre sortie</option>
        </Select>
        <Input name="note" label="Précision (facultatif)" maxLength={400} placeholder="Ex. cadeau pour Noël" />
        {error ? <p className="aura-error-text" role="alert">{error}</p> : null}
      </form>
    </Sheet>
  )
}
