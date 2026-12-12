import { useRef, useState, type FormEvent } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Input, Select, Sheet, Textarea } from "../../aura/react"
import { clearIdempotencyKey, idempotencyKeyFor } from "../../shared/idempotency"
import { announceInventoryChanged } from "../../shared/app-events"

interface StockPosition {
  id: number
  locationName: string
  quantityAvailable: number
  purchasedOn: string
}

export function TastingFormSheet({
  open,
  onClose,
  onSaved,
  wineId,
  wineName,
  positions,
}: {
  open: boolean
  onClose: () => void
  onSaved: () => void
  wineId: number
  wineName: string
  positions: StockPosition[]
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestRef = useRef<{ signature: string; key: string } | null>(null)
  const { notify } = useNotify()
  const now = new Date()
  const localNow = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
  const availablePositions = positions.filter((position) => position.quantityAvailable > 0)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    const form = new FormData(event.currentTarget)
    const stockPositionId = Number(form.get("stockPositionId"))
    const quantityConsumed = Number(form.get("quantityConsumed"))
    const score = String(form.get("rating") ?? "").trim()
    const ratingTenths = score ? scoreToTenths(score) : null
    const dateTime = String(form.get("tastedAt") ?? "")

    if (!Number.isSafeInteger(stockPositionId) || !availablePositions.some((position) => position.id === stockPositionId)) {
      setError("Choisis un lot qui contient encore du stock.")
      setSaving(false)
      return
    }
    const position = availablePositions.find((item) => item.id === stockPositionId)!
    if (!Number.isSafeInteger(quantityConsumed) || quantityConsumed < 1 || quantityConsumed > position.quantityAvailable) {
      setError(`La quantité doit être comprise entre 1 et ${position.quantityAvailable}.`)
      setSaving(false)
      return
    }
    if (score && ratingTenths == null) {
      setError("La note doit être comprise entre 0 et 10, avec au maximum une décimale.")
      setSaving(false)
      return
    }
    const tastedAt = dateTime ? new Date(dateTime).toISOString() : new Date().toISOString()
    const payload = {
      wineId,
      stockPositionId,
      quantityConsumed,
      tastedAt,
      ratingTenths,
      comment: String(form.get("comment") ?? "").trim() || null,
      pairing: String(form.get("pairing") ?? "").trim() || null,
    }
    try {
      const response = await fetch("/api/tastings", {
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
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Impossible d’enregistrer cette dégustation.")
      clearIdempotencyKey(requestRef)
      announceInventoryChanged()
      notify({ message: "Dégustation enregistrée et stock mis à jour.", tone: "success" })
      onSaved()
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible d’enregistrer cette dégustation.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Déguster une bouteille"
      description={`La dégustation de ${wineName} retirera la quantité choisie du stock.`}
      className="vinora-form-sheet"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button type="submit" form="tasting-form" loading={saving}>Enregistrer la dégustation</Button>
        </>
      )}
    >
      <form id="tasting-form" className="vinora-form" onSubmit={(event) => void submit(event)}>
        <Select name="stockPositionId" label="Lot et emplacement" defaultValue={availablePositions[0]?.id ?? ""} required>
          {availablePositions.map((position) => (
            <option key={position.id} value={position.id}>
              {position.locationName} · achat du {formatDate(position.purchasedOn)} · {position.quantityAvailable} bt.
            </option>
          ))}
        </Select>
        <Input name="quantityConsumed" label="Bouteilles consommées" type="number" min={1} max={Math.max(1, ...availablePositions.map((position) => position.quantityAvailable))} step={1} defaultValue={1} required />
        <Input name="tastedAt" label="Date et heure" type="datetime-local" defaultValue={localNow} required />
        <Input name="rating" label="Note sur 10 (facultative)" type="number" min={0} max={10} step={0.1} inputMode="decimal" />
        <Textarea name="comment" label="Commentaire personnel" rows={3} maxLength={4000} />
        <Input name="pairing" label="Accompagnement" maxLength={500} />
        {error ? <p className="aura-error-text" role="alert">{error}</p> : null}
      </form>
    </Sheet>
  )
}

function scoreToTenths(value: string) {
  const normalized = value.replace(",", ".")
  if (!/^\d{1,2}(?:\.\d)?$/.test(normalized)) return null
  const score = Number(normalized)
  if (!Number.isFinite(score) || score < 0 || score > 10) return null
  return Math.round(score * 10)
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" }).format(new Date(`${value}T00:00:00`))
}
