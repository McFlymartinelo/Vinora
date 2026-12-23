import { useEffect, useRef, useState, type FormEvent } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button } from "../../aura/react"
import { announceInventoryChanged } from "../../shared/app-events"
import { BottleGlyph } from "../../shared/BottleGlyph"
import { clearIdempotencyKey, idempotencyKeyFor } from "../../shared/idempotency"
import { euroToCents } from "../../shared/money"

interface WineDetail {
  id: number
  name: string
  domaine: string | null
  producer: string | null
  appellation: string | null
  vintageYear: number | null
  color: string
  quantityAvailable: number
  positions: Array<{ locationId: number; quantityAvailable: number }>
}

/** Vin déjà connu de la cave : on règle la quantité et l’étagère, et c’est ajouté. */
export function RecognizedWine({ wineId, name, locations, onAdded, onOpen, onReject }: {
  wineId: number
  name: string
  locations: Array<{ id: number; name: string }>
  onAdded: () => void
  onOpen: () => void
  onReject: () => void
}) {
  const { notify } = useNotify()
  const [wine, setWine] = useState<WineDetail | null>(null)
  const [quantity, setQuantity] = useState(1)
  const [locationId, setLocationId] = useState<number | null>(null)
  const [price, setPrice] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestRef = useRef<{ signature: string; key: string } | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => { headingRef.current?.focus({ preventScroll: true }) }, [])

  useEffect(() => {
    const controller = new AbortController()
    void fetch(`/api/bottles/${wineId}`, { credentials: "same-origin", headers: { Accept: "application/json" }, signal: controller.signal })
      .then(async (response) => { if (response.ok) setWine(await response.json() as WineDetail) })
      .catch(() => { /* le nom suffit pour ajouter la bouteille */ })
    return () => controller.abort()
  }, [wineId])

  const known = wine?.positions.find((position) => position.quantityAvailable > 0) ?? wine?.positions[0]
  const usual = locations.find((location) => location.id === known?.locationId)?.id
  const selected = locationId ?? usual ?? (locations.length === 1 ? locations[0]!.id : null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const unitPriceCents = price.trim() ? euroToCents(price.trim()) : null
    if (selected == null) return setError("Choisissez une étagère.")
    if (price.trim() && unitPriceCents == null) return setError("Prix invalide : deux décimales au maximum, par exemple 18,50.")
    setSaving(true)
    setError(null)
    const now = new Date()
    const purchasedOn = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
    const payload = { purchasedOn, supplier: null, notes: null, lines: [{ wineId, quantity, unitPriceCents, locationId: selected }] }
    try {
      const response = await fetch("/api/purchases", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json", "Idempotency-Key": idempotencyKeyFor(requestRef, payload) },
        body: JSON.stringify(payload),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Impossible d’ajouter cette bouteille.")
      clearIdempotencyKey(requestRef)
      announceInventoryChanged()
      notify({ message: `${quantity} ${quantity === 1 ? "bouteille ajoutée" : "bouteilles ajoutées"} au stock.`, tone: "success" })
      onAdded()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible d’ajouter cette bouteille.")
    } finally {
      setSaving(false)
    }
  }

  const subtitle = wine ? [wine.domaine ?? wine.producer, [wine.appellation, wine.vintageYear].filter(Boolean).join(" ")].filter(Boolean).join(" · ") : ""
  const stock = wine?.quantityAvailable ?? 0

  return (
    <form className="vinora-found" onSubmit={(event) => void submit(event)}>
      <div className="vinora-found__head">
        <BottleGlyph color={wine?.color} className="vinora-found__bottle" />
        <div>
          <h2 ref={headingRef} tabIndex={-1}>{wine?.name ?? name}</h2>
          {subtitle ? <p>{subtitle}</p> : null}
          {wine ? <p className="vinora-found__stock">{stock > 0 ? `Déjà ${stock} ${stock === 1 ? "bouteille" : "bouteilles"} dans votre cave` : "Déjà goûté : il n’en reste plus en cave"}</p> : null}
        </div>
      </div>
      <div className="vinora-found__rows">
        <div>
          <span>Bouteilles</span>
          <span className="vinora-found__step">
            <button type="button" aria-label="Une de moins" disabled={quantity <= 1} onClick={() => setQuantity((value) => value - 1)}>−</button>
            <strong className="aura-num" aria-live="polite">{quantity}</strong>
            <button type="button" aria-label="Une de plus" disabled={quantity >= 999} onClick={() => setQuantity((value) => value + 1)}>+</button>
          </span>
        </div>
        <label>
          <span>Étagère</span>
          <select value={selected ?? ""} onChange={(event) => setLocationId(Number(event.target.value))}>
            <option value="" disabled>{locations.length > 0 ? "Choisir" : "Aucune étagère"}</option>
            {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
          </select>
        </label>
        <label>
          <span>Prix par bouteille</span>
          <input inputMode="decimal" placeholder="Facultatif, en €" value={price} onChange={(event) => setPrice(event.target.value)} />
        </label>
      </div>
      {locations.length === 0 ? <p className="aura-hint">Créez d’abord une étagère depuis Ma cave.</p> : null}
      {error ? <p className="aura-error-text" role="alert">{error}</p> : null}
      <Button type="submit" block loading={saving} disabled={locations.length === 0}>Ajouter à ma cave</Button>
      <div className="vinora-found__links">
        <button type="button" onClick={onReject} disabled={saving}>Ce n’est pas ce vin</button>
        <button type="button" onClick={onOpen} disabled={saving}>Voir la fiche</button>
      </div>
    </form>
  )
}
