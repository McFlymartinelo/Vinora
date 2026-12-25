import { useEffect, useState } from "react"

type DetailTab = "summary" | "stock" | "tastings" | "history"
import { useNotify } from "../../aura/notify/react"
import { Badge, Button, Card, EmptyState, Skeleton } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { BackButton } from "../../BackButton"
import { BottleTile } from "../../shared/BottleGlyph"
import { PurchaseFormSheet } from "../purchases/PurchaseFormSheet"
import { TastingFormSheet, ratingWord, type TastingNotes } from "../tastings/TastingFormSheet"
import { StockOperationSheet } from "../stock/StockOperationSheet"
import type { BottleFormValue } from "./BottleFormSheet"
import { DRINK_STATUS_LABELS, drinkAdvice, shortDuration } from "../../shared/wine-display"
import { announceInventoryChanged } from "../../shared/app-events"
import { CoachMark } from "../onboarding/CoachMark"
import { useOnboarding } from "../onboarding/OnboardingProvider"
import { getPreparationAdvice } from "../../../lib/wineRules"

interface BottleDetail extends BottleFormValue {
  quantityAvailable: number
  drinkStatus: "too_young" | "mature" | "soon" | "overdue"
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
    notes: TastingNotes | null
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
  initialTasting = false,
  embedded = false,
  locations,
  onBack,
  onEdit,
  onChanged,
  onArchived,
}: {
  id: number
  revision: number
  /** Ouvre directement la feuille de dégustation (« Ouvrir cette bouteille » depuis l’Accueil). */
  initialTasting?: boolean
  /** Affichée à côté de la liste (tablette) : pas de retour, le menu rejoint les actions. */
  embedded?: boolean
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
  const [tastingOpen, setTastingOpen] = useState(initialTasting)
  const [menuOpen, setMenuOpen] = useState(false)
  const [tab, setTab] = useState<DetailTab>("summary")
  const [stockOperation, setStockOperation] = useState<{
    mode: "transfer" | "adjustment"
    position: BottleDetail["positions"][number]
  } | null>(null)
  const { notify } = useNotify()
  const onboarding = useOnboarding()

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
        {embedded ? null : <BackButton onClick={onBack} />}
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
        {embedded ? null : <BackButton onClick={onBack} />}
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
  const statusLabel = DRINK_STATUS_LABELS[bottle.drinkStatus]
  const hasPeak = peakStartYear !== bottle.drinkFromYear || peakEndYear !== bottle.drinkToYear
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

  const priced = bottle.purchaseHistory.filter((purchase) => purchase.unitPriceCents != null)
  const pricedBottles = priced.reduce((total, purchase) => total + purchase.quantityReceived, 0)
  const averagePriceCents = pricedBottles > 0
    ? priced.reduce((total, purchase) => total + (purchase.unitPriceCents ?? 0) * purchase.quantityReceived, 0) / pricedBottles
    : null
  const lots = bottle.positions.filter((position) => position.quantityAvailable > 0)
  const place = placeOf(lots.map((position) => position.locationName))
  const gaugeMin = Math.min(bottle.drinkFromYear, currentYear) - 1
  const gaugeSpan = Math.max(1, Math.max(bottle.drinkToYear, currentYear) + 1 - gaugeMin)
  const gaugePos = (year: number) => Math.max(0, Math.min(100, ((year - gaugeMin) / gaugeSpan) * 100))
  const tabs: Array<{ id: DetailTab; label: string; count?: number }> = [
    { id: "summary", label: "Résumé" },
    { id: "stock", label: "Stock", count: lots.length },
    { id: "tastings", label: "Dégustations", count: bottle.tastingHistory.length },
    { id: "history", label: "Historique" },
  ]
  const hasService = bottle.sommelierNote || (bottle.foodPairings && bottle.foodPairings.length > 0)

  const menuButton = (
    <button type="button" className="vinora-fiche__menu" aria-label="Plus d’actions" onClick={() => setMenuOpen(true)}>⋯</button>
  )

  const guideSteps = onboarding.state?.steps
  const guideReady = Boolean(guideSteps?.cellar && guideSteps.bottle && guideSteps.placed)

  return (
    <div className="aura-content vinora-bottle-detail vinora-fiche">
      {onboarding.focus === "guard" && onboarding.active && !tastingOpen && !purchaseOpen && !menuOpen ? (
        <CoachMark
          selector='[data-tour="guard-window"]'
          eyebrow="Étape 4"
          title="Quand la boire ?"
          text={`La barre montre la fenêtre de garde de ce vin et où nous en sommes aujourd’hui. Le statut « ${statusLabel} » est toujours écrit en toutes lettres, et les années restent modifiables. Quand vous l’ouvrez, « Déguster » retire la bouteille du stock et garde votre note.`}
          progress="5 / 5"
          primaryLabel={guideReady ? "Terminer" : "Compris"}
          onPrimary={() => {
            void onboarding.update({ guardSeen: true })
            onboarding.setFocus(guideReady ? "finished" : null)
          }}
          onSkip={onboarding.skip}
        />
      ) : null}
      {embedded ? null : (
        <div className="vinora-fiche__bar">
          <BackButton onClick={onBack} />
          {menuButton}
        </div>
      )}

      <Card variant="hero" className="vinora-fiche__hero" data-color={bottle.color}>
        <div className="vinora-fiche__hero-top">
          <div className="vinora-fiche__hero-main">
            <span className="vinora-hero-pill" data-status={bottle.drinkStatus}><i aria-hidden="true" />{statusLabel.toUpperCase()}</span>
            <h1 className="vinora-fiche__name">{bottle.name}</h1>
            <p className="aura-hero__meta">{[bottle.domaine ?? bottle.producer, bottle.vintageYear ?? "Sans millésime"].filter(Boolean).join(" · ")}</p>
            <p className="aura-hero__meta">{[bottle.appellation, bottle.region, colorLabel(bottle.color)].filter(Boolean).join(" · ")}</p>
          </div>
          {bottle.labelAssetId ? (
            <img className="vinora-fiche__label" src={`/api/media/${bottle.labelAssetId}`} alt={`Étiquette de ${bottle.name}`} loading="lazy" />
          ) : (
            <BottleTile color={bottle.color} className="vinora-fiche__label vinora-fiche__label--tile" />
          )}
        </div>
        <div className="vinora-fiche__gauge" data-tour="guard-window">
          <div className="vinora-fiche__gauge-track" role="img" aria-label={`Fenêtre de garde ${bottle.drinkFromYear} à ${bottle.drinkToYear}, apogée ${peakStartYear} à ${peakEndYear}`}>
            <i className="vinora-fiche__gauge-window" style={{ left: `${gaugePos(bottle.drinkFromYear)}%`, width: `${Math.max(2, gaugePos(bottle.drinkToYear) - gaugePos(bottle.drinkFromYear))}%` }} />
            <i className="vinora-fiche__gauge-peak" style={{ left: `${gaugePos(peakStartYear)}%`, width: `${Math.max(2, gaugePos(peakEndYear) - gaugePos(peakStartYear))}%` }} />
            <b className="vinora-fiche__gauge-now" style={{ left: `${gaugePos(currentYear)}%` }} />
          </div>
          <div className="vinora-fiche__gauge-labels"><span>Garde {bottle.drinkFromYear}–{bottle.drinkToYear}</span>{hasPeak ? <span><i data-kind="peak" />Apogée {peakStartYear}–{peakEndYear}</span> : null}</div>
          <p>{drinkAdvice(bottle.drinkStatus, bottle.drinkFromYear, bottle.drinkToYear, currentYear)}</p>
        </div>
      </Card>

      <div className="vinora-fiche__stats">
        <div><span className="aura-stat__label">En stock</span><strong className="aura-stat__value aura-num">{bottle.quantityAvailable}<small>bt.</small></strong></div>
        <div><span className="aura-stat__label">{place.label}</span><strong className="aura-stat__value vinora-fiche__place">{place.value}</strong></div>
        <div><span className="aura-stat__label">Prix moyen</span><strong className="aura-stat__value aura-num">{averagePriceCents == null ? "—" : formatCurrency(Math.round(averagePriceCents))}</strong></div>
      </div>

      <div className="vinora-cave-chips vinora-fiche__tabs" role="group" aria-label="Sections de la fiche">
        {tabs.map((item) => (
          <button type="button" key={item.id} aria-pressed={tab === item.id} onClick={() => setTab(item.id)}>
            {item.label}{item.count ? <em>{item.count}</em> : null}
          </button>
        ))}
      </div>

      {tab === "summary" ? (
        <div className="vinora-fiche__pane">
          <section aria-labelledby="service-title">
            <h2 className="vinora-fiche__lbl" id="service-title">Service et préparation</h2>
            <div className="vinora-fiche__service">
              <div><strong className="aura-num">{servingTempC} °C</strong><small>service</small></div>
              <div><strong className="aura-num">{preparation.cellarExitMinutes > 0 ? `${shortDuration(preparation.cellarExitMinutes)} avant` : "Au dernier moment"}</strong><small>sortie de cave</small></div>
              <div><strong className="aura-num">{decantingMinutes > 0 ? shortDuration(decantingMinutes) : "Non"}</strong><small>carafage</small></div>
            </div>
            <p className="aura-muted vinora-fiche__text">Cave à {cellarTempC} °C. {preparation.text}</p>
            {bottle.sommelierNote ? (
              <div className="vinora-fiche__note"><span className="aura-eyebrow">CONSEIL DU SOMMELIER</span><p>{bottle.sommelierNote}</p></div>
            ) : null}
          </section>

          {bottle.foodPairings && bottle.foodPairings.length > 0 ? (
            <section aria-labelledby="pairings-title">
              <h2 className="vinora-fiche__lbl" id="pairings-title">Accords mets-vins</h2>
              <ul className="vinora-fiche__chips">{bottle.foodPairings.map((pairing) => <li key={pairing}>{pairing}</li>)}</ul>
            </section>
          ) : null}

          <section aria-labelledby="origin-title">
            <h2 className="vinora-fiche__lbl" id="origin-title">Origine et cépages</h2>
            {[bottle.producer, bottle.region, bottle.country, bottle.grapes.length, bottle.alcoholByVolume].some((value) => value != null && value !== 0 && value !== "") ? (
              <dl className="vinora-fiche__kv">
                {bottle.producer ? <><dt>Producteur</dt><dd>{bottle.producer}</dd></> : null}
                {bottle.region || bottle.country ? <><dt>Région</dt><dd>{[bottle.region, bottle.country].filter(Boolean).join(", ")}</dd></> : null}
                {bottle.grapes.length > 0 ? <><dt>Cépages</dt><dd>{bottle.grapes.map((grape) => grape.name).join(", ")}</dd></> : null}
                {bottle.alcoholByVolume != null ? <><dt>Alcool</dt><dd>{bottle.alcoholByVolume} % vol</dd></> : null}
                <dt>Type</dt><dd>{typeLabel(bottle.wineType)}</dd>
              </dl>
            ) : <p className="aura-muted">Aucune précision d’origine renseignée.</p>}
          </section>

          <section aria-labelledby="notes-title">
            <h2 className="vinora-fiche__lbl" id="notes-title">Notes personnelles</h2>
            <p className="aura-muted">{bottle.personalNotes || "Aucune note personnelle pour le moment."}</p>
            {bottle.barcodeEan ? <p className="aura-small">EAN · <span className="aura-num">{bottle.barcodeEan}</span></p> : null}
          </section>

          <p className="aura-hint">{hasService ? "" : "Aucun conseil de service enregistré. "}La fenêtre de garde est une estimation modifiable ; elle ne préjuge pas à elle seule de l’état du vin.</p>
          {bottle.quantityAvailable === 0 ? <p className="aura-hint">Référence épuisée : sa fiche et son historique sont conservés.</p> : null}
        </div>
      ) : null}

      {tab === "stock" ? (
        <div className="vinora-fiche__pane">
          <section aria-labelledby="positions-title">
            <h2 className="vinora-fiche__lbl" id="positions-title">Emplacements et lots</h2>
            {bottle.positions.length > 0 ? (
              <div className="vinora-fiche__lots">
                {bottle.positions.map((position) => (
                  <article className="vinora-fiche__lot" key={position.id}>
                    <div className="vinora-fiche__lot-top">
                      <div>
                        <strong>{position.locationName}</strong>
                        <small>Achat du {formatDate(position.purchasedOn)}{position.unitPriceCents == null ? "" : ` · ${formatCurrency(position.unitPriceCents)}/bt.`}</small>
                      </div>
                      <span className="vinora-fiche__lot-qty aura-num">{position.quantityAvailable}<small>bt.</small></span>
                    </div>
                    {position.quantityAvailable > 0 ? (
                      <div className="vinora-fiche__lot-actions">
                        <Button variant="outline" size="sm" block onClick={() => setStockOperation({ mode: "transfer", position })}>Déplacer</Button>
                        <Button variant="outline" size="sm" block onClick={() => setStockOperation({ mode: "adjustment", position })}>Corriger</Button>
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
            ) : <p className="aura-muted">Aucun achat enregistré pour cette référence.</p>}
            <Button variant="outline" block onClick={() => setPurchaseOpen(true)}>+ Ajouter un achat</Button>
          </section>

          <section aria-labelledby="purchase-history-title">
            <h2 className="vinora-fiche__lbl" id="purchase-history-title">Historique des achats</h2>
            {bottle.purchaseHistory.length > 0 ? (
              <ul className="vinora-fiche__rows">
                {bottle.purchaseHistory.map((purchase) => (
                  <li key={purchase.id}>
                    <div><span>Achat du {formatDate(purchase.purchasedOn)}</span><small>{purchase.supplier ?? "Fournisseur non renseigné"}</small></div>
                    <div className="vinora-fiche__rows-right">
                      <span>{purchase.quantityReceived} achetée{purchase.quantityReceived > 1 ? "s" : ""}</span>
                      <small>{purchase.unitPriceCents == null ? `${purchase.quantityAvailable} restante${purchase.quantityAvailable > 1 ? "s" : ""}` : `${formatCurrency(purchase.unitPriceCents)} · ${purchase.quantityAvailable} restante${purchase.quantityAvailable > 1 ? "s" : ""}`}</small>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="aura-muted">Les achats associés apparaîtront ici.</p>}
          </section>
        </div>
      ) : null}

      {tab === "tastings" ? (
        <div className="vinora-fiche__pane">
          {bottle.tastingHistory.length > 0 ? (
            <>
              <TastingAverage history={bottle.tastingHistory} />
              <div className="vinora-tasting-list">
                {bottle.tastingHistory.map((tasting) => {
                  const tags = tasting.notes ? [...tasting.notes.nose, ...tasting.notes.palate, ...tasting.notes.finish] : []
                  return (
                    <article className="vinora-tasting-card" key={tasting.id}>
                      <div className="vinora-tasting-card__head">
                        <span className="aura-muted">{formatDate(tasting.tastedAt)} · {tasting.quantityConsumed} bt.</span>
                        {tasting.ratingTenths == null ? null : (
                          <strong className="vinora-tasting-card__score aura-num" data-level={tasting.ratingTenths >= 75 ? "high" : "mid"}>
                            {(tasting.ratingTenths / 10).toFixed(1).replace(".", ",")}
                          </strong>
                        )}
                      </div>
                      {tags.length > 0 ? (
                        <ul className="vinora-tasting-card__tags">{tags.map((tag) => <li key={tag}>{tag}</li>)}</ul>
                      ) : null}
                      {tasting.comment ? <p>{tasting.comment}</p> : null}
                      {tasting.pairing ? <p className="aura-muted">Avec : {tasting.pairing}</p> : null}
                    </article>
                  )
                })}
              </div>
            </>
          ) : <p className="aura-muted">Aucune dégustation enregistrée.</p>}
        </div>
      ) : null}

      {tab === "history" ? (
        <div className="vinora-fiche__pane">
          <section aria-labelledby="movements-title">
            <h2 className="vinora-fiche__lbl" id="movements-title">Mouvements de stock</h2>
            {bottle.movements.length > 0 ? (
              <ul className="vinora-fiche__rows">
                {bottle.movements.map((movement) => (
                  <li key={movement.id}>
                    <div><span>{movement.reason ?? movementLabel(movement.type)}</span><small>{movement.locationName} · {formatDate(movement.createdAt)}</small></div>
                    <div className="vinora-fiche__rows-right">
                      <span className={movement.quantityDelta > 0 ? "vinora-fiche__plus" : "vinora-fiche__minus"}>{movement.quantityDelta > 0 ? "+ " : "− "}{Math.abs(movement.quantityDelta)} bt.</span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="aura-muted">Aucun mouvement enregistré.</p>}
          </section>
        </div>
      ) : null}

      <div className="vinora-fiche__cta">
        {embedded ? menuButton : null}
        <button type="button" className="vinora-fiche__buy" aria-label="Ajouter un achat" onClick={() => setPurchaseOpen(true)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          {bottle.quantityAvailable > 0 ? "Achat" : "Ajouter un achat"}
        </button>
        {bottle.quantityAvailable > 0 ? (
          <button type="button" className="vinora-fiche__taste" onClick={() => setTastingOpen(true)}>
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 3h10l.6 5a5.6 5.6 0 0 1-11.2 0zM12 14v7M8 21h8M6.6 9h10.8" /></svg>
            Déguster
          </button>
        ) : null}
      </div>

      <Sheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title={bottle.name}
        className="vinora-form-sheet"
      >
        <div className="vinora-cave-actions">
          <Button variant="outline" onClick={() => { setMenuOpen(false); onEdit(bottle) }}>Modifier la fiche</Button>
          <Button variant="outline" onClick={() => { setMenuOpen(false); setPurchaseOpen(true) }}>Ajouter un achat</Button>
          <Button variant="danger" onClick={() => { setMenuOpen(false); setArchiveOpen(true) }}>Supprimer la référence</Button>
        </div>
      </Sheet>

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

function placeOf(names: string[]): { label: string; value: string } {
  const unique = [...new Set(names)]
  if (unique.length === 0) return { label: "Emplacement", value: "—" }
  if (unique.length > 1) return { label: "Rangé dans", value: `${unique.length} endroits` }
  const shelf = /^étagère\s+(.+)$/i.exec(unique[0]!)
  return shelf ? { label: "Étagère", value: /^\d+$/.test(shelf[1]!) ? `n° ${shelf[1]}` : shelf[1]! } : { label: "Emplacement", value: unique[0]! }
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

function TastingAverage({ history }: { history: Array<{ ratingTenths: number | null }> }) {
  const rated = history.filter((entry): entry is { ratingTenths: number } => entry.ratingTenths != null)
  if (rated.length === 0) return null
  const average = rated.reduce((total, entry) => total + entry.ratingTenths, 0) / rated.length
  const buckets = [
    { label: "9–10", count: rated.filter((entry) => entry.ratingTenths >= 90).length },
    { label: "7–8,9", count: rated.filter((entry) => entry.ratingTenths >= 70 && entry.ratingTenths < 90).length },
    { label: "< 7", count: rated.filter((entry) => entry.ratingTenths < 70).length },
  ]
  return (
    <div className="vinora-tasting-average">
      <p className="vinora-tasting-average__num aura-num">{(average / 10).toFixed(1).replace(".", ",")}<small>/10</small></p>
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
