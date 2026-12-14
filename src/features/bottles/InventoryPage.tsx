import { useCallback, useEffect, useRef, useState } from "react"
import { useNotify } from "../../aura/notify/react"
import { Badge, Button, EmptyState, Input, ListRow, Select, Sheet, Skeleton } from "../../aura/react"
import { announceInventoryChanged } from "../../shared/app-events"
import { BottleDetailPage } from "./BottleDetailPage"
import { BottleExitSheet } from "./BottleExitSheet"
import { BottleFormSheet, type BottleFormValue } from "./BottleFormSheet"
import { LocationManagerPage } from "../locations/LocationManagerPage"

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
  overdue: "Dépassé",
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
  onInitialSelectionHandled,
}: {
  initialSelectedId?: number | null
  onInitialSelectionHandled?: () => void
}) {
  const [searchInput, setSearchInput] = useState("")
  const [search, setSearch] = useState("")
  const [color, setColor] = useState("")
  const [drinkStatus, setDrinkStatus] = useState("")
  const [sort, setSort] = useState("newest")
  const [bottles, setBottles] = useState<BottleRow[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [locations, setLocations] = useState<LocationRow[]>([])
  const [showLocationManager, setShowLocationManager] = useState(false)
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
  }, [color, drinkStatus, search, sort])

  useEffect(() => {
    void loadPage()
  }, [loadPage, reloadRevision])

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

  if (selectedId != null) {
    return (
      <>
        <BottleDetailPage
          id={selectedId}
          revision={detailRevision}
          locations={locations}
          onBack={() => { setSelectedId(null); onInitialSelectionHandled?.() }}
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

  return (
    <div className="aura-content vinora-inventory">
      <div className="vinora-inventory__heading">
        <div>
          <p className="aura-eyebrow">VOTRE COLLECTION</p>
          <h1 className="aura-h1">Ma cave</h1>
        </div>
        <Button onClick={() => { setEditing(null); setFormOpen(true) }}>Ajouter un vin</Button>
      </div>

      <div className="vinora-inventory__tools">
        <Input
          label="Rechercher"
          type="search"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="Nom, domaine, appellation"
        />
        <div className="vinora-inventory__filters">
          <Select label="Couleur" value={color} onChange={(event) => setColor(event.target.value)}>
            <option value="">Toutes</option>
            <option value="red">Rouge</option>
            <option value="white">Blanc</option>
            <option value="rose">Rosé</option>
            <option value="orange">Orange</option>
            <option value="other">Autre</option>
          </Select>
          <Select label="Garde" value={drinkStatus} onChange={(event) => setDrinkStatus(event.target.value)}>
            <option value="">Tous les statuts</option>
            <option value="too_young">Trop jeune</option>
            <option value="mature">À maturité</option>
            <option value="soon">À boire bientôt</option>
            <option value="overdue">Dépassé</option>
          </Select>
          <Select label="Trier" value={sort} onChange={(event) => setSort(event.target.value)}>
            <option value="newest">Récemment ajoutés</option>
            <option value="name">Nom</option>
            <option value="vintage">Millésime</option>
          </Select>
        </div>
      </div>

      <div className="vinora-inventory__sub-actions">
        <p className="aura-small" aria-live="polite">{loading ? "Mise à jour…" : `${bottles.length} référence${bottles.length === 1 ? "" : "s"} affichée${bottles.length === 1 ? "" : "s"}`}</p>
        <Button variant="ghost" size="sm" onClick={() => setShowLocationManager(true)}>Emplacements</Button>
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
          title={search || color || drinkStatus ? "Aucun vin ne correspond" : "Votre cave est encore vide"}
          description={search || color || drinkStatus ? "Modifiez la recherche ou les filtres." : "Ajoutez une référence manuellement depuis ce bouton ou depuis le scanner."}
          action={<Button onClick={() => { setEditing(null); setFormOpen(true) }}>Ajouter un vin</Button>}
        />
      ) : (
        <div className="aura-stack vinora-inventory__list">
          {bottles.map((bottle) => (
            <div className="vinora-bottle-card" key={bottle.id}>
              <ListRow
                title={bottle.name}
                subtitle={[bottle.domaine, bottle.vintageYear ?? "Sans millésime", COLOR_LABELS[bottle.color]].filter(Boolean).join(" · ")}
                meta={<Badge tone={statusTone(bottle.drinkStatus)}>{STATUS_LABELS[bottle.drinkStatus]}</Badge>}
                trailing={<span className="aura-num">{bottle.quantityAvailable} bt.</span>}
                onClick={() => setSelectedId(bottle.id)}
              />
              <div className="vinora-bottle-card__actions">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={bottle.quantityAvailable === 0}
                  onClick={() => setExitBottle(bottle)}
                >
                  Sortir de la cave
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => { setDeleteError(null); setDeletingBottle(bottle) }}
                >
                  Supprimer
                </Button>
              </div>
            </div>
          ))}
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

function statusTone(status: DrinkStatus) {
  if (status === "mature") return "success" as const
  if (status === "soon") return "warn" as const
  if (status === "overdue") return "danger" as const
  return "neutral" as const
}
