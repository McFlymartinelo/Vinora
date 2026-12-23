import { useCallback, useEffect, useRef, useState } from "react"
import { BACK_LEVEL, useBackLayer } from "../../shared/useBackLayer"
import { Button, Card, EmptyState, Input, Skeleton } from "../../aura/react"
import { SPIRIT_CATEGORIES, SPIRIT_CATEGORY_LABELS, formatAbvPercent, giftOriginLine, spiritFamilyLabel, type SpiritCategory } from "../../../lib/spirits"
import { CollectionSwitch } from "./CollectionSwitch"
import { GiftGlyph } from "./GiftGlyph"
import { SpiritDetailPage } from "./SpiritDetailPage"
import { SpiritFormSheet } from "./SpiritFormSheet"
import type { Spirit, SpiritDetail, SpiritListPage, SpiritSummary } from "./spirit-types"
import "./spirits.css"

export function SpiritsPage({ onSwitchToWines }: { onSwitchToWines: () => void }) {
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<SpiritDetail | null>(null)
  const [detailRevision, setDetailRevision] = useState(0)
  const [reloadRevision, setReloadRevision] = useState(0)
  const [summary, setSummary] = useState<SpiritSummary | null>(null)
  const [searchInput, setSearchInput] = useState("")
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<"all" | "gifts" | SpiritCategory>("all")
  const [spirits, setSpirits] = useState<Spirit[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestNumber = useRef(0)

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
    const params = new URLSearchParams({ limit: "30" })
    if (search) params.set("q", search)
    if (filter === "gifts") params.set("gift", "true")
    else if (filter !== "all") params.set("category", filter)
    if (cursor) params.set("cursor", cursor)
    try {
      const response = await fetch(`/api/spirits?${params}`, {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Impossible de charger les spiritueux.")
      if (requestId !== requestNumber.current) return
      const page = payload as SpiritListPage
      setSpirits((current) => append ? [...current, ...page.data] : page.data)
      setNextCursor(page.page.nextCursor)
      setHasMore(page.page.hasMore)
    } catch (caught) {
      if (requestId !== requestNumber.current) return
      setError(caught instanceof Error ? caught.message : "Impossible de charger les spiritueux.")
    } finally {
      if (requestId === requestNumber.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }, [filter, search])

  useEffect(() => {
    void loadPage()
  }, [loadPage, reloadRevision])

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const response = await fetch("/api/spirits-summary", {
          credentials: "same-origin",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        })
        if (!response.ok) return
        const payload = await response.json() as { data: SpiritSummary }
        setSummary(payload.data)
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === "AbortError") return
        // Le résumé est un confort : la liste reste utilisable sans lui.
      }
    })()
    return () => controller.abort()
  }, [reloadRevision])

  function closeDetail() {
    setSelectedId(null)
    setReloadRevision((value) => value + 1)
  }

  useBackLayer(selectedId != null, BACK_LEVEL.detail, closeDetail)

  function handleSaved(id: number) {
    const wasEditing = editing != null
    setFormOpen(false)
    setEditing(null)
    setReloadRevision((value) => value + 1)
    if (wasEditing) setDetailRevision((value) => value + 1)
    else setSelectedId(id)
  }

  if (selectedId != null) {
    return (
      <>
        <SpiritDetailPage
          id={selectedId}
          revision={detailRevision}
          onBack={closeDetail}
          onEdit={(spirit) => { setEditing(spirit); setFormOpen(true) }}
          onChanged={() => {
            setDetailRevision((value) => value + 1)
            setReloadRevision((value) => value + 1)
          }}
          onArchived={() => { setSelectedId(null); setReloadRevision((value) => value + 1) }}
        />
        <SpiritFormSheet
          open={formOpen}
          onClose={() => { setFormOpen(false); setEditing(null) }}
          onSaved={handleSaved}
          initial={editing}
        />
      </>
    )
  }

  const filtersActive = Boolean(search || filter !== "all")
  const shownBottles = spirits.reduce((total, spirit) => total + spirit.totalQuantity, 0)

  return (
    <div className="aura-content vinora-inventory vinora-spirits">
      <CollectionSwitch
        value="spirits"
        onChange={(next) => { if (next === "wines") onSwitchToWines() }}
      />

      <div className="vinora-inventory__heading">
        <div>
          <p className="aura-eyebrow">VOTRE BAR</p>
          <h1 className="aura-h1">Mes spiritueux</h1>
        </div>
        <Button onClick={() => { setEditing(null); setFormOpen(true) }}>+ Ajouter un spiritueux</Button>
      </div>

      {summary ? <SpiritHero summary={summary} /> : null}

      <div className="vinora-cave-tools">
        <div className="vinora-cave-tools__row">
          <Input
            label="Rechercher"
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Nom, distillerie, région…"
          />
        </div>
        <div className="vinora-cave-chips" role="group" aria-label="Filtrer les spiritueux">
          <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
            Tous{summary ? <em>{summary.references}</em> : null}
          </button>
          {summary && summary.gifts > 0 ? (
            <button
              type="button"
              className="vinora-spirit-chip--gift"
              aria-pressed={filter === "gifts"}
              onClick={() => setFilter(filter === "gifts" ? "all" : "gifts")}
            >
              <GiftGlyph />Cadeaux<em>{summary.gifts}</em>
            </button>
          ) : null}
          {SPIRIT_CATEGORIES.map((key) => {
            const entry = summary?.byCategory[key]
            if (summary && !entry) return null
            return (
              <button
                type="button"
                key={key}
                data-category={key}
                aria-pressed={filter === key}
                onClick={() => setFilter(filter === key ? "all" : key)}
              >
                <i aria-hidden="true" />{SPIRIT_CATEGORY_LABELS[key]}{entry ? <em>{entry.references}</em> : null}
              </button>
            )
          })}
        </div>
      </div>

      <div className="vinora-inventory__sub-actions">
        <p className="aura-small" aria-live="polite">
          {loading ? "Mise à jour…" : `${spirits.length} référence${spirits.length === 1 ? "" : "s"} · ${shownBottles} bouteille${shownBottles === 1 ? "" : "s"}`}
        </p>
        {filtersActive ? (
          <Button variant="ghost" size="sm" onClick={() => { setSearchInput(""); setSearch(""); setFilter("all") }}>Effacer les filtres</Button>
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
          <span className="aura-sr-only">Chargement des spiritueux</span>
        </div>
      ) : spirits.length === 0 ? (
        <EmptyState
          title={filtersActive ? "Aucun spiritueux ne correspond" : "Votre bar est encore vide"}
          description={filtersActive ? "Modifiez la recherche ou le filtre." : "Ajoutez votre premier spiritueux : famille, âge, degré, fût et stock scellé."}
          action={<Button onClick={() => { setEditing(null); setFormOpen(true) }}>Ajouter un spiritueux</Button>}
        />
      ) : (
        <div className="vinora-spirit-list">
          {spirits.map((spirit) => (
            <SpiritCard key={spirit.id} spirit={spirit} onOpen={() => setSelectedId(spirit.id)} />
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

      {!loading && spirits.length > 0 ? (
        <p className="aura-hint">
          Pas de fenêtre de garde pour les spiritueux : VINORA suit les bouteilles scellées et le niveau des bouteilles entamées. Un spiritueux marqué « Cadeau » est compté dans le résumé du bar et filtrable avec la puce Cadeaux.
        </p>
      ) : null}

      <SpiritFormSheet
        open={formOpen}
        onClose={() => { setFormOpen(false); setEditing(null) }}
        onSaved={handleSaved}
        initial={editing}
      />
    </div>
  )
}

function SpiritHero({ summary }: { summary: SpiritSummary }) {
  const pctSealed = summary.bottles > 0 ? Math.round((summary.sealed / summary.bottles) * 100) : 0
  return (
    <Card variant="hero" className="vinora-spirits-hero" aria-label="Résumé de votre bar à spiritueux">
      <p className="aura-hero__eyebrow">VOTRE BAR · {summary.references} RÉFÉRENCE{summary.references > 1 ? "S" : ""}</p>
      <div className="vinora-spirits-hero__top">
        <p className="aura-hero__value">
          {summary.bottles}<small>bouteille{summary.bottles > 1 ? "s" : ""}</small>
        </p>
        <div className="vinora-spirits-hero__value">
          <span>Valeur d’achat</span>
          <strong className="aura-num">{formatCurrency(summary.valueCents)}</strong>
        </div>
      </div>
      {summary.bottles > 0 ? (
        <div className="vinora-spirits-hero__split" aria-hidden="true">
          <i data-kind="sealed" style={{ width: `${pctSealed}%` }} />
          <i data-kind="open" style={{ width: `${100 - pctSealed}%` }} />
        </div>
      ) : null}
      <ul className="vinora-spirits-hero__legend">
        <li data-kind="sealed"><i aria-hidden="true" /><strong>{summary.sealed}</strong> scellée{summary.sealed > 1 ? "s" : ""}</li>
        <li data-kind="open"><i aria-hidden="true" /><strong>{summary.open}</strong> entamée{summary.open > 1 ? "s" : ""}</li>
        {summary.gifts > 0 ? (
          <li data-kind="gift"><GiftGlyph /><span><strong>{summary.gifts}</strong> {summary.gifts > 1 ? "cadeaux" : "cadeau"}</span></li>
        ) : null}
      </ul>
    </Card>
  )
}

function SpiritCard({ spirit, onOpen }: { spirit: Spirit; onOpen: () => void }) {
  const pills = [
    spirit.ageLabel,
    spirit.abvTenths != null ? formatAbvPercent(spirit.abvTenths) : null,
    `${spirit.volumeCl} cl`,
  ].filter((item): item is string => Boolean(item))
  const giftLine = spirit.isGift ? giftOriginLine(spirit.giftFrom, spirit.giftOccasion) : null
  return (
    <article className="vinora-spirit-card" data-category={spirit.category}>
      <button type="button" className="vinora-spirit-card__main" onClick={onOpen} aria-label={`Ouvrir la fiche de ${spirit.name}${spirit.isGift ? " · cadeau" : ""}`}>
        <span className="vinora-spirit-card__body">
          <span className="vinora-spirit-card__family"><i aria-hidden="true" />{spiritFamilyLabel(spirit.category, spirit.spiritType)}</span>
          <span className="vinora-spirit-card__titleline">
            <strong className="aura-h3">{spirit.name}</strong>
            {spirit.isGift ? <span className="vinora-spirit-gift-badge"><GiftGlyph />Cadeau</span> : null}
          </span>
          <span className="vinora-spirit-card__meta">{[spirit.producer, spirit.region].filter(Boolean).join(" · ") || "Origine non renseignée"}</span>
          {giftLine ? <span className="vinora-spirit-card__gift-from"><GiftGlyph />{giftLine}</span> : null}
          <span className="vinora-spirit-card__pills">
            {pills.map((pill) => <span key={pill}>{pill}</span>)}
          </span>
          {spirit.openBottles.length > 0 ? (
            <span className="vinora-spirit-card__levels">
              {spirit.openBottles.map((bottle) => (
                <span className="vinora-spirit-card__level" key={bottle.id}>
                  <span>Entamée · <strong>{bottle.fillPercent} %</strong></span>
                  <span className="vinora-spirit-card__level-bar" aria-hidden="true">
                    <i style={{ width: `${bottle.fillPercent}%` }} />
                  </span>
                </span>
              ))}
            </span>
          ) : null}
        </span>
        <span className="vinora-spirit-card__side">
          <strong className="aura-num">{spirit.totalQuantity}</strong>
          <small>bt.</small>
          <em data-empty={spirit.sealedQuantity === 0 || undefined}>
            {spirit.totalQuantity === 0 ? "Épuisé" : `${spirit.sealedQuantity} scellée${spirit.sealedQuantity > 1 ? "s" : ""}`}
          </em>
        </span>
      </button>
    </article>
  )
}

function formatCurrency(cents: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100)
}
