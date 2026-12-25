import { useEffect, useRef, useState, type FormEvent } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Input, Select, Textarea } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { clearIdempotencyKey, idempotencyKeyFor } from "../../shared/idempotency"
import { announceInventoryChanged } from "../../shared/app-events"
import { playSound } from "../../shared/sounds"

interface StockPosition {
  id: number
  locationName: string
  quantityAvailable: number
  purchasedOn: string
}

export type NoteKind = "nose" | "palate" | "finish"
export interface TastingNotes { nose: string[]; palate: string[]; finish: string[] }

export const NOTE_TAGS: Record<NoteKind, string[]> = {
  nose: ["Agrumes", "Fruits blancs", "Fleurs blanches", "Fruits rouges", "Fruits noirs", "Épices", "Boisé", "Minéral", "Pierre à fusil", "Vanille", "Sous-bois"],
  palate: ["Vif", "Souple", "Rond", "Gras", "Tannique", "Structuré", "Minéral", "Fruité", "Équilibré", "Léger"],
  finish: ["Courte", "Moyenne", "Longue", "Fraîche", "Saline", "Persistante", "Chaleureuse", "Amère"],
}

const NOTE_LABELS: Record<NoteKind, string> = { nose: "Nez", palate: "Bouche", finish: "Finale" }
const NOTE_KINDS: NoteKind[] = ["nose", "palate", "finish"]
const EMPTY_NOTES: TastingNotes = { nose: [], palate: [], finish: [] }

export function ratingWord(tenths: number) {
  const score = tenths / 10
  if (score >= 9.5) return "Exceptionnel"
  if (score >= 8.5) return "Excellent"
  if (score >= 7.5) return "Très bon"
  if (score >= 6.5) return "Bon"
  if (score >= 5) return "Correct"
  return "À oublier"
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
  const [ratingTenths, setRatingTenths] = useState<number | null>(null)
  const [notes, setNotes] = useState<TastingNotes>(EMPTY_NOTES)
  const [noteKind, setNoteKind] = useState<NoteKind>("nose")
  const [quantity, setQuantity] = useState(1)
  const requestRef = useRef<{ signature: string; key: string } | null>(null)
  const { notify } = useNotify()
  const now = new Date()
  const localNow = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
  const availablePositions = positions.filter((position) => position.quantityAvailable > 0)
  const maxQuantity = Math.max(1, ...availablePositions.map((position) => position.quantityAvailable))

  useEffect(() => {
    if (!open) return
    setRatingTenths(null)
    setNotes(EMPTY_NOTES)
    setNoteKind("nose")
    setQuantity(1)
    setError(null)
  }, [open])

  function toggleTag(tag: string) {
    setNotes((current) => {
      const list = current[noteKind]
      return { ...current, [noteKind]: list.includes(tag) ? list.filter((item) => item !== tag) : [...list, tag] }
    })
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    const form = new FormData(event.currentTarget)
    const stockPositionId = Number(form.get("stockPositionId"))
    const quantityConsumed = quantity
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
    const tastedAt = dateTime ? new Date(dateTime).toISOString() : new Date().toISOString()
    const payload = {
      wineId,
      stockPositionId,
      quantityConsumed,
      tastedAt,
      ratingTenths,
      comment: String(form.get("comment") ?? "").trim() || null,
      pairing: String(form.get("pairing") ?? "").trim() || null,
      notes: notes.nose.length || notes.palate.length || notes.finish.length ? notes : undefined,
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
      void playSound("cork")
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
      className="vinora-form-sheet vinora-tasting-sheet"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button type="submit" form="tasting-form" loading={saving}>Enregistrer la dégustation</Button>
        </>
      )}
    >
      <form id="tasting-form" className="vinora-form" onSubmit={(event) => void submit(event)}>
        <section className="vinora-tasting-score" aria-label="Ma note">
          <p className="aura-hero__eyebrow">MA NOTE</p>
          <p className="vinora-tasting-score__num aura-num">
            {ratingTenths == null ? "—" : (ratingTenths / 10).toFixed(1).replace(".", ",")}<small>/10</small>
          </p>
          <p className="vinora-tasting-score__word">{ratingTenths == null ? "Sans note" : ratingWord(ratingTenths)}</p>
          <div className="vinora-tasting-score__stars" role="group" aria-label="Note en étoiles">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                type="button"
                key={star}
                aria-label={`${star * 2} sur 10`}
                aria-pressed={ratingTenths != null && ratingTenths >= star * 20 - 10}
                onClick={() => setRatingTenths(star * 20)}
              >★</button>
            ))}
          </div>
          <input
            className="vinora-tasting-score__range"
            type="range"
            min={0}
            max={100}
            step={1}
            value={ratingTenths ?? 70}
            aria-label="Note sur 10"
            onChange={(event) => setRatingTenths(Number(event.target.value))}
          />
          <div className="vinora-tasting-score__fine">
            <button type="button" onClick={() => setRatingTenths((value) => Math.max(0, (value ?? 70) - 1))}>− 0,1</button>
            <button type="button" onClick={() => setRatingTenths((value) => Math.min(100, (value ?? 70) + 1))}>+ 0,1</button>
            <button type="button" onClick={() => setRatingTenths(null)}>Sans note</button>
          </div>
        </section>

        <div className="vinora-tasting-form__notes">
        <section className="vinora-tasting-notes" aria-label="Notes de dégustation">
          <p className="aura-label">Notes de dégustation</p>
          <div className="vinora-tasting-notes__tabs" role="group" aria-label="Catégorie de notes">
            {NOTE_KINDS.map((kind) => (
              <button type="button" key={kind} aria-pressed={noteKind === kind} onClick={() => setNoteKind(kind)}>
                {NOTE_LABELS[kind]}<small>{notes[kind].length}</small>
              </button>
            ))}
          </div>
          <div className="vinora-tasting-notes__chips">
            {NOTE_TAGS[noteKind].map((tag) => (
              <button type="button" key={tag} aria-pressed={notes[noteKind].includes(tag)} onClick={() => toggleTag(tag)}>{tag}</button>
            ))}
          </div>
        </section>

        <Textarea name="comment" label="Mon impression" rows={3} maxLength={4000} placeholder="En quelques mots…" />
        <Input name="pairing" label="Accompagnement" maxLength={500} placeholder="Ex. Chèvre chaud, poisson grillé" />

        </div>

        <div className="vinora-tasting-form__stock">
        <Select name="stockPositionId" label="Lot et emplacement" defaultValue={availablePositions[0]?.id ?? ""} required>
          {availablePositions.map((position) => (
            <option key={position.id} value={position.id}>
              {position.locationName} · achat du {formatDate(position.purchasedOn)} · {position.quantityAvailable} bt.
            </option>
          ))}
        </Select>
        <div className="vinora-tasting-qty">
          <span className="aura-label">Bouteilles consommées</span>
          <div className="vinora-tasting-qty__step">
            <button type="button" aria-label="Moins" onClick={() => setQuantity((value) => Math.max(1, value - 1))}>−</button>
            <strong className="aura-num">{quantity}</strong>
            <button type="button" aria-label="Plus" onClick={() => setQuantity((value) => Math.min(maxQuantity, value + 1))}>+</button>
          </div>
        </div>
        <Input name="tastedAt" label="Date et heure" type="datetime-local" defaultValue={localNow} required />
        </div>
        {error ? <p className="aura-error-text" role="alert">{error}</p> : null}
      </form>
    </Sheet>
  )
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" }).format(new Date(`${value}T00:00:00`))
}
