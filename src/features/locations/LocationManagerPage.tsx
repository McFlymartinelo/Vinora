import { useCallback, useEffect, useMemo, useState } from "react"
import { useNotify } from "../../aura/notify/react"
import { Badge, Button, EmptyState, ListRow, Skeleton } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { BackButton } from "../../BackButton"
import { LocationFormSheet } from "./LocationFormSheet"

interface LocationRow {
  id: number
  name: string
  parentId: number | null
  kind: "cellar" | "shelf" | "rack" | "row" | "slot" | "other"
  quantity: number
  sortOrder: number
}

interface LocationNode extends LocationRow {
  children: LocationNode[]
}

const KIND_LABELS: Record<LocationRow["kind"], string> = {
  cellar: "Cave",
  shelf: "Étagère",
  rack: "Casier",
  row: "Rangée",
  slot: "Emplacement",
  other: "Autre",
}

export function LocationManagerPage({ onBack, onChanged }: { onBack: () => void; onChanged: () => void }) {
  const [locations, setLocations] = useState<LocationRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<LocationRow | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [archiving, setArchiving] = useState<LocationNode | null>(null)
  const [archiveError, setArchiveError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { notify } = useNotify()

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch("/api/locations", { credentials: "same-origin", headers: { Accept: "application/json" } })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Impossible de charger les emplacements.")
      setLocations(payload.data as LocationRow[])
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible de charger les emplacements.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const tree = useMemo(() => buildTree(locations), [locations])
  const flatLocations = useMemo(() => flatten(tree), [tree])

  async function archiveLocation() {
    if (!archiving) return
    setBusy(true)
    setArchiveError(null)
    try {
      const response = await fetch(`/api/locations/${archiving.id}`, { method: "DELETE", credentials: "same-origin" })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Impossible d’archiver cet emplacement.")
      notify({ message: "Emplacement archivé.", tone: "success" })
      setArchiving(null)
      await load()
      onChanged()
    } catch (caught) {
      setArchiveError(caught instanceof Error ? caught.message : "Impossible d’archiver cet emplacement.")
    } finally {
      setBusy(false)
    }
  }

  function renderNode(node: LocationNode, depth: number) {
    const canArchive = node.quantity === 0 && node.children.length === 0
    return (
      <div className="vinora-location-tree__node" style={{ marginInlineStart: `${depth * 16}px` }} key={node.id}>
        <ListRow
          title={node.name}
          subtitle={`${KIND_LABELS[node.kind]} · ${node.children.length} sous-emplacement${node.children.length === 1 ? "" : "s"}`}
          meta={<Badge tone={node.quantity > 0 ? "accent" : "neutral"}>{node.quantity} bt.</Badge>}
          trailing={(
            <span className="vinora-location-tree__actions">
              <Button variant="ghost" size="sm" onClick={() => { setEditing(node); setFormOpen(true) }}>Modifier</Button>
              <Button variant="ghost" size="sm" disabled={!canArchive} title={!canArchive ? "Déplace le stock et les sous-emplacements avant l’archivage." : undefined} onClick={() => { setArchiveError(null); setArchiving(node) }}>Archiver</Button>
            </span>
          )}
        />
        {node.children.map((child) => renderNode(child, depth + 1))}
      </div>
    )
  }

  return (
    <div className="aura-content vinora-locations">
      <BackButton onClick={onBack} />
      <div className="vinora-inventory__heading">
        <div>
          <h1 className="aura-h1">Emplacements</h1>
        </div>
        <Button onClick={() => { setEditing(null); setFormOpen(true) }}>Ajouter</Button>
      </div>
      <p className="aura-small">Les quantités indiquées sont celles rangées directement à chaque niveau.</p>
      {error ? (
        <EmptyState title="Emplacements indisponibles" description={error} action={<Button variant="outline" onClick={() => void load()}>Réessayer</Button>} />
      ) : loading ? (
        <div className="aura-stack" aria-busy="true"><Skeleton lines={4} height={54} /><span className="aura-sr-only">Chargement des emplacements</span></div>
      ) : tree.length === 0 ? (
        <EmptyState title="Aucun emplacement" description="Crée une cave, puis ajoute étagères et casiers pour localiser les bouteilles." action={<Button onClick={() => { setEditing(null); setFormOpen(true) }}>Créer la cave principale</Button>} />
      ) : (
        <div className="aura-stack vinora-location-tree">{tree.map((node) => renderNode(node, 0))}</div>
      )}

      <LocationFormSheet
        key={editing?.id ?? "new-location"}
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onSaved={() => { setFormOpen(false); setEditing(null); void load(); onChanged() }}
        locations={flatLocations}
        initial={editing}
      />
      <Sheet
        open={archiving != null}
        onClose={() => { if (!busy) setArchiving(null) }}
        title="Archiver cet emplacement ?"
        description={archiving ? `${archiving.name} sera masqué ; aucun stock ni sous-emplacement ne sera supprimé.` : undefined}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setArchiving(null)} disabled={busy}>Annuler</Button>
            <Button variant="danger" loading={busy} onClick={() => void archiveLocation()}>Archiver</Button>
          </>
        )}
      >
        {archiveError ? <p className="aura-error-text" role="alert">{archiveError}</p> : null}
      </Sheet>
    </div>
  )
}

function buildTree(rows: LocationRow[]): LocationNode[] {
  const nodes = new Map<number, LocationNode>(rows.map((row) => [row.id, { ...row, children: [] }]))
  const roots: LocationNode[] = []
  for (const node of nodes.values()) {
    const parent = node.parentId == null ? undefined : nodes.get(node.parentId)
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  const sortNodes = (items: LocationNode[]) => {
    items.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "fr"))
    for (const item of items) sortNodes(item.children)
  }
  sortNodes(roots)
  return roots
}

function flatten(nodes: LocationNode[]): LocationRow[] {
  return nodes.flatMap(({ children, ...node }) => [node, ...flatten(children)])
}
