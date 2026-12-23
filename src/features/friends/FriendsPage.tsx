import { useCallback, useEffect, useState, type FormEvent } from "react"
import { BackButton } from "../../BackButton"
import { Badge, Button, Card, EmptyState, Input, ListRow, Skeleton } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { BACK_LEVEL, useBackLayer } from "../../shared/useBackLayer"
import "./friends.css"

type ShareEntry = { id: number; friendId: number; displayName: string; createdAt: string }
type Invite = { id: number; code: string; label: string | null; createdAt: string; revokedAt: string | null }
type FriendsData = { incoming: ShareEntry[]; outgoing: ShareEntry[]; invites: Invite[] }

type FriendSummary = {
  displayName: string
  bottlesCount: number
  referencesCount: number
  readyCount: number
  regions: Array<{ name: string; count: number }>
  colors: Array<{ color: string; bottles: number }>
  topWines: Array<{ id: number; name: string; vintageYear: number | null; color: string; drinkStatus: string; quantity: number }>
  sharedSince: string
}

type FriendBottle = {
  name: string
  vintageYear: number | null
  color: string
  region: string | null
  appellation: string | null
  drinkFromYear: number
  drinkToYear: number
  quantityAvailable: number
  drinkStatus: string
  personalNotes: string | null
  sommelierNote: string | null
  grapes?: Array<{ name: string }>
}

function failure(payload: unknown, fallback: string) {
  const error = (payload as { error?: unknown } | null)?.error
  return error instanceof Error ? error.message : typeof error === "string" ? error : fallback
}

export function FriendsPage({ onBack }: { onBack: () => void }) {
  const [data, setData] = useState<FriendsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [code, setCode] = useState("")
  const [createOpen, setCreateOpen] = useState(false)
  const [inviteLabel, setInviteLabel] = useState("")
  const [copied, setCopied] = useState<number | null>(null)
  const [viewId, setViewId] = useState<number | null>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch("/api/friends", {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        signal,
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(failure(payload, "Impossible de charger les partages."))
      setData(payload as FriendsData)
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return
      setError(caught instanceof Error ? caught.message : "Impossible de charger les partages.")
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  async function mutate(path: string, init: RequestInit, fallback: string) {
    setBusy(true)
    setActionError(null)
    try {
      const response = await fetch(path, {
        ...init,
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
        },
      })
      const payload = response.status === 204 ? null : await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(failure(payload, fallback))
      await load()
      return true
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : fallback)
      return false
    } finally {
      setBusy(false)
    }
  }

  async function createInvite() {
    const ok = await mutate("/api/friends/invites", {
      method: "POST",
      body: JSON.stringify({ label: inviteLabel.trim() || null }),
    }, "Impossible de créer le code.")
    if (ok) {
      setCreateOpen(false)
      setInviteLabel("")
    }
  }

  async function join(event: FormEvent) {
    event.preventDefault()
    const value = code.trim().toUpperCase()
    if (value.length !== 16) {
      setActionError("Le code doit contenir 16 caractères.")
      return
    }
    const ok = await mutate("/api/friends/join", {
      method: "POST",
      body: JSON.stringify({ code: value }),
    }, "Ce code n’est pas valide.")
    if (ok) setCode("")
  }

  async function copyCode(invite: Invite) {
    try {
      await navigator.clipboard.writeText(invite.code)
      setCopied(invite.id)
      window.setTimeout(() => setCopied(null), 1800)
    } catch {
      setActionError("Copie impossible : sélectionne le code manuellement.")
    }
  }

  useBackLayer(viewId != null, BACK_LEVEL.view, () => setViewId(null))

  if (viewId != null) {
    return <FriendCellarView shareId={viewId} onBack={() => setViewId(null)} />
  }

  return (
    <div className="aura-content vinora-friends">
      <BackButton onClick={onBack} />
      <header className="vinora-friends__heading">
        <p className="aura-eyebrow">CAVE · AMIS</p>
        <h1 className="aura-h1">Partager ma cave</h1>
        <p className="aura-muted">Invite un ami à consulter ta cave, ou visite la sienne. L’accès est toujours en lecture seule.</p>
      </header>

      {loading ? (
        <div aria-live="polite" aria-busy="true" className="aura-stack">
          <Skeleton height={80} />
          <Skeleton height={140} />
          <span className="aura-sr-only">Chargement des partages</span>
        </div>
      ) : error || !data ? (
        <EmptyState
          title="Les partages ne s’affichent pas"
          description={error ?? "Réessaie dans un instant."}
          action={<Button onClick={() => void load()}>Réessayer</Button>}
        />
      ) : (
        <>
          {actionError ? <p className="aura-error-text" role="alert">{actionError}</p> : null}

          <section aria-labelledby="friends-incoming">
            <h2 className="aura-h2" id="friends-incoming">Caves que je peux voir</h2>
            {data.incoming.length === 0 ? (
              <p className="aura-muted">Personne ne t’a encore partagé sa cave.</p>
            ) : (
              <div className="aura-stack">
                {data.incoming.map((share) => (
                  <ListRow
                    key={share.id}
                    title={share.displayName}
                    subtitle={`Depuis ${formatDate(share.createdAt)}`}
                    meta={<Badge tone="neutral">Lecture seule</Badge>}
                    onClick={() => setViewId(share.id)}
                  />
                ))}
              </div>
            )}
          </section>

          <Card className="vinora-friends__join">
            <h2 className="aura-h3">Rejoindre une cave</h2>
            <p className="aura-small">Saisis le code que ton ami t’a donné.</p>
            <form onSubmit={(event) => void join(event)} className="vinora-friends__form">
              <Input
                label="Code de partage"
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                placeholder="9F2C1A7B4E8D6035"
                minLength={16}
                maxLength={16}
                autoCapitalize="characters"
                autoComplete="off"
              />
              <Button type="submit" loading={busy} disabled={code.trim().length !== 16}>Rejoindre</Button>
            </form>
          </Card>

          <section aria-labelledby="friends-invites">
            <div className="vinora-friends__section-head">
              <h2 className="aura-h2" id="friends-invites">Mes codes à partager</h2>
              <Button size="sm" variant="soft" onClick={() => { setActionError(null); setCreateOpen(true) }}>Nouveau code</Button>
            </div>
            {data.invites.length === 0 ? (
              <p className="aura-muted">Crée un code et transmets-le à un ami pour qu’il voie ta cave.</p>
            ) : (
              <div className="aura-stack">
                {data.invites.map((invite) => (
                  <div className="vinora-friends__invite" key={invite.id} data-revoked={invite.revokedAt != null}>
                    <div>
                      <strong className="vinora-friends__code aura-num">{invite.code}</strong>
                      <span className="aura-small">{invite.label ?? "Sans étiquette"} · créé le {formatDate(invite.createdAt)}</span>
                      {invite.revokedAt ? <Badge tone="neutral">Révoqué</Badge> : null}
                    </div>
                    <div className="vinora-friends__invite-actions">
                      {!invite.revokedAt ? (
                        <>
                          <Button size="sm" variant="outline" onClick={() => void copyCode(invite)}>
                            {copied === invite.id ? "Copié !" : "Copier"}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={busy}
                            onClick={() => void mutate(`/api/friends/invites/${invite.code}`, { method: "DELETE" }, "Impossible de révoquer le code.")}
                          >
                            Révoquer
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section aria-labelledby="friends-outgoing">
            <h2 className="aura-h2" id="friends-outgoing">Amis qui voient ma cave</h2>
            {data.outgoing.length === 0 ? (
              <p className="aura-muted">Aucun ami n’a encore accès à ta cave.</p>
            ) : (
              <div className="aura-stack">
                {data.outgoing.map((share) => (
                  <ListRow
                    key={share.id}
                    title={share.displayName}
                    subtitle={`Depuis ${formatDate(share.createdAt)}`}
                    meta={
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busy}
                        onClick={() => void mutate(`/api/friends/${share.id}`, { method: "DELETE" }, "Impossible de retirer l’accès.")}
                      >
                        Retirer
                      </Button>
                    }
                  />
                ))}
              </div>
            )}
          </section>

          <Sheet
            open={createOpen}
            onClose={() => setCreateOpen(false)}
            title="Nouveau code de partage"
            description="Quiconque possède ce code pourra consulter ta cave en lecture seule."
            footer={<Button block loading={busy} onClick={() => void createInvite()}>Créer le code</Button>}
          >
            <Input
              label="Étiquette (facultative)"
              value={inviteLabel}
              onChange={(event) => setInviteLabel(event.target.value)}
              placeholder="Ex. : Famille, club de dégustation…"
              maxLength={80}
            />
            <p className="aura-hint">Tu peux garder cinq codes actifs au maximum et les révoquer à tout moment.</p>
          </Sheet>
        </>
      )}
    </div>
  )
}

function FriendCellarView({ shareId, onBack }: { shareId: number; onBack: () => void }) {
  const [summary, setSummary] = useState<FriendSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [bottleId, setBottleId] = useState<number | null>(null)
  const [bottle, setBottle] = useState<FriendBottle | null>(null)
  const [bottleLoading, setBottleLoading] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    fetch(`/api/friends/${shareId}/summary`, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(failure(payload, "Cave indisponible."))
        setSummary(payload as FriendSummary)
      })
      .catch((caught: unknown) => {
        if (caught instanceof DOMException && caught.name === "AbortError") return
        setError(caught instanceof Error ? caught.message : "Cave indisponible.")
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [shareId])

  useEffect(() => {
    if (bottleId == null) {
      setBottle(null)
      return
    }
    const controller = new AbortController()
    setBottleLoading(true)
    fetch(`/api/friends/${shareId}/bottles/${bottleId}`, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(failure(payload, "Fiche indisponible."))
        setBottle(payload as FriendBottle)
      })
      .catch((caught: unknown) => {
        if (caught instanceof DOMException && caught.name === "AbortError") return
        setBottle(null)
      })
      .finally(() => { if (!controller.signal.aborted) setBottleLoading(false) })
    return () => controller.abort()
  }, [shareId, bottleId])

  return (
    <div className="aura-content vinora-friends">
      <BackButton onClick={onBack} />
      {loading ? (
        <div aria-live="polite" aria-busy="true" className="aura-stack">
          <Skeleton height={150} />
          <Skeleton lines={3} height={40} />
          <span className="aura-sr-only">Chargement de la cave partagée</span>
        </div>
      ) : error || !summary ? (
        <EmptyState title="Cave inaccessible" description={error ?? "Le partage a peut-être été révoqué."} />
      ) : (
        <>
          <header className="vinora-friends__heading">
            <p className="aura-eyebrow">CAVE D’UN AMI · LECTURE SEULE</p>
            <h1 className="aura-h1">{summary.displayName}</h1>
            <p className="aura-muted">Partagée depuis le {formatDate(summary.sharedSince)}.</p>
          </header>

          <Card variant="hero" className="vinora-friends__summary">
            <p className="vinora-friends__big aura-num">{summary.bottlesCount}<small>bouteilles</small></p>
            <div className="vinora-friends__figures">
              <span><strong className="aura-num">{summary.referencesCount}</strong> référence{summary.referencesCount > 1 ? "s" : ""}</span>
              <span><strong className="aura-num">{summary.readyCount}</strong> à boire</span>
            </div>
            <p className="vinora-friends__regions">
              {summary.regions.length > 0 ? summary.regions.map((region) => region.name).join(" · ") : "Aucune région renseignée"}
            </p>
          </Card>

          <section aria-labelledby="friend-wines">
            <h2 className="aura-h2" id="friend-wines">Bouteilles à découvrir</h2>
            {summary.topWines.length === 0 ? (
              <p className="aura-muted">Cette cave ne contient pas encore de bouteille en stock.</p>
            ) : (
              <div className="aura-stack">
                {summary.topWines.map((wine) => (
                  <ListRow
                    key={wine.id}
                    title={wine.name}
                    subtitle={[wine.vintageYear == null ? null : `${wine.vintageYear}`, `${wine.quantity} bt.`].filter(Boolean).join(" · ")}
                    meta={<Badge tone={wine.drinkStatus === "mature" ? "success" : "neutral"}>{statusLabel(wine.drinkStatus)}</Badge>}
                    onClick={() => setBottleId(wine.id)}
                  />
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <Sheet
        open={bottleId != null}
        onClose={() => setBottleId(null)}
        title={bottle?.name ?? "Bouteille"}
        description={bottle?.vintageYear == null ? undefined : `Millésime ${bottle.vintageYear}`}
      >
        {bottleLoading ? <Skeleton lines={3} height={32} /> : bottle ? (
          <div className="vinora-friends__bottle">
            <div className="vinora-friends__bottle-pills">
              <Badge tone="neutral">{statusLabel(bottle.drinkStatus)}</Badge>
              <span className="aura-small">{[bottle.appellation, bottle.region].filter(Boolean).join(" · ") || "Origine non renseignée"}</span>
            </div>
            <p className="aura-small">Fenêtre de garde : {bottle.drinkFromYear} – {bottle.drinkToYear} · {bottle.quantityAvailable} bouteille{bottle.quantityAvailable > 1 ? "s" : ""} en stock.</p>
            {bottle.grapes && bottle.grapes.length > 0 ? <p className="aura-small">Cépages : {bottle.grapes.map((grape) => grape.name).join(", ")}</p> : null}
            {bottle.sommelierNote ? <p className="aura-small">{bottle.sommelierNote}</p> : null}
            {bottle.personalNotes ? <p className="vinora-friends__note">« {bottle.personalNotes} »</p> : null}
          </div>
        ) : <p className="aura-muted">Fiche indisponible.</p>}
      </Sheet>
    </div>
  )
}

function formatDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value.slice(0, 10)
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" }).format(date)
}

function statusLabel(status: string) {
  switch (status) {
    case "too_young": return "Trop jeune"
    case "mature": return "À maturité"
    case "soon": return "À boire bientôt"
    case "overdue": return "À boire vite"
    default: return "À découvrir"
  }
}
