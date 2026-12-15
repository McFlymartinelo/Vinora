import { useEffect, useState } from "react"
import { useNotify } from "../../aura/notify/react"
import { Badge, Button, Card, EmptyState, ListRow, Sheet, Skeleton, Stat } from "../../aura/react"
import { BackButton } from "../../BackButton"
import { PurchaseFormSheet } from "../purchases/PurchaseFormSheet"
import { TastingFormSheet } from "../tastings/TastingFormSheet"
import { StockOperationSheet } from "../stock/StockOperationSheet"
import type { BottleFormValue } from "./BottleFormSheet"
import { announceInventoryChanged } from "../../shared/app-events"
import { getCellarStatus, getPreparationAdvice, type CellarStatusInfo } from "../../../lib/wineRules"

interface BottleDetail extends BottleFormValue {
  quantityAvailable: number
  drinkStatus: "too_young" | "mature" | "soon" | "overdue"
  cellarStatus?: CellarStatusInfo
  cellarTempC?: number
  preparationAdvice?: {
    cellarExitMinutes: number
    decantingMinutes: number
    totalLeadMinutes: number
    text: string
    shortText: string
  }
  positions: Array<{
    id: number
    locationId: number
    locationName: string
    quantityAvailable: number
    purchasedOn: string
    unitPriceCents: number | null
  }>
  purchaseHistory: Array<{
    id: number
    purchasedOn: string
    supplier: string | null
    quantityReceived: number
    quantityAvailable: number
    unitPriceCents: number | null
  }>
  tastingHistory: Array<{
    id: number
    tastedAt: string
    vintageYear: number | null
    quantityConsumed: number
    ratingTenths: number | null
    comment: string | null
    pairing: string | null
  }>
  movements: Array<{
    id: number
    type: string
    quantityDelta: number
    reason: string | null
    createdAt: string
    locationName: string
  }>
}



export function BottleDetailPage({
  id,
  revision,
  locations,
  onBack,
  onEdit,
  onChanged,
  onArchived,
}: {
  id: number
  revision: number
  locations: Array<{ id: number; name: string; parentId: number | null }>
  onBack: () => void
  onEdit: (bottle: BottleDetail) => void
  onChanged: () => void
  onArchived: () => void
}) {
  const [bottle, setBottle] = useState<BottleDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const [archiveError, setArchiveError] = useState<string | null>(null)
  const [purchaseOpen, setPurchaseOpen] = useState(false)
  const [tastingOpen, setTastingOpen] = useState(false)
  const [stockOperation, setStockOperation] = useState<{
    mode: "transfer" | "adjustment"
    position: BottleDetail["positions"][number]
  } | null>(null)
  const { notify } = useNotify()

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    void fetch(`/api/bottles/${id}`, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    }).then(async (response) => {
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Impossible d’ouvrir cette fiche.")
      setBottle(payload as BottleDetail)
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
      <div className="aura-content vinora-bottle-detail" aria-busy="true">
        <BackButton onClick={onBack} />
        <Skeleton width="42%" height={14} />
        <Skeleton width="72%" height={34} />
        <Skeleton height={128} />
        <Skeleton lines={4} height={44} />
        <span className="aura-sr-only">Chargement de la fiche bouteille</span>
      </div>
    )
  }

  if (error || !bottle) {
    return (
      <div className="aura-content aura-stack">
        <BackButton onClick={onBack} />
        <EmptyState title="Fiche indisponible" description={error ?? "Cette bouteille n’est plus disponible."} />
      </div>
    )
  }

  const currentYear = new Date().getFullYear()
  const peakStartYear = bottle.peakStartYear ?? bottle.drinkFromYear
  const peakEndYear = bottle.peakEndYear ?? bottle.drinkToYear
  const servingTempC = bottle.servingTempC ?? defaultServingTemp(bottle.color, bottle.wineType)
  const decantingMinutes = bottle.decantingMinutes ?? 0
  const cellarTempC = bottle.cellarTempC ?? 12
  const status = bottle.cellarStatus ?? getCellarStatus(
    { drinkFromYear: bottle.drinkFromYear, peakStartYear, peakEndYear, drinkUntilYear: bottle.drinkToYear },
    currentYear,
  )
  const preparation = bottle.preparationAdvice ?? getPreparationAdvice(servingTempC, cellarTempC, decantingMinutes)

  async function archiveBottle() {
    setArchiving(true)
    setArchiveError(null)
    try {
      const response = await fetch(`/api/bottles/${id}`, { method: "DELETE", credentials: "same-origin" })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Impossible d’archiver cette référence.")
      announceInventoryChanged()
      notify({ message: "Référence retirée de la cave. Son historique est conservé.", tone: "success" })
      setArchiveOpen(false)
      onArchived()
    } catch (caught) {
      setArchiveError(caught instanceof Error ? caught.message : "Impossible d’archiver cette référence.")
    } finally {
      setArchiving(false)
    }
  }

  return (
    <div className="aura-content vinora-bottle-detail">
      <BackButton onClick={onBack} />
      <div className="vinora-bottle-detail__actions">
        <div className="vinora-bottle-detail__action-group">
          <Button variant="outline" onClick={() => setPurchaseOpen(true)}>Ajouter un achat</Button>
          <Button variant="outline" onClick={() => onEdit(bottle)}>Modifier</Button>
          <Button variant="danger" onClick={() => setArchiveOpen(true)}>Supprimer</Button>
        </div>
      </div>
      <header className="vinora-bottle-detail__heading">
        <p className="aura-eyebrow">FICHE BOUTEILLE</p>
        <h1 className="aura-h1">{bottle.name}</h1>
        <p className="aura-muted">
          {[bottle.domaine, bottle.appellation, bottle.vintageYear ?? "Sans millésime"].filter(Boolean).join(" · ")}
        </p>
      </header>

      {bottle.labelAssetId ? (
        <figure className="vinora-bottle-detail__label">
          <img src={`/api/media/${bottle.labelAssetId}`} alt={`Étiquette de ${bottle.name}`} loading="lazy" />
          <figcaption className="aura-hint">Étiquette enregistrée dans votre cave privée.</figcaption>
        </figure>
      ) : null}

      <Card variant="hero" className="vinora-bottle-detail__hero">
        <div className="vinora-bottle-detail__hero-row">
          <div>
            <p className="aura-hero__eyebrow">PÉRIODE DE DÉGUSTATION</p>
            <p className="aura-h2">{bottle.drinkFromYear} — {bottle.drinkToYear}</p>
          </div>
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>
        <p className="aura-muted">
          Apogée : {peakStartYear} — {peakEndYear}. {status.description}
        </p>
        <p className="aura-muted">Une estimation modifiable ; le statut ne préjuge pas à lui seul de l’état du vin.</p>
        {bottle.quantityAvailable > 0 ? <Button onClick={() => setTastingOpen(true)}>Déguster une bouteille</Button> : null}
      </Card>

      <div className="vinora-dashboard__stats vinora-bottle-detail__stats">
        <Stat label="En stock" value={bottle.quantityAvailable} hint="bouteilles" />
        <Stat label="Couleur" value={colorLabel(bottle.color)} />
        <Stat label="Type" value={typeLabel(bottle.wineType)} />
      </div>

      <section className="vinora-dashboard__section" aria-labelledby="service-title">
        <h2 className="aura-h3" id="service-title">Service et préparation</h2>
        <Card variant="soft">
          <div className="aura-stack">
            <ListRow
              title="Sortie de cave"
              subtitle={`Cave à ${cellarTempC} °C · service à ${servingTempC} °C`}
              meta={preparation.shortText}
            />
            <p className="aura-muted">{preparation.text}</p>
            {decantingMinutes > 0 ? <ListRow title="Carafage conseillé" meta={`${decantingMinutes} min`} /> : null}
            {bottle.sommelierNote ? (
              <p className="aura-muted"><strong>Conseil du sommelier :</strong> {bottle.sommelierNote}</p>
            ) : null}
            {bottle.foodPairings && bottle.foodPairings.length > 0 ? (
              <p className="aura-muted"><strong>Accords mets-vins :</strong> {bottle.foodPairings.join(", ")}</p>
            ) : null}
          </div>
        </Card>
      </section>

      <section className="vinora-dashboard__section" aria-labelledby="origin-title">
        <h2 className="aura-h3" id="origin-title">Origine et cépages</h2>
        <p className="aura-muted">
          {[
            bottle.producer ? `Producteur : ${bottle.producer}` : null,
            bottle.region,
            bottle.country,
            bottle.grapes.length ? `Cépages : ${bottle.grapes.map((grape) => grape.name).join(", ")}` : null,
            bottle.alcoholByVolume != null ? `${bottle.alcoholByVolume} % vol` : null,
          ].filter(Boolean).join(" · ") || "Aucune précision d’origine renseignée."}
        </p>
      </section>

      {bottle.positions.length > 0 ? (
        <section className="vinora-dashboard__section" aria-labelledby="positions-title">
          <h2 className="aura-h3" id="positions-title">Emplacements et lots</h2>
          <div className="aura-stack">
            {bottle.positions.map((position) => (
              <ListRow
                key={position.id}
                className="vinora-bottle-detail__position-row"
                title={position.locationName}
                subtitle={`Achat du ${formatDate(position.purchasedOn)}${position.unitPriceCents == null ? "" : ` · ${formatCurrency(position.unitPriceCents)}/bt.`}`}
                meta={`${position.quantityAvailable} bt.`}
                trailing={position.quantityAvailable > 0 ? (
                  <div className="vinora-stock-actions">
                    <Button variant="ghost" size="sm" onClick={() => setStockOperation({ mode: "transfer", position })}>Déplacer</Button>
                    <Button variant="ghost" size="sm" onClick={() => setStockOperation({ mode: "adjustment", position })}>Corriger</Button>
                  </div>
                ) : undefined}
              />
            ))}
          </div>
        </section>
      ) : <p className="aura-muted">Aucun achat enregistré pour cette référence.</p>}

      <section className="vinora-dashboard__section" aria-labelledby="purchase-history-title">
        <h2 className="aura-h3" id="purchase-history-title">Historique des achats</h2>
        {bottle.purchaseHistory.length > 0 ? (
          <div className="aura-stack">
            {bottle.purchaseHistory.map((purchase) => (
              <ListRow
                key={purchase.id}
                title={`Achat du ${formatDate(purchase.purchasedOn)}`}
                subtitle={purchase.supplier ?? "Fournisseur non renseigné"}
                meta={`${purchase.quantityReceived} achetée${purchase.quantityReceived > 1 ? "s" : ""} · ${purchase.quantityAvailable} restante${purchase.quantityAvailable > 1 ? "s" : ""}`}
                trailing={purchase.unitPriceCents == null ? undefined : formatCurrency(purchase.unitPriceCents)}
              />
            ))}
          </div>
        ) : <p className="aura-muted">Les achats associés apparaîtront ici.</p>}
      </section>

      <section className="vinora-dashboard__section" aria-labelledby="tasting-history-title">
        <h2 className="aura-h3" id="tasting-history-title">Dégustations</h2>
        {bottle.tastingHistory.length > 0 ? (
          <div className="aura-stack">
            {bottle.tastingHistory.map((tasting) => (
              <ListRow
                key={tasting.id}
                title={formatDate(tasting.tastedAt)}
                subtitle={[tasting.pairing, tasting.comment].filter(Boolean).join(" · ") || "Sans commentaire"}
                meta={tasting.ratingTenths == null ? undefined : `${(tasting.ratingTenths / 10).toFixed(1)}/10`}
                trailing={`${tasting.quantityConsumed} bt.`}
              />
            ))}
          </div>
        ) : <p className="aura-muted">Aucune dégustation enregistrée.</p>}
      </section>

      <section className="vinora-dashboard__section" aria-labelledby="movements-title">
        <h2 className="aura-h3" id="movements-title">Mouvements de stock</h2>
        {bottle.movements.length > 0 ? (
          <div className="aura-stack">
            {bottle.movements.map((movement) => (
              <ListRow
                key={movement.id}
                title={movement.reason ?? movementLabel(movement.type)}
                subtitle={`${movement.locationName} · ${formatDate(movement.createdAt)}`}
                meta={`${movement.quantityDelta > 0 ? "+" : ""}${movement.quantityDelta} bt.`}
              />
            ))}
          </div>
        ) : <p className="aura-muted">Aucun mouvement enregistré.</p>}
      </section>

      <section className="vinora-dashboard__section" aria-labelledby="notes-title">
        <h2 className="aura-h3" id="notes-title">Notes personnelles</h2>
        <p className="aura-muted">{bottle.personalNotes || "Aucune note personnelle pour le moment."}</p>
        {bottle.barcodeEan ? <p className="aura-small">EAN · <span className="aura-num">{bottle.barcodeEan}</span></p> : null}
      </section>

      {bottle.quantityAvailable === 0 ? (
        <p className="aura-hint">Référence épuisée : sa fiche et son historique sont conservés.</p>
      ) : null}

      <Sheet
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        title="Supprimer cette référence ?"
        description="La référence disparaîtra de ta cave. Ses achats, dégustations et mouvements seront conservés ; le stock restant sera retiré et tracé."
        footer={(
          <>
            <Button variant="ghost" onClick={() => setArchiveOpen(false)} disabled={archiving}>Annuler</Button>
            <Button variant="danger" loading={archiving} onClick={() => void archiveBottle()}>Supprimer la référence</Button>
          </>
        )}
      >
        {archiveError ? <p role="alert" className="aura-error-text">{archiveError}</p> : null}
      </Sheet>
      <PurchaseFormSheet
        open={purchaseOpen}
        onClose={() => setPurchaseOpen(false)}
        onSaved={() => { setPurchaseOpen(false); onChanged() }}
        wineId={bottle.id}
        wineName={bottle.name}
        locations={locations}
      />
      <TastingFormSheet
        open={tastingOpen}
        onClose={() => setTastingOpen(false)}
        onSaved={() => { setTastingOpen(false); onChanged() }}
        wineId={bottle.id}
        wineName={bottle.name}
        positions={bottle.positions}
      />
      {stockOperation ? (
        <StockOperationSheet
          open
          mode={stockOperation.mode}
          source={stockOperation.position}
          locations={locations}
          onClose={() => setStockOperation(null)}
          onSaved={onChanged}
        />
      ) : null}
    </div>
  )
}

function defaultServingTemp(color: string, wineType: string) {
  if (wineType === "champagne" || wineType === "sparkling") return 8
  if (color === "red") return 16
  if (color === "white") return 10
  if (color === "rose") return 9
  return 10
}

function colorLabel(color: string) {
  return ({ red: "Rouge", white: "Blanc", rose: "Rosé", orange: "Orange", other: "Autre" } as Record<string, string>)[color] ?? "Autre"
}

function typeLabel(type: string) {
  return ({ still: "Tranquille", sparkling: "Effervescent", champagne: "Champagne", fortified: "Muté", sweet: "Doux", other: "Autre" } as Record<string, string>)[type] ?? "Autre"
}

function movementLabel(type: string) {
  return ({ receipt: "Réception", consume: "Dégustation", transfer_in: "Transfert entrant", transfer_out: "Transfert sortant", adjustment: "Correction" } as Record<string, string>)[type] ?? "Mouvement de stock"
}

function formatCurrency(cents: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100)
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value))
}
