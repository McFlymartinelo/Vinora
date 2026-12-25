import { useEffect, useRef, useState } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Card, EmptyState, Skeleton } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { BackButton } from "../../BackButton"
import { clearIdempotencyKey, idempotencyKeyFor } from "../../shared/idempotency"
import { announceInventoryChanged } from "../../shared/app-events"
import { playSound } from "../../shared/sounds"
import { formatAbvPercent, spiritFamilyLabel } from "../../../lib/spirits"
import { ratingWord } from "../tastings/TastingFormSheet"
import { GiftGlyph } from "./GiftGlyph"
import { SpiritBottleGlyph } from "./SpiritBottleGlyph"
import { SpiritTastingSheet } from "./SpiritTastingSheet"
import { SpiritStockSheet } from "./SpiritStockSheet"
import type { SpiritDetail, SpiritTasting } from "./spirit-types"
import "./spirits.css"

export function SpiritDetailPage({
  id,
  revision,
  onBack,
  onEdit,
  onChanged,
  onArchived,
}: {
  id: number
  revision: number
  onBack: () => void
  onEdit: (spirit: SpiritDetail) => void
  onChanged: () => void
  onArchived: () => void
}) {
  const [spirit, setSpirit] = useState<SpiritDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const [archiveError, setArchiveError] = useState<string | null>(null)
  const [tastingOpen, setTastingOpen] = useState(false)
  const [stockOpen, setStockOpen] = useState(false)
  const [openingSealed, setOpeningSealed] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const openRequestRef = useRef<{ signature: string; key: string } | null>(null)
  const { notify } = useNotify()

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    void fetch(`/api/spirits/${id}`, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    }).then(async (response) => {
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Impossible d’ouvrir cette fiche.")
      setSpirit(payload as SpiritDetail)
    }).catch((caught: unknown) => {
      if (caught instanceof DOMException && caught.name === "AbortError") return
      setError(caught instanceof Error ? caught.message : "Impossible d’ouvrir cette fiche.")
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [id, revision])

  if (loading) {
    return (
      <div className="aura-content vinora-spirit-detail" aria-busy="true">
        <BackButton onClick={onBack} />
        <Skeleton width="42%" height={14} />
        <Skeleton width="72%" height={34} />
        <Skeleton height={128} />
        <Skeleton lines={4} height={44} />
        <span className="aura-sr-only">Chargement de la fiche spiritueux</span>
      </div>
    )
  }

  if (error || !spirit) {
    return (
      <div className="aura-content aura-stack">
        <BackButton onClick={onBack} />
        <EmptyState title="Fiche indisponible" description={error ?? "Ce spiritueux n’est plus disponible."} />
      </div>
    )
  }

  async function openSealed() {
    if (openingSealed || !spirit) return
    if (spirit.sealedQuantity <= 0) {
      setActionError("Aucune bouteille scellée en stock.")
      return
    }
    setOpeningSealed(true)
    setActionError(null)
    const payload = { action: "open", spiritId: spirit.id }
    try {
      const response = await fetch(`/api/spirits/${spirit.id}/open`, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKeyFor(openRequestRef, payload),
        },
        body: "{}",
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof result.error === "string" ? result.error : "Impossible d’ouvrir cette bouteille.")
      }
      clearIdempotencyKey(openRequestRef)
      void playSound("cork")
      announceInventoryChanged()
      notify({ message: "Bouteille scellée ouverte · niveau 100 %.", tone: "success" })
      onChanged()
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Impossible d’ouvrir cette bouteille.")
    } finally {
      setOpeningSealed(false)
    }
  }

  async function archiveSpirit() {
    if (!spirit || archiving) return
    setArchiving(true)
    setArchiveError(null)
    try {
      const response = await fetch(`/api/spirits/${spirit.id}`, { method: "DELETE", credentials: "same-origin" })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof result.error === "string" ? result.error : "Impossible de retirer cette référence.")
      }
      announceInventoryChanged()
      notify({ message: "Référence retirée de votre bar. Son historique de dégustation est conservé.", tone: "success" })
      setArchiveOpen(false)
      onArchived()
    } catch (caught) {
      setArchiveError(caught instanceof Error ? caught.message : "Impossible de retirer cette référence.")
    } finally {
      setArchiving(false)
    }
  }

  const family = spiritFamilyLabel(spirit.category, spirit.spiritType)
  const heroBottleFill = spirit.openBottles[0]?.fillPercent ?? (spirit.sealedQuantity > 0 ? 100 : 0)
  const origin = [spirit.producer, spirit.region].filter(Boolean).join(" · ") || "Origine non renseignée"
  const facts: Array<[string, string]> = [
    ["Distillerie", spirit.producer ?? "—"],
    ["Région", spirit.region ?? "—"],
    ["Fût", spirit.cask ?? "—"],
    ["Embouteillage", spirit.bottledYear != null ? String(spirit.bottledYear) : "—"],
    ["Emplacement", spirit.locationLabel ?? "—"],
    ["Ajouté le", formatDate(spirit.createdAt)],
    ["Prix unitaire", spirit.priceCents != null ? formatCurrency(spirit.priceCents) : "—"],
    ["Contenance", `${spirit.volumeCl} cl`],
  ]

  return (
    <div className="aura-content vinora-spirits vinora-spirit-detail">
      <div className="vinora-fiche__bar">
        <BackButton onClick={onBack} />
        <button type="button" className="vinora-fiche__menu" aria-label="Plus d’actions" onClick={() => setMenuOpen(true)}>⋯</button>
      </div>

      <Card variant="hero" className="vinora-fiche__hero vinora-spirit-hero" data-category={spirit.category}>
        <div className="vinora-fiche__hero-top">
          <div className="vinora-fiche__hero-main">
            <p className="aura-hero__eyebrow">{family.toUpperCase()}</p>
            <div className="vinora-spirit-hero__title">
              <h1 className="vinora-fiche__name">{spirit.name}</h1>
              {spirit.isGift ? (
                <span className="vinora-spirit-gift-badge vinora-spirit-gift-badge--on-dark"><GiftGlyph />Cadeau</span>
              ) : null}
            </div>
            <p className="aura-hero__meta">{origin}</p>
            <ul className="vinora-spirit-hero__pills">
              {spirit.ageLabel ? <li>{spirit.ageLabel}</li> : null}
              {spirit.abvTenths != null ? <li>{formatAbvPercent(spirit.abvTenths)} vol</li> : null}
              <li>{spirit.volumeCl} cl</li>
            </ul>
          </div>
          <SpiritBottleGlyph fillPercent={heroBottleFill} className="vinora-spirit-hero__bottle" />
        </div>
      </Card>

      <div className="vinora-fiche__stats">
        <div><span className="aura-stat__label">Scellées</span><strong className="aura-stat__value aura-num">{spirit.sealedQuantity}<small>bt.</small></strong></div>
        <div><span className="aura-stat__label">Entamées</span><strong className="aura-stat__value aura-num">{spirit.openBottles.length}<small>bt.</small></strong></div>
        <div><span className="aura-stat__label">Total</span><strong className="aura-stat__value aura-num">{spirit.totalQuantity}<small>bt.</small></strong></div>
      </div>

      {spirit.openBottles.length > 0 ? (
        <Card className="vinora-spirit-open" aria-label="Niveau des bouteilles entamées">
          {spirit.openBottles.map((bottle, index) => (
            <div className="vinora-spirit-open__row" key={bottle.id}>
              <div className="vinora-spirit-open__head">
                <strong>Bouteille entamée{spirit.openBottles.length > 1 ? ` ${index + 1}` : ""}</strong>
                <b className="aura-num">{bottle.fillPercent} %</b>
              </div>
              <div
                className="vinora-spirit-open__bar"
                role="progressbar"
                aria-label={`Niveau restant de la bouteille entamée${spirit.openBottles.length > 1 ? ` ${index + 1}` : ""}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={bottle.fillPercent}
              >
                <i style={{ width: `${bottle.fillPercent}%` }} />
              </div>
              <div className="vinora-spirit-open__meta">
                <span>{spirit.locationLabel ?? "Emplacement non renseigné"}</span>
                <span>≈ {Math.round(spirit.volumeCl * bottle.fillPercent / 100)} cl restants</span>
              </div>
            </div>
          ))}
        </Card>
      ) : (
        <Card className="vinora-spirit-open vinora-spirit-open--empty">
          <p className="aura-muted">
            {spirit.totalQuantity === 0
              ? "Aucune bouteille en stock. Ajoute du stock pour commencer."
              : "Aucune bouteille entamée. « Déguster » ouvrira une bouteille scellée."}
          </p>
        </Card>
      )}

      <div className="vinora-spirit-actions">
        <Button block onClick={() => setTastingOpen(true)} disabled={spirit.totalQuantity === 0}>Déguster</Button>
        <div className="vinora-spirit-actions__row">
          <Button variant="outline" block onClick={() => void openSealed()} loading={openingSealed} disabled={spirit.sealedQuantity === 0}>Ouvrir une scellée</Button>
          <Button variant="outline" block onClick={() => setStockOpen(true)}>+ Stock</Button>
        </div>
        {actionError ? <p role="alert" className="aura-error-text">{actionError}</p> : null}
      </div>

      {spirit.isGift ? (
        <section className="vinora-spirit-section" aria-labelledby="spirit-gift-title">
          <h2 className="vinora-fiche__lbl" id="spirit-gift-title">Cadeau</h2>
          <div className="vinora-spirit-gift-note">
            <span className="vinora-spirit-gift-note__icon" aria-hidden="true"><GiftGlyph /></span>
            <div className="vinora-spirit-gift-note__text">
              {spirit.giftFrom ? <small>Offert par {spirit.giftFrom}</small> : <small>{spirit.giftOccasion ? "Occasion" : "Cadeau"}</small>}
              <strong>{spirit.giftOccasion ?? "Reçu en cadeau"}</strong>
            </div>
            <span className="vinora-spirit-gift-badge"><GiftGlyph />Cadeau</span>
          </div>
        </section>
      ) : null}

      <section className="vinora-spirit-section" aria-labelledby="spirit-facts-title">
        <div className="vinora-spirit-section-head">
          <h2 className="vinora-fiche__lbl" id="spirit-facts-title">La fiche</h2>
          <button type="button" className="vinora-spirit-link" onClick={() => onEdit(spirit)}>Modifier</button>
        </div>
        <div className="vinora-spirit-facts">
          {facts.map(([label, value]) => (
            <div className="vinora-spirit-fact" key={label}>
              <span>{label}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
      </section>

      {spirit.aromas.length > 0 ? (
        <section className="vinora-spirit-section" aria-labelledby="spirit-aromas-title">
          <h2 className="vinora-fiche__lbl" id="spirit-aromas-title">Profil aromatique</h2>
          <ul className="vinora-fiche__chips">
            {spirit.aromas.map((aroma) => <li key={aroma}>{aroma}</li>)}
          </ul>
        </section>
      ) : null}

      {spirit.personalNotes ? (
        <section className="vinora-spirit-section" aria-labelledby="spirit-notes-title">
          <h2 className="vinora-fiche__lbl" id="spirit-notes-title">Notes personnelles</h2>
          <p className="aura-muted">{spirit.personalNotes}</p>
        </section>
      ) : null}

      <section className="vinora-spirit-section" aria-labelledby="spirit-tastings-title">
        <div className="vinora-spirit-section-head">
          <h2 className="vinora-fiche__lbl" id="spirit-tastings-title">Dégustations</h2>
          <span className="vinora-spirit-count">{spirit.tastings.length} note{spirit.tastings.length > 1 ? "s" : ""}</span>
        </div>
        <SpiritTastingAverage tastings={spirit.tastings} />
        {spirit.tastings.length > 0 ? (
          <div className="vinora-tasting-list">
            {spirit.tastings.map((tasting) => (
              <article className="vinora-tasting-card" key={tasting.id}>
                <div className="vinora-tasting-card__head">
                  <span className="aura-muted">
                    {formatDate(tasting.tastedAt)}{tasting.source === "sealed" ? " · bouteille ouverte" : ""}
                  </span>
                  {tasting.ratingTenths == null ? null : (
                    <strong className="vinora-tasting-card__score aura-num" data-level={tasting.ratingTenths >= 75 ? "high" : "mid"}>
                      {(tasting.ratingTenths / 10).toFixed(1).replace(".", ",")}
                    </strong>
                  )}
                </div>
                {tasting.comment ? <p>{tasting.comment}</p> : null}
                {tasting.moment ? <span className="vinora-spirit-moment">{tasting.moment}</span> : null}
              </article>
            ))}
          </div>
        ) : (
          <p className="aura-muted">Aucune dégustation enregistrée. « Déguster » enregistre votre note et met à jour le niveau restant.</p>
        )}
      </section>

      <p className="aura-hint">
        Pas de fenêtre de garde pour les spiritueux : ils se conservent des années. Le niveau restant des bouteilles entamées est une estimation, ajustable à chaque dégustation.
      </p>

      <Sheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title={spirit.name}
        description={[family, spirit.producer].filter(Boolean).join(" · ")}
        className="vinora-form-sheet"
      >
        <div className="vinora-cave-actions">
          <Button variant="outline" onClick={() => { setMenuOpen(false); onEdit(spirit) }}>Modifier la fiche</Button>
          <Button variant="outline" onClick={() => { setMenuOpen(false); setStockOpen(true) }}>Ajouter du stock</Button>
          <Button variant="danger" onClick={() => { setMenuOpen(false); setArchiveError(null); setArchiveOpen(true) }}>Retirer la référence</Button>
        </div>
      </Sheet>

      <Sheet
        open={archiveOpen}
        onClose={() => { setArchiveOpen(false); setArchiveError(null) }}
        title="Retirer cette référence ?"
        description="La référence disparaîtra de votre bar. Les dégustations et l’historique sont conservés ; le stock restant sera soldé."
        footer={(
          <>
            <Button variant="ghost" onClick={() => { setArchiveOpen(false); setArchiveError(null) }} disabled={archiving}>Annuler</Button>
            <Button variant="danger" loading={archiving} onClick={() => void archiveSpirit()}>Retirer la référence</Button>
          </>
        )}
      >
        {archiveError ? <p role="alert" className="aura-error-text">{archiveError}</p> : null}
      </Sheet>

      <SpiritTastingSheet
        open={tastingOpen}
        onClose={() => setTastingOpen(false)}
        onSaved={() => { setTastingOpen(false); onChanged() }}
        spirit={spirit}
      />
      <SpiritStockSheet
        open={stockOpen}
        onClose={() => setStockOpen(false)}
        onSaved={() => { setStockOpen(false); onChanged() }}
        spirit={spirit}
      />
    </div>
  )
}

function SpiritTastingAverage({ tastings }: { tastings: SpiritTasting[] }) {
  const rated = tastings.filter((entry): entry is SpiritTasting & { ratingTenths: number } => entry.ratingTenths != null)
  if (rated.length === 0) return null
  const average = rated.reduce((total, entry) => total + entry.ratingTenths, 0) / rated.length
  const buckets = [
    { label: "9–10", count: rated.filter((entry) => entry.ratingTenths >= 90).length },
    { label: "7–8,9", count: rated.filter((entry) => entry.ratingTenths >= 70 && entry.ratingTenths < 90).length },
    { label: "< 7", count: rated.filter((entry) => entry.ratingTenths < 70).length },
  ]
  return (
    <div className="vinora-tasting-average">
      <p className="vinora-tasting-average__num aura-num">
        {(average / 10).toFixed(1).replace(".", ",")}<small>/10</small>
      </p>
      <div>
        <p className="vinora-tasting-average__text">{ratingWord(Math.round(average))} · {rated.length} note{rated.length === 1 ? "" : "s"}</p>
        {buckets.map((bucket) => (
          <div className="vinora-tasting-average__row" key={bucket.label}>
            <span>{bucket.label}</span>
            <i style={{ ["--w" as string]: `${(bucket.count / rated.length) * 100}%` }} />
            <span>{bucket.count}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function formatCurrency(cents: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100)
}

function formatDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" }).format(date)
}
