import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Select, Textarea } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { clearIdempotencyKey, idempotencyKeyFor } from "../../shared/idempotency"
import { announceInventoryChanged } from "../../shared/app-events"
import { playSound } from "../../shared/sounds"
import { SPIRIT_TASTING_MOMENTS, formatAbvPercent } from "../../../lib/spirits"
import { SpiritBottleGlyph } from "./SpiritBottleGlyph"
import type { SpiritDetail } from "./spirit-types"

type TastingSource = "open" | "sealed"

export function SpiritTastingSheet({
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
  const [source, setSource] = useState<TastingSource>("open")
  const [openBottleId, setOpenBottleId] = useState<number | null>(null)
  const [remainingPercent, setRemainingPercent] = useState(0)
  const [ratingTenths, setRatingTenths] = useState<number | null>(null)
  const [moment, setMoment] = useState("Digestif")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestRef = useRef<{ signature: string; key: string } | null>(null)
  const remainingId = useId()
  const { notify } = useNotify()

  const openBottles = spirit.openBottles
  const hasOpen = openBottles.length > 0
  const hasSealed = spirit.sealedQuantity > 0
  const noStock = !hasOpen && !hasSealed

  useEffect(() => {
    if (!open) return
    const initialSource: TastingSource = spirit.openBottles.length > 0 ? "open" : "sealed"
    const bottle = initialSource === "open" ? spirit.openBottles[0] : null
    setSource(initialSource)
    setOpenBottleId(bottle?.id ?? null)
    setRemainingPercent(initialSource === "open" ? Math.max(0, (bottle?.fillPercent ?? 0) - 5) : 90)
    setRatingTenths(null)
    setMoment("Digestif")
    setError(null)
    clearIdempotencyKey(requestRef)
  }, [open, spirit.id])

  const selectedBottle = source === "open"
    ? openBottles.find((bottle) => bottle.id === openBottleId) ?? openBottles[0] ?? null
    : null
  const maxPercent = source === "open" ? Math.max(0, Math.min(100, selectedBottle?.fillPercent ?? 0)) : 100
  const safePercent = Math.max(0, Math.min(maxPercent, remainingPercent))
  const estimatedCl = Math.round(spirit.volumeCl * safePercent / 100)
  const helper = noStock
    ? "Aucune bouteille en stock. Ajoute du stock pour enregistrer une dégustation."
    : source === "open"
      ? `Vous piochez dans la bouteille entamée${selectedBottle ? `, actuellement à ${selectedBottle.fillPercent} %` : ""}.`
      : `Une bouteille scellée sera ouverte et décomptée du stock (${spirit.sealedQuantity} disponible${spirit.sealedQuantity > 1 ? "s" : ""}).`

  function chooseSource(next: TastingSource) {
    if (next === "open" && !hasOpen) return
    if (next === "sealed" && !hasSealed) return
    setSource(next)
    setError(null)
    if (next === "open") {
      const bottle = openBottles[0]
      setOpenBottleId(bottle?.id ?? null)
      setRemainingPercent(Math.max(0, (bottle?.fillPercent ?? 0) - 5))
    } else {
      setOpenBottleId(null)
      setRemainingPercent(90)
    }
  }

  function chooseOpenBottle(id: number) {
    setOpenBottleId(id)
    const bottle = openBottles.find((item) => item.id === id)
    setRemainingPercent(Math.max(0, (bottle?.fillPercent ?? 0) - 5))
    setError(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setError(null)
    const targetOpenBottleId = source === "open" ? selectedBottle?.id ?? null : null
    if (source === "open") {
      if (targetOpenBottleId == null) {
        setError("Choisis une bouteille entamée.")
        return
      }
      if (safePercent > (selectedBottle?.fillPercent ?? 0)) {
        setError("Le niveau restant ne peut pas dépasser le niveau actuel de la bouteille.")
        return
      }
    } else if (spirit.sealedQuantity <= 0) {
      setError("Aucune bouteille scellée en stock.")
      return
    }

    setSaving(true)
    const form = new FormData(event.currentTarget)
    const comment = String(form.get("comment") ?? "").trim() || null
    const payload = {
      source,
      ...(targetOpenBottleId != null ? { openBottleId: targetOpenBottleId } : {}),
      remainingPercent: safePercent,
      ratingTenths,
      moment: moment || null,
      comment,
    }
    try {
      const response = await fetch(`/api/spirits/${spirit.id}/tastings`, {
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
        throw new Error(typeof result.error === "string" ? result.error : "Impossible d’enregistrer cette dégustation.")
      }
      clearIdempotencyKey(requestRef)
      if (source === "sealed") void playSound("cork")
      announceInventoryChanged()
      const message = source === "sealed"
        ? safePercent > 0
          ? `Dégustation enregistrée · bouteille scellée ouverte à ${safePercent} %`
          : "Dégustation enregistrée · bouteille ouverte et terminée"
        : safePercent > 0
          ? `Dégustation enregistrée · niveau restant ${safePercent} %`
          : "Dégustation enregistrée · bouteille entamée terminée"
      notify({ message, tone: "success" })
      onSaved()
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible d’enregistrer cette dégustation.")
    } finally {
      setSaving(false)
    }
  }

  const subtitle = [
    spirit.name,
    spirit.ageLabel,
    spirit.abvTenths != null ? `${formatAbvPercent(spirit.abvTenths)} vol` : null,
  ].filter(Boolean).join(" · ")

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Déguster"
      description={subtitle}
      className="vinora-form-sheet vinora-spirit-sheet"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button type="submit" form="spirit-tasting-form" loading={saving} disabled={noStock}>Enregistrer la dégustation</Button>
        </>
      )}
    >
      <form id="spirit-tasting-form" className="vinora-form" onSubmit={(event) => void submit(event)}>
        <div className="vinora-spirit-source">
          <div className="vinora-spirit-segs" role="group" aria-label="Bouteille à déguster">
            <button type="button" aria-pressed={source === "open"} disabled={!hasOpen} onClick={() => chooseSource("open")}>
              {hasOpen ? `Entamée · ${selectedBottle?.fillPercent ?? openBottles[0]?.fillPercent ?? 0} %` : "Aucune entamée"}
            </button>
            <button type="button" aria-pressed={source === "sealed"} disabled={!hasSealed} onClick={() => chooseSource("sealed")}>
              {hasSealed ? `Ouvrir une scellée (${spirit.sealedQuantity})` : "Aucune scellée"}
            </button>
          </div>
          <p className="vinora-spirit-seg-hint">{helper}</p>

          {source === "open" && openBottles.length > 1 ? (
            <Select
              label="Bouteille entamée"
              value={String(openBottleId ?? openBottles[0]?.id ?? "")}
              onChange={(event) => chooseOpenBottle(Number(event.target.value))}
            >
              {openBottles.map((bottle, index) => (
                <option key={bottle.id} value={bottle.id}>
                  Bouteille {index + 1} · {bottle.fillPercent} % · ouverte le {formatShortDate(bottle.openedAt)}
                </option>
              ))}
            </Select>
          ) : null}
        </div>

        <div className="vinora-spirit-levelbox">
          <SpiritBottleGlyph fillPercent={safePercent} theme="light" className="vinora-spirit-levelbox__bottle" />
          <div className="vinora-spirit-levelbox__main">
            <label className="vinora-spirit-levelbox__label" htmlFor={remainingId}>
              <span>Niveau restant après la dégustation</span>
              <strong className="aura-num">{safePercent} %</strong>
            </label>
            <input
              id={remainingId}
              className="vinora-spirit-range"
              type="range"
              min={0}
              max={maxPercent}
              step={1}
              value={safePercent}
              disabled={maxPercent === 0}
              onChange={(event) => setRemainingPercent(Math.max(0, Math.min(maxPercent, Number(event.target.value))))}
            />
            <div className="vinora-spirit-levelbox__foot">
              <span>≈ <strong className="aura-num">{estimatedCl}</strong> cl restants sur {spirit.volumeCl} cl</span>
              <span>{source === "open" ? `Actuellement : ${selectedBottle?.fillPercent ?? 0} %` : "Bouteille neuve : 100 %"}</span>
            </div>
          </div>
        </div>

        <div className="vinora-spirit-field">
          <div className="vinora-spirit-form__head">
            <span>Votre note</span>
            <strong className="aura-num">{ratingTenths == null ? "Sans note" : `${ratingTenths / 10} / 10`}</strong>
          </div>
          <div className="vinora-spirit-rate" role="group" aria-label="Note sur 10">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={ratingTenths === value * 10}
                aria-label={`Note ${value} sur 10`}
                onClick={() => setRatingTenths((current) => current === value * 10 ? null : value * 10)}
              >
                {value}
              </button>
            ))}
          </div>
        </div>

        <div className="vinora-spirit-field">
          <div className="vinora-spirit-form__head">
            <span>Moment</span>
          </div>
          <div className="vinora-spirit-moments" role="group" aria-label="Moment de dégustation">
            {SPIRIT_TASTING_MOMENTS.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={moment === item}
                onClick={() => setMoment((current) => current === item ? "" : item)}
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        <Textarea
          name="comment"
          label="Commentaire (facultatif)"
          rows={3}
          maxLength={4000}
          placeholder="Nez, bouche, finale, accord…"
        />
        {error ? <p role="alert" className="aura-error-text">{error}</p> : null}
      </form>
    </Sheet>
  )
}

function formatShortDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" }).format(date)
}
