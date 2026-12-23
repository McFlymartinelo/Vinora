import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Card, EmptyState, Input, Select, Skeleton } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { BACK_LEVEL, useBackLayer } from "../../shared/useBackLayer"
import { announceInventoryChanged } from "../../shared/app-events"
import { WINE_REGIONS } from "../../../lib/wine-regions"
import { BottleDetailPage } from "./BottleDetailPage"
import { BottleExitSheet } from "./BottleExitSheet"
import { BottleFormSheet, type BottleFormValue } from "./BottleFormSheet"
import { LocationManagerPage } from "../locations/LocationManagerPage"
import { CollectionSwitch } from "../spirits/CollectionSwitch"
const CellarConfigPage = lazy(() => import("../cellar/CellarConfigPage").then((module) => ({ default: module.CellarConfigPage })))
const Cellar3DPage = lazy(() => import("../cellar/Cellar3DPage").then((module) => ({ default: module.Cellar3DPage })))
const SpiritsPage = lazy(() => import("../spirits/SpiritsPage").then((module) => ({ default: module.SpiritsPage })))

type DrinkStatus = "too_young" | "mature" | "soon" | "overdue"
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
  byColor: Partial<Record<Color, { references: number; bottles: number }>>
  byStatus: Record<DrinkStatus, { references: number; bottles: number }>
}

type InventoryView = "list" | "grid" | "group"
const VIEW_STORAGE_KEY = "vinora.inventory.view"
const COLOR_ORDER: Color[] = ["red", "white", "rose", "orange", "other"]
const STATUS_ORDER: DrinkStatus[] = ["too_young", "mature", "soon", "overdue"]

interface InventoryPageData {
  data: BottleRow[]
  page: { hasMore: boolean; nextCursor: string | null }
}

interface LocationRow {
  id: number
  name: string
  parentId: number | null
}

const STATUS_LABELS: Record<DrinkStatus, string> = {
  too_young: "Trop jeune",
  mature: "À maturité",
  soon: "À boire bientôt",
  overdue: "À boire vite",
}

const COLOR_LABELS: Record<Color, string> = {
  red: "Rouge",
  white: "Blanc",
  rose: "Rosé",
  orange: "Orange",
  other: "Autre",
}

export function InventoryPage({
  initialSelectedId = null,
  initialDrinkStatus,
  initialBadge,
  initialView,
  onInitialSelectionHandled,
}: {
  initialSelectedId?: number | null
  initialDrinkStatus?: DrinkStatus
  initialBadge?: string
  initialView?: "config" | "locations"
  onInitialSelectionHandled?: () => void
}) {
  const [view, setView] = useState<InventoryView>(readStoredView)
  const [collection, setCollection] = useState<"wines" | "spirits">("wines")
  const [summary, setSummary] = useState<CellarSummary | null>(null)
  const [actionBottle, setActionBottle] = useState<BottleRow | null>(null)
  const [searchInput, setSearchInput] = useState("")
  const [search, setSearch] = useState("")
  const [color, setColor] = useState("")
  const [drinkStatus, setDrinkStatus] = useState<string>(initialDrinkStatus ?? "")
  const [badge, setBadge] = useState(initialBadge ?? "")
  const [sort, setSort] = useState("newest")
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
  const { notify } = useNotify()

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
    if (color) params.set("color", color)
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
  }, [badge, color, drinkStatus, search, sort])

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
    setFormOpen(false)
    setEditing(null)
    setReloadRevision((value) => value + 1)
    if (selectedId != null) setDetailRevision((value) => value + 1)
    else setSelectedId(id)
  }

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
  useBackLayer(collection === "wines" && selectedId != null, BACK_LEVEL.detail, closeDetail)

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

  if (selectedId != null) {
    return (
      <>
        <BottleDetailPage
          id={selectedId}
          revision={detailRevision}
          locations={locations}
          onBack={closeDetail}
          onEdit={(bottle) => { setEditing(bottle); setFormOpen(true) }}
          onChanged={() => {
            setDetailRevision((value) => value + 1)
            setReloadRevision((value) => value + 1)
          }}
          onArchived={() => { setSelectedId(null); onInitialSelectionHandled?.(); setReloadRevision((value) => value + 1) }}
        />
        <BottleFormSheet
          open={formOpen}
          onClose={() => setFormOpen(false)}
          locations={locations}
          initial={editing}
          onSaved={handleBottleSaved}
        />
      </>
    )
  }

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

  const filtersActive = Boolean(search || color || drinkStatus || badge)
  const shownBottles = bottles.reduce((total, bottle) => total + bottle.quantityAvailable, 0)

  function renderCard(bottle: BottleRow) {
    return (
      <BottleCard
        key={bottle.id}
        bottle={bottle}
        currentYear={summary?.currentYear ?? new Date().getFullYear()}
        onOpen={() => setSelectedId(bottle.id)}
        onActions={() => setActionBottle(bottle)}
      />
    )
  }

  return (
    <div className="aura-content vinora-inventory">
      <CollectionSwitch
        value="wines"
        onChange={(next) => { if (next === "spirits") setCollection("spirits") }}
      />
      <div className="vinora-inventory__heading">
        <div>
          <p className="aura-eyebrow">VOTRE COLLECTION</p>
          <h1 className="aura-h1">Ma cave</h1>
        </div>
        <Button onClick={() => { setEditing(null); setFormOpen(true) }}>+ Ajouter un vin</Button>
      </div>

      {summary ? (
        <section className="vinora-cave-stats" aria-label="Résumé de la cave">
          <Card variant="hero" className="vinora-cave-stats__hero">
            <p className="aura-hero__eyebrow">EN CAVE</p>
            <p className="aura-hero__value">{summary.bottles}<small>bouteille{summary.bottles === 1 ? "" : "s"} · {summary.references} référence{summary.references === 1 ? "" : "s"}</small></p>
            {summary.bottles > 0 ? (
              <div className="vinora-cave-stats__split" aria-hidden="true">
                {COLOR_ORDER.map((key) => {
                  const entry = summary.byColor[key]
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
      ) : null}

      <div className="vinora-cave-tiles">
        <button type="button" onClick={() => setShowCellar3D(true)}><span aria-hidden="true">◧</span>Voir en 3D</button>
        <button type="button" onClick={() => setShowCellarConfig(true)}><span aria-hidden="true">⚙</span>Configurer ma cave</button>
        <button type="button" onClick={() => setShowLocationManager(true)}><span aria-hidden="true">⌖</span>Emplacements</button>
      </div>

      <div className="vinora-cave-tools">
        <div className="vinora-cave-tools__row">
          <Input
            label="Rechercher"
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Nom, domaine, appellation…"
          />
        </div>
        <div className="vinora-cave-tools__row vinora-cave-tools__row--split">
          <Select label="Trier" value={sort} onChange={(event) => setSort(event.target.value)}>
            <option value="newest">Récemment ajoutés</option>
            <option value="name">Nom</option>
            <option value="vintage">Millésime</option>
          </Select>
          <div className="vinora-cave-view" role="group" aria-label="Affichage">
            {(["list", "grid", "group"] as const).map((key) => (
              <button type="button" key={key} aria-pressed={view === key} onClick={() => changeView(key)}>{VIEW_LABELS[key]}</button>
            ))}
          </div>
        </div>
        <div className="vinora-cave-chips" role="group" aria-label="Couleur">
          <button type="button" aria-pressed={color === ""} onClick={() => setColor("")}>Tous{summary ? <em>{summary.references}</em> : null}</button>
          {COLOR_ORDER.map((key) => {
            const entry = summary?.byColor[key]
            if (summary && !entry) return null
            return (
              <button type="button" key={key} data-color={key} aria-pressed={color === key} onClick={() => setColor(color === key ? "" : key)}>
                <i aria-hidden="true" />{COLOR_LABELS[key]}{entry ? <em>{entry.references}</em> : null}
              </button>
            )
          })}
        </div>
        <div className="vinora-cave-chips vinora-cave-chips--status" role="group" aria-label="Garde">
          <button type="button" aria-pressed={drinkStatus === ""} onClick={() => setDrinkStatus("")}>Toute la garde</button>
          {STATUS_ORDER.map((key) => (
            <button type="button" key={key} aria-pressed={drinkStatus === key} onClick={() => toggleStatus(key)}>
              {STATUS_LABELS[key]}{summary ? <em>{summary.byStatus[key].references}</em> : null}
            </button>
          ))}
        </div>
        {badge ? (
          <div className="vinora-cave-chips" role="group" aria-label="Région">
            <button type="button" aria-pressed="true" onClick={() => setBadge("")}>
              Région : {WINE_REGIONS.find((region) => region.id === badge)?.label ?? badge} ✕
            </button>
          </div>
        ) : null}
      </div>

      <div className="vinora-inventory__sub-actions">
        <p className="aura-small" aria-live="polite">
          {loading ? "Mise à jour…" : `${bottles.length} référence${bottles.length === 1 ? "" : "s"} · ${shownBottles} bouteille${shownBottles === 1 ? "" : "s"}`}
        </p>
        {filtersActive ? (
          <Button variant="ghost" size="sm" onClick={() => { setSearchInput(""); setSearch(""); setColor(""); setDrinkStatus(""); setBadge("") }}>Effacer les filtres</Button>
        ) : null}
      </div>

      {error ? (
        <div className="vinora-inventory__error" role="alert">
          <p>{error}</p>
          <Button variant="outline" size="sm" onClick={() => setReloadRevision((value) => value + 1)}>Réessayer</Button>
        </div>
      ) : loading ? (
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
      ) : view === "group" ? (
        <div className="vinora-cave-groups">
          {COLOR_ORDER.map((key) => {
            const group = bottles.filter((bottle) => bottle.color === key)
            if (group.length === 0) return null
            return (
              <section key={key} data-color={key}>
                <h2 className="vinora-cave-groups__title"><i aria-hidden="true" />{COLOR_LABELS[key]}<small>{group.length} réf. · {group.reduce((total, bottle) => total + bottle.quantityAvailable, 0)} bt.</small></h2>
                <div className="vinora-cave-list">{group.map(renderCard)}</div>
              </section>
            )
          })}
        </div>
      ) : (
        <div className={view === "grid" ? "vinora-cave-list vinora-cave-list--grid" : "vinora-cave-list"}>
          {bottles.map(renderCard)}
        </div>
      )}

      {!loading && hasMore ? (
        <div className="vinora-inventory__more">
          <Button variant="outline" loading={loadingMore} onClick={() => nextCursor && void loadPage(nextCursor, true)}>
            Charger la suite
          </Button>
        </div>
      ) : null}

      <BottleFormSheet
        open={formOpen}
        onClose={() => setFormOpen(false)}
        locations={locations}
        initial={editing}
        onSaved={handleBottleSaved}
      />
      {exitBottle ? (
        <BottleExitSheet
          open
          bottle={exitBottle}
          onClose={() => setExitBottle(null)}
          onSaved={() => setReloadRevision((value) => value + 1)}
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
            <Button variant="outline" onClick={() => { setSelectedId(actionBottle.id); setActionBottle(null) }}>Ouvrir la fiche</Button>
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
    </div>
  )
}

const STATUS_SHORT: Record<"mature" | "soon" | "overdue", string> = {
  mature: "À maturité",
  soon: "À boire bientôt",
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

function BottleCard({ bottle, currentYear, onOpen, onActions }: {
  bottle: BottleRow
  currentYear: number
  onOpen: () => void
  onActions: () => void
}) {
  const min = Math.min(bottle.drinkFromYear, currentYear) - 2
  const max = Math.max(bottle.drinkToYear, currentYear) + 2
  const span = Math.max(1, max - min)
  const position = (year: number) => ((year - min) / span) * 100
  const left = position(bottle.drinkFromYear)
  const width = position(bottle.drinkToYear) - left
  const meta = [bottle.domaine, bottle.vintageYear ?? "Sans millésime"].filter(Boolean).join(" · ")
  return (
    <article className="vinora-cave-card" data-color={bottle.color} data-status={bottle.drinkStatus}>
      <button type="button" className="vinora-cave-card__main" onClick={onOpen} aria-label={`Ouvrir la fiche de ${bottle.name}`}>
        <span className="vinora-cave-card__glyph" aria-hidden="true">
          <svg viewBox="0 0 30 64">
            <path d="M12 2h6v6c0 3 1.5 4.5 3 7 2 3 3 5 3 9v36a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V24c0-4 1-6 3-9 1.5-2.5 3-4 3-7z" />
            <rect x="6" y="34" width="18" height="16" rx="2" className="vinora-cave-card__label" />
          </svg>
        </span>
        <span className="vinora-cave-card__body">
          <strong className="aura-h3">{bottle.name}</strong>
          <span className="vinora-cave-card__meta">{meta}</span>
          <span className="vinora-cave-card__meta">{[bottle.appellation, COLOR_LABELS[bottle.color]].filter(Boolean).join(" · ")}</span>
          <span className="vinora-cave-card__maturity">
            <span className="vinora-cave-card__bar" aria-hidden="true">
              <i style={{ left: `${left}%`, width: `${Math.max(2, width)}%` }} />
              <b style={{ left: `${position(currentYear)}%` }} />
            </span>
            <span className="vinora-cave-card__years">
              <span>{bottle.drinkFromYear}</span>
              <em>{STATUS_LABELS[bottle.drinkStatus]}</em>
              <span>{bottle.drinkToYear}</span>
            </span>
          </span>
        </span>
      </button>
      <div className="vinora-cave-card__side">
        <span className="vinora-cave-card__qty aura-num">{bottle.quantityAvailable}<small>{bottle.quantityAvailable > 1 ? "bouteilles" : "bouteille"}</small></span>
        <button type="button" className="vinora-cave-card__more" onClick={onActions} aria-label={`Actions pour ${bottle.name}`}>⋯</button>
      </div>
    </article>
  )
}
