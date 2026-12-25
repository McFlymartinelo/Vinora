import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Card, EmptyState, Skeleton } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { BACK_LEVEL, useBackLayer } from "../../shared/useBackLayer"
import { useTabletLayout } from "../../shared/useTabletLayout"
import { announceInventoryChanged } from "../../shared/app-events"
import { WINE_REGIONS } from "../../../lib/wine-regions"
import { BottleDetailPage } from "./BottleDetailPage"
import { BottleExitSheet } from "./BottleExitSheet"
import { BottleFormSheet, type BottleFormValue } from "./BottleFormSheet"
import { LocationManagerPage } from "../locations/LocationManagerPage"
import { DRINK_STATUS_LABELS, FAMILY_LABELS, FAMILY_ORDER, gaugePoint, gaugeSpan, wineFamily, yearScale, type DrinkStatus, type WineFamily, type YearScale } from "../../shared/wine-display"
import { CollectionSwitch } from "../spirits/CollectionSwitch"
const CellarConfigPage = lazy(() => import("../cellar/CellarConfigPage").then((module) => ({ default: module.CellarConfigPage })))
const Cellar3DPage = lazy(() => import("../cellar/Cellar3DPage").then((module) => ({ default: module.Cellar3DPage })))
const SpiritsPage = lazy(() => import("../spirits/SpiritsPage").then((module) => ({ default: module.SpiritsPage })))

type Color = "red" | "white" | "rose" | "orange" | "other"

interface BottleRow {
  id: number
  name: string
  domaine: string | null
  appellation: string | null
  region: string | null
  country: string | null
  color: Color
  wineType: string
  vintageYear: number | null
  drinkFromYear: number
  drinkToYear: number
  barcodeEan: string | null
  quantityAvailable: number
  drinkStatus: DrinkStatus
}

interface CellarSummary {
  currentYear: number
  references: number
  bottles: number
  byFamily: Partial<Record<WineFamily, { references: number; bottles: number }>>
  byStatus: Record<DrinkStatus, { references: number; bottles: number }>
}

type InventoryView = "list" | "grid" | "group"
const VIEW_STORAGE_KEY = "vinora.inventory.view"
const SORT_LABELS = {
  urgency: "Les plus urgentes d’abord",
  newest: "Récemment ajoutées d’abord",
  name: "Par nom",
  vintage: "Par millésime",
} as const
type InventorySort = keyof typeof SORT_LABELS

interface InventoryPageData {
  data: BottleRow[]
  page: { hasMore: boolean; nextCursor: string | null }
}

interface LocationRow {
  id: number
  name: string
  parentId: number | null
}

export function InventoryPage({
  initialSelectedId = null,
  initialDrinkStatus,
  initialBadge,
  initialView,
  initialTasting = false,
  onInitialSelectionHandled,
}: {
  initialSelectedId?: number | null
  initialDrinkStatus?: DrinkStatus
  initialBadge?: string
  initialView?: "config" | "locations"
  initialTasting?: boolean
  onInitialSelectionHandled?: () => void
}) {
  const [view, setView] = useState<InventoryView>(readStoredView)
  const [collection, setCollection] = useState<"wines" | "spirits">("wines")
  const [summary, setSummary] = useState<CellarSummary | null>(null)
  const [actionBottle, setActionBottle] = useState<BottleRow | null>(null)
  const [searchInput, setSearchInput] = useState("")
  const [search, setSearch] = useState("")
  const [family, setFamily] = useState<WineFamily | "">("")
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [drinkStatus, setDrinkStatus] = useState<string>(initialDrinkStatus ?? "")
  const [badge, setBadge] = useState(initialBadge ?? "")
  const [sort, setSort] = useState<InventorySort>("urgency")
  const [bottles, setBottles] = useState<BottleRow[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [locations, setLocations] = useState<LocationRow[]>([])
  const [showLocationManager, setShowLocationManager] = useState(initialView === "locations")
  const [showCellarConfig, setShowCellarConfig] = useState(initialView === "config")
  const [showCellar3D, setShowCellar3D] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<BottleFormValue | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(initialSelectedId)
  const [detailRevision, setDetailRevision] = useState(0)
  const [reloadRevision, setReloadRevision] = useState(0)
  const [exitBottle, setExitBottle] = useState<BottleRow | null>(null)
  const [deletingBottle, setDeletingBottle] = useState<BottleRow | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const requestNumber = useRef(0)
  const listScroll = useRef(0)
  const { notify } = useNotify()
  const tablet = useTabletLayout()

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 220)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const loadPage = useCallback(async (cursor?: string | null, append = false) => {
    const requestId = ++requestNumber.current
    if (append) setLoadingMore(true)
    else {
      setLoading(true)
      setError(null)
    }
    const params = new URLSearchParams({ limit: "30", sort })
    if (search) params.set("q", search)
    if (family) params.set("family", family)
    if (drinkStatus) params.set("drink_status", drinkStatus)
    if (badge) params.set("badge", badge)
    if (cursor) params.set("cursor", cursor)

    try {
      const response = await fetch(`/api/bottles?${params}`, {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Impossible de charger la cave.")
      if (requestId !== requestNumber.current) return
      const page = payload as InventoryPageData
      setBottles((current) => append ? [...current, ...page.data] : page.data)
      setNextCursor(page.page.nextCursor)
      setHasMore(page.page.hasMore)
    } catch (caught) {
      if (requestId !== requestNumber.current) return
      setError(caught instanceof Error ? caught.message : "Impossible de charger la cave.")
    } finally {
      if (requestId === requestNumber.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }, [badge, family, drinkStatus, search, sort])

  useEffect(() => {
    void loadPage()
  }, [loadPage, reloadRevision])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const response = await fetch("/api/bottles-summary", { credentials: "same-origin", headers: { Accept: "application/json" } })
        if (!response.ok) return
        const payload = await response.json() as { data: CellarSummary }
        if (!cancelled) setSummary(payload.data)
      } catch {
        // Le résumé est un confort : la liste reste utilisable sans lui.
      }
    })()
    return () => { cancelled = true }
  }, [reloadRevision])

  function changeView(next: InventoryView) {
    setView(next)
    try { window.localStorage.setItem(VIEW_STORAGE_KEY, next) } catch { /* stockage indisponible */ }
  }

  function toggleStatus(status: DrinkStatus) {
    setDrinkStatus((current) => current === status ? "" : status)
  }

  const loadLocations = useCallback(async () => {
    try {
      const response = await fetch("/api/locations", { credentials: "same-origin", headers: { Accept: "application/json" } })
      if (!response.ok) return
      const payload = await response.json() as { data: LocationRow[] }
      setLocations(payload.data)
    } catch {
      // L’inventaire reste consultable si le chargement des emplacements échoue.
    }
  }, [])

  useEffect(() => { void loadLocations() }, [loadLocations])
  useEffect(() => {
    if (initialSelectedId != null) setSelectedId(initialSelectedId)
  }, [initialSelectedId])

  function handleBottleSaved(id: number) {
    const isNew = editing == null
    setFormOpen(false)
    setEditing(null)
    setReloadRevision((value) => value + 1)
    if (!isNew) {
      setDetailRevision((value) => value + 1)
      return
    }
    // À côté de la liste, un filtre actif masquerait la référence qu’on vient d’ajouter.
    if (tablet) clearFilters()
    openDetail(id)
  }

  function clearFilters() {
    setSearchInput("")
    setSearch("")
    setFamily("")
    setDrinkStatus("")
    setBadge("")
  }

  function openDetail(id: number) {
    listScroll.current = document.querySelector(".aura-screen")?.scrollTop ?? 0
    // La demande venue de l’Accueil (« Ouvrir cette bouteille ») ne vaut que pour sa bouteille.
    if (id !== initialSelectedId) onInitialSelectionHandled?.()
    setSelectedId(id)
  }

  // La fiche s’ouvre en haut ; au retour, la liste reprend là où on l’avait laissée.
  // Sur tablette, la liste et la fiche défilent chacune de leur côté.
  const detailOpen = selectedId != null && !tablet
  useLayoutEffect(() => {
    document.querySelector(".aura-screen")?.scrollTo({ top: detailOpen ? 0 : listScroll.current })
  }, [detailOpen])

  function closeDetail() {
    setSelectedId(null)
    onInitialSelectionHandled?.()
  }

  function closeSubView() {
    setCollection("wines")
    setShowLocationManager(false)
    setShowCellarConfig(false)
    setShowCellar3D(false)
  }

  useBackLayer(collection === "spirits" || showLocationManager || showCellarConfig || showCellar3D, BACK_LEVEL.view, closeSubView)
  useBackLayer(collection === "wines" && detailOpen, BACK_LEVEL.detail, closeDetail)

  async function deleteBottle() {
    if (!deletingBottle || deleting) return
    setDeleting(true)
    setDeleteError(null)
    try {
      const response = await fetch(`/api/bottles/${deletingBottle.id}`, {
        method: "DELETE",
        credentials: "same-origin",
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Impossible de supprimer cette référence.")
      announceInventoryChanged()
      notify({ message: "Référence retirée de la cave. Son historique est conservé.", tone: "success" })
      if (deletingBottle.id === selectedId) closeDetail()
      setDeletingBottle(null)
      setReloadRevision((value) => value + 1)
    } catch (caught) {
      setDeleteError(caught instanceof Error ? caught.message : "Impossible de supprimer cette référence.")
    } finally {
      setDeleting(false)
    }
  }

  if (collection === "spirits") {
    return (
      <Suspense fallback={<div className="aura-content"><Skeleton lines={6} /></div>}>
        <SpiritsPage onSwitchToWines={() => setCollection("wines")} />
      </Suspense>
    )
  }

  function renderDetail(id: number) {
    return (
      <BottleDetailPage
        key={id}
        id={id}
        revision={detailRevision}
        locations={locations}
        embedded={tablet}
        initialTasting={initialTasting && id === initialSelectedId}
        onBack={closeDetail}
        onEdit={(bottle) => { setEditing(bottle); setFormOpen(true) }}
        onChanged={() => {
          // Le stock a pu changer l’ordre de la liste : on reste sur cette bouteille.
          setSelectedId(id)
          setDetailRevision((value) => value + 1)
          setReloadRevision((value) => value + 1)
        }}
        onArchived={() => { closeDetail(); setReloadRevision((value) => value + 1) }}
      />
    )
  }

  const formSheet = (
    <BottleFormSheet
      open={formOpen}
      onClose={() => setFormOpen(false)}
      locations={locations}
      initial={editing}
      onSaved={handleBottleSaved}
    />
  )

  if (selectedId != null && !tablet) return <>{renderDetail(selectedId)}{formSheet}</>

  if (showLocationManager) {
    return <LocationManagerPage onBack={() => setShowLocationManager(false)} onChanged={() => { void loadLocations() }} />
  }

  if (showCellarConfig) {
    return (
      <Suspense fallback={<div className="aura-content"><Skeleton lines={6} /></div>}>
        <CellarConfigPage onBack={() => setShowCellarConfig(false)} onChanged={() => { void loadLocations() }} />
      </Suspense>
    )
  }

  if (showCellar3D) {
    return (
      <Suspense fallback={<div className="aura-content"><Skeleton lines={6} /></div>}>
        <Cellar3DPage onBack={() => setShowCellar3D(false)} />
      </Suspense>
    )
  }

  const filtersActive = Boolean(search || family || drinkStatus || badge)
  const currentYear = summary?.currentYear ?? new Date().getFullYear()
  const scale = yearScale(bottles, currentYear)
  const shownBottles = bottles.reduce((total, bottle) => total + bottle.quantityAvailable, 0)

  // La fiche affichée à côté de la liste : la bouteille choisie, sinon la première
  // (la plus urgente par défaut), y compris quand un filtre écarte la sélection.
  const keepsSelection = selectedId != null && (!filtersActive || bottles.some((bottle) => bottle.id === selectedId))
  const paneId = !tablet ? null : keepsSelection ? selectedId : bottles[0]?.id ?? null
  // Trop étroite pour deux colonnes de cartes : la grille redevient une liste.
  const activeView = tablet && view === "grid" ? "list" : view
  const views = tablet ? (["list", "group"] as const) : (["list", "grid", "group"] as const)

  function renderCard(bottle: BottleRow) {
    return (
      <BottleCard
        key={bottle.id}
        bottle={bottle}
        currentYear={currentYear}
        scale={scale}
        selected={bottle.id === paneId}
        onOpen={() => openDetail(bottle.id)}
        onActions={() => setActionBottle(bottle)}
      />
    )
  }

  const collectionSwitch = (
    <CollectionSwitch
      value="wines"
      onChange={(next) => { if (next === "spirits") setCollection("spirits") }}
    />
  )

  const heading = (
    <div className="vinora-inventory__heading">
      <div>
        <p className="aura-eyebrow">VOTRE COLLECTION</p>
        <h1 className="aura-h1">Ma cave</h1>
      </div>
      <Button onClick={() => { setEditing(null); setFormOpen(true) }}>+ Ajouter un vin</Button>
    </div>
  )

  const stats = summary ? (
    <section className="vinora-cave-stats" aria-label="Résumé de la cave">
      <Card variant="hero" className="vinora-cave-stats__hero">
        <p className="aura-hero__eyebrow">EN CAVE</p>
        <p className="aura-hero__value">{summary.bottles}<small>bouteille{summary.bottles === 1 ? "" : "s"} · {summary.references} référence{summary.references === 1 ? "" : "s"}</small></p>
        {summary.bottles > 0 ? (
          <div className="vinora-cave-stats__split" aria-hidden="true">
            {FAMILY_ORDER.map((key) => {
              const entry = summary.byFamily[key]
              return entry && entry.bottles > 0
                ? <i key={key} data-color={key} style={{ width: `${(entry.bottles / summary.bottles) * 100}%` }} />
                : null
            })}
          </div>
        ) : null}
      </Card>
      {(["mature", "soon", "overdue"] as const).map((key) => (
        <button
          type="button"
          key={key}
          className="vinora-cave-stats__item"
          data-status={key}
          aria-pressed={drinkStatus === key}
          onClick={() => toggleStatus(key)}
        >
          <span className="aura-stat__label"><i aria-hidden="true" />{STATUS_SHORT[key]}</span>
          <span className="aura-stat__value aura-num">{summary.byStatus[key].bottles}<small>bt.</small></span>
        </button>
      ))}
    </section>
  ) : null

  const tiles = (
    <div className="vinora-cave-tiles">
      <button type="button" onClick={() => setShowCellar3D(true)}><CubeGlyph />Voir en 3D</button>
      <button type="button" onClick={() => setShowCellarConfig(true)}><ShelfGlyph />Mes étagères</button>
    </div>
  )

  const tools = (
    <div className="vinora-cave-tools">
      <div className="vinora-cave-search">
        <label>
          <SearchGlyph />
          <span className="aura-sr-only">Rechercher dans ma cave</span>
          <input type="search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Nom, domaine, appellation…" />
        </label>
        <button type="button" aria-label="Trier et changer l’affichage" onClick={() => setOptionsOpen(true)}><OptionsGlyph /></button>
      </div>
      <div className="vinora-cave-chips" role="group" aria-label="Type de vin">
        <button type="button" aria-pressed={family === ""} onClick={() => setFamily("")}>Tous{summary ? <em>{summary.references}</em> : null}</button>
        {FAMILY_ORDER.map((key) => {
          const entry = summary?.byFamily[key]
          if (!entry) return null
          return (
            <button type="button" key={key} data-color={key} aria-pressed={family === key} onClick={() => setFamily(family === key ? "" : key)}>
              <i aria-hidden="true" />{FAMILY_LABELS[key].one}<em>{entry.references}</em>
            </button>
          )
        })}
      </div>
      {badge ? (
        <div className="vinora-cave-chips" role="group" aria-label="Région">
          <button type="button" aria-pressed="true" onClick={() => setBadge("")}>
            Région : {WINE_REGIONS.find((region) => region.id === badge)?.label ?? badge} ✕
          </button>
        </div>
      ) : null}
    </div>
  )

  const subActions = (
    <div className="vinora-inventory__sub-actions">
      <p className="aura-small" aria-live="polite">
        {loading ? "Mise à jour…" : `${bottles.length} référence${bottles.length === 1 ? "" : "s"} · ${shownBottles} bouteille${shownBottles === 1 ? "" : "s"}`}{!loading && !filtersActive ? ` · ${SORT_LABELS[sort].toLowerCase()}` : ""}
      </p>
      {filtersActive ? (
        <Button variant="ghost" size="sm" onClick={clearFilters}>Effacer les filtres</Button>
      ) : null}
    </div>
  )

  const results = error ? (
    <div className="vinora-inventory__error" role="alert">
      <p>{error}</p>
      <Button variant="outline" size="sm" onClick={() => setReloadRevision((value) => value + 1)}>Réessayer</Button>
    </div>
  ) : loading && !(tablet && bottles.length > 0) ? (
    <div className="aura-stack" aria-live="polite" aria-busy="true">
      <Skeleton lines={3} height={56} />
      <Skeleton lines={3} height={56} />
      <span className="aura-sr-only">Chargement des bouteilles</span>
    </div>
  ) : bottles.length === 0 ? (
    <EmptyState
      title={filtersActive ? "Aucun vin ne correspond" : "Votre cave est encore vide"}
      description={filtersActive ? "Modifiez la recherche ou les filtres." : "Ajoutez une référence manuellement depuis ce bouton ou depuis le scanner."}
      action={<Button onClick={() => { setEditing(null); setFormOpen(true) }}>Ajouter un vin</Button>}
    />
  ) : activeView === "group" ? (
    <div className="vinora-cave-groups">
      {FAMILY_ORDER.map((key) => {
        const group = bottles.filter((bottle) => wineFamily(bottle.color, bottle.wineType) === key)
        if (group.length === 0) return null
        return (
          <section key={key} data-color={key}>
            <h2 className="vinora-cave-groups__title"><i aria-hidden="true" />{FAMILY_LABELS[key].many}<small>{group.length} réf. · {group.reduce((total, bottle) => total + bottle.quantityAvailable, 0)} bt.</small></h2>
            <div className="vinora-cave-list">{group.map(renderCard)}</div>
          </section>
        )
      })}
    </div>
  ) : (
    <div className={activeView === "grid" ? "vinora-cave-list vinora-cave-list--grid" : "vinora-cave-list"}>
      {bottles.map(renderCard)}
    </div>
  )

  const more = !loading && hasMore ? (
    <div className="vinora-inventory__more">
      <Button variant="outline" loading={loadingMore} onClick={() => nextCursor && void loadPage(nextCursor, true)}>
        Charger la suite
      </Button>
    </div>
  ) : null

  const sheets = (
    <>
      <Sheet open={optionsOpen} onClose={() => setOptionsOpen(false)} title="Trier et afficher">
        <div className="vinora-cave-options">
          <fieldset>
            <legend className="aura-label">Trier</legend>
            {(Object.keys(SORT_LABELS) as InventorySort[]).map((key) => (
              <label key={key}><input type="radio" name="cave-sort" checked={sort === key} onChange={() => setSort(key)} />{SORT_LABELS[key]}</label>
            ))}
          </fieldset>
          <div>
            <p className="aura-label">Affichage</p>
            <div className="vinora-cave-view" role="group" aria-label="Affichage">
              {views.map((key) => (
                <button type="button" key={key} aria-pressed={activeView === key} onClick={() => changeView(key)}>{VIEW_LABELS[key]}</button>
              ))}
            </div>
          </div>
          <label>
            <input type="checkbox" checked={drinkStatus === "too_young"} onChange={() => toggleStatus("too_young")} />
            Seulement les vins trop jeunes{summary ? ` (${summary.byStatus.too_young.references})` : ""}
          </label>
          <Button block onClick={() => setOptionsOpen(false)}>Voir la cave</Button>
        </div>
      </Sheet>
      {formSheet}
      {exitBottle ? (
        <BottleExitSheet
          open
          bottle={exitBottle}
          onClose={() => setExitBottle(null)}
          onSaved={() => { setDetailRevision((value) => value + 1); setReloadRevision((value) => value + 1) }}
        />
      ) : null}
      <Sheet
        open={actionBottle != null}
        onClose={() => setActionBottle(null)}
        title={actionBottle?.name ?? ""}
        description={actionBottle ? [actionBottle.domaine, actionBottle.vintageYear].filter(Boolean).join(" · ") || undefined : undefined}
      >
        {actionBottle ? (
          <div className="vinora-cave-actions">
            <Button
              variant="outline"
              disabled={actionBottle.quantityAvailable === 0}
              onClick={() => { setExitBottle(actionBottle); setActionBottle(null) }}
            >
              Sortir de la cave
            </Button>
            <Button variant="outline" onClick={() => { openDetail(actionBottle.id); setActionBottle(null) }}>Ouvrir la fiche</Button>
            <Button variant="danger" onClick={() => { setDeleteError(null); setDeletingBottle(actionBottle); setActionBottle(null) }}>Supprimer la référence</Button>
          </div>
        ) : null}
      </Sheet>
      <Sheet
        open={deletingBottle != null}
        onClose={() => { setDeletingBottle(null); setDeleteError(null) }}
        title="Supprimer cette référence ?"
        description={deletingBottle ? `${deletingBottle.name} disparaîtra de ta cave. Ses achats, dégustations et mouvements resteront conservés ; le stock restant sera retiré et tracé.` : undefined}
        footer={(
          <>
            <Button variant="ghost" onClick={() => { setDeletingBottle(null); setDeleteError(null) }} disabled={deleting}>Annuler</Button>
            <Button variant="danger" loading={deleting} onClick={() => void deleteBottle()}>Supprimer la référence</Button>
          </>
        )}
      >
        {deleteError ? <p className="aura-error-text" role="alert">{deleteError}</p> : null}
      </Sheet>
    </>
  )

  if (tablet) {
    return (
      <div className="vinora-inventory vinora-cave-split">
        <header className="vinora-cave-split__top">
          {collectionSwitch}
          {heading}
          {stats}
        </header>
        <section className="vinora-cave-split__list" aria-label="Bouteilles">
          {tools}
          {subActions}
          <div className="vinora-cave-split__items">
            {results}
            {more}
          </div>
          {tiles}
        </section>
        <section className="vinora-cave-split__card" aria-label="Fiche de la bouteille" key={paneId ?? "empty"}>
          {paneId != null ? renderDetail(paneId) : null}
        </section>
        {sheets}
      </div>
    )
  }

  return (
    <div className="aura-content vinora-inventory">
      {collectionSwitch}
      {heading}
      {stats}
      {tiles}
      {tools}
      {subActions}
      {results}
      {more}
      {sheets}
    </div>
  )
}

const STATUS_SHORT: Record<"mature" | "soon" | "overdue", string> = {
  mature: "À maturité",
  soon: "Bientôt",
  overdue: "À boire vite",
}

const VIEW_LABELS: Record<InventoryView, string> = {
  list: "Liste",
  grid: "Grille",
  group: "Couleur",
}

function readStoredView(): InventoryView {
  try {
    const value = window.localStorage.getItem(VIEW_STORAGE_KEY)
    if (value === "list" || value === "grid" || value === "group") return value
  } catch {
    // stockage indisponible : vue par défaut
  }
  return "list"
}

function BottleCard({ bottle, currentYear, scale, selected, onOpen, onActions }: {
  bottle: BottleRow
  currentYear: number
  scale: YearScale
  selected: boolean
  onOpen: () => void
  onActions: () => void
}) {
  const bar = gaugeSpan(bottle.drinkFromYear, bottle.drinkToYear, scale)
  const family = wineFamily(bottle.color, bottle.wineType)
  const meta = [bottle.domaine, bottle.vintageYear ?? "Sans millésime"].filter(Boolean).join(" · ")
  return (
    <article className="vinora-cave-card" data-color={family} data-status={bottle.drinkStatus} data-selected={selected || undefined}>
      <button type="button" aria-current={selected || undefined} className="vinora-cave-card__main" onClick={onOpen} aria-label={`Ouvrir la fiche de ${bottle.name}, ${bottle.quantityAvailable} en stock, ${DRINK_STATUS_LABELS[bottle.drinkStatus].toLowerCase()}`}>
        <span className="vinora-cave-card__glyph" aria-hidden="true">
          <svg viewBox="0 0 30 64">
            <path d="M12 2h6v6c0 3 1.5 4.5 3 7 2 3 3 5 3 9v36a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V24c0-4 1-6 3-9 1.5-2.5 3-4 3-7z" />
            <rect x="6" y="34" width="18" height="16" rx="2" className="vinora-cave-card__label" />
          </svg>
        </span>
        <span className="vinora-cave-card__body">
          <span className="vinora-cave-card__head">
            <strong className="aura-h3">{bottle.name}</strong>
            <span className="vinora-cave-card__qty aura-num">{bottle.quantityAvailable}<small>bt.</small></span>
          </span>
          <span className="vinora-cave-card__meta">{meta}</span>
          <span className="vinora-cave-card__meta">{[bottle.appellation, FAMILY_LABELS[family].one].filter(Boolean).join(" · ")}</span>
          <span className="vinora-cave-card__maturity">
            <span className="vinora-cave-card__bar" aria-hidden="true">
              <i style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />
              <b style={{ left: `${gaugePoint(currentYear, scale)}%` }} />
            </span>
            <span className="vinora-cave-card__years">
              <em>{DRINK_STATUS_LABELS[bottle.drinkStatus]}</em>
              <span>{bottle.drinkFromYear}–{bottle.drinkToYear}</span>
            </span>
          </span>
        </span>
      </button>
      <button type="button" className="vinora-cave-card__more" onClick={onActions} aria-label={`Actions pour ${bottle.name}`}>⋮</button>
    </article>
  )
}

function CubeGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />
    </svg>
  )
}

function ShelfGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 4v16M20 4v16M4 9h16M4 16h16" />
    </svg>
  )
}

function SearchGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM20 20l-4-4" />
    </svg>
  )
}

function OptionsGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h16M7 12h10M10 17h4" />
    </svg>
  )
}
