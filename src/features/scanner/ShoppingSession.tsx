import { useEffect, useState, type FormEvent, type ReactNode } from "react"
import { Badge, Button, Card, EmptyState, Input, Select, Sheet } from "../../aura/react"
import { scanCounts, type BottleColor, type ScanStatus, type ShoppingScan, type WineType } from "./shopping-model"

const COLORS: Array<{ value: BottleColor; label: string }> = [
  { value: "red", label: "Rouge" },
  { value: "white", label: "Blanc" },
  { value: "rose", label: "Rosé" },
  { value: "orange", label: "Orange" },
  { value: "other", label: "Autre" },
]

const WINE_TYPES: Array<{ value: WineType; label: string }> = [
  { value: "still", label: "Tranquille" },
  { value: "sparkling", label: "Effervescent" },
  { value: "champagne", label: "Champagne" },
  { value: "fortified", label: "Muté" },
  { value: "sweet", label: "Doux" },
  { value: "other", label: "Autre" },
]

const STATUS: Record<ScanStatus, { label: string; tone: "neutral" | "accent" | "success" | "danger" }> = {
  pending: { label: "En attente", tone: "neutral" },
  syncing: { label: "Envoi…", tone: "accent" },
  done: { label: "Enregistrée", tone: "success" },
  error: { label: "À corriger", tone: "danger" },
  existing: { label: "Déjà en cave", tone: "success" },
}

export function ShoppingSession({
  camera,
  scans,
  online,
  syncing,
  notice,
  editing,
  onEdit,
  onCancelEdit,
  onSaveEdit,
  onRemove,
  onSync,
  onClearDone,
  onExit,
}: {
  camera: ReactNode
  scans: ShoppingScan[]
  online: boolean
  syncing: boolean
  notice: string | null
  editing: ShoppingScan | null
  onEdit: (scan: ShoppingScan) => void
  onCancelEdit: () => void
  onSaveEdit: (scan: ShoppingScan) => void
  onRemove: (id: string) => void
  onSync: () => void
  onClearDone: () => void
  onExit: () => void
}) {
  const counts = scanCounts(scans)
  const toSend = scans.filter((scan) => scan.status === "pending" || scan.status === "error").length
  const [draft, setDraft] = useState<ShoppingScan | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setDraft(editing ? { ...editing } : null)
    setError(null)
  }, [editing])

  function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft) return
    const form = new FormData(event.currentTarget)
    const fromYear = Number(form.get("drinkFromYear"))
    const toYear = Number(form.get("drinkToYear"))
    const vintageRaw = String(form.get("vintageYear") ?? "").trim()
    const vintageYear = vintageRaw ? Number(vintageRaw) : null
    if (!Number.isInteger(fromYear) || !Number.isInteger(toYear) || fromYear < 1800 || fromYear > 2200 || toYear < 1800 || toYear > 2200 || fromYear > toYear) {
      setError("Vérifie les années de garde (1800–2200, début ≤ fin).")
      return
    }
    if (vintageYear != null && (!Number.isInteger(vintageYear) || vintageYear < 1800 || vintageYear > 2200)) {
      setError("Le millésime doit être compris entre 1800 et 2200.")
      return
    }
    const name = String(form.get("name") ?? "").trim()
    if (!name) {
      setError("Le nom du vin est obligatoire.")
      return
    }
    onSaveEdit({
      ...draft,
      name: name.slice(0, 180),
      producer: String(form.get("producer") ?? "").trim() || null,
      ean: String(form.get("ean") ?? "").trim() || null,
      vintageYear,
      color: String(form.get("color")) as BottleColor,
      wineType: String(form.get("wineType")) as WineType,
      drinkFromYear: fromYear,
      drinkToYear: toYear,
      grapes: String(form.get("grapes") ?? "").split(",").map((grape) => grape.trim()).filter(Boolean).slice(0, 20),
    })
  }

  return (
    <div className="vinora-shopping">
      <Card variant="soft" className="vinora-shopping__intro">
        <div className="vinora-scanner__result-heading">
          <h2 className="aura-h3">Mode courses</h2>
          <Badge tone={online ? "success" : "warn"}>{online ? "En ligne" : "Hors-ligne"}</Badge>
        </div>
        <p className="aura-muted">
          Garde la caméra ouverte et scanne chaque bouteille : la lecture continue. Tu peux aussi
          photographier la bouteille entière : si elle est déjà en cave, elle est reconnue ; sinon
          l’étiquette est lue et le nom reste corrigeable. Les fiches s’empilent ici et ne sont
          envoyées que quand tu choisis d’enregistrer. Aucun stock n’est créé, seulement la
          référence du vin.
        </p>
        <div className="vinora-shopping__stats">
          <span>{counts.bottles} bouteille{counts.bottles === 1 ? "" : "s"} vue{counts.bottles === 1 ? "" : "s"}</span>
          <span>{counts.pending} référence{counts.pending === 1 ? "" : "s"} en attente</span>
          {counts.done > 0 ? <span>{counts.done} enregistrée{counts.done === 1 ? "" : "s"}</span> : null}
          {counts.existing > 0 ? <span>{counts.existing} déjà en cave</span> : null}
        </div>
        {!online ? (
          <p className="aura-hint" role="status">
            Pas de réseau : les scans restent sur ce téléphone et partiront automatiquement au retour de la connexion.
          </p>
        ) : null}
        {notice ? <p className="aura-hint vinora-shopping__notice" role="status">{notice}</p> : null}
      </Card>

      {camera}

      <Card variant="flat" className="vinora-shopping__list">
        <div className="vinora-scanner__result-heading">
          <h2 className="aura-h3">Bouteilles scannées</h2>
          {scans.length > 0 ? <Badge tone="neutral">{scans.length} référence{scans.length === 1 ? "" : "s"}</Badge> : null}
        </div>
        {scans.length === 0 ? (
          <EmptyState
            title="Aucune bouteille pour l’instant"
            description="Scanne un code-barres : chaque EAN reconnu apparaîtra ici. Tu pourras corriger les noms avant d’enregistrer."
          />
        ) : (
          <ul className="vinora-shopping__items">
            {scans.map((scan) => {
              const status = STATUS[scan.status]
              return (
                <li key={scan.id} className="vinora-shopping__item">
                  <div className="vinora-shopping__item-main">
                    <p className="vinora-shopping__item-title">
                      {scan.name}
                      {scan.count > 1 ? <span className="vinora-shopping__count">×{scan.count}</span> : null}
                    </p>
                    <p className="aura-muted vinora-shopping__item-sub">
                      {[
                        scan.ean ? `EAN ${scan.ean}` : null,
                        scan.vintageYear ? String(scan.vintageYear) : "Sans millésime",
                        scan.drinkFromYear && scan.drinkToYear ? `${scan.drinkFromYear}–${scan.drinkToYear}` : null,
                      ].filter(Boolean).join(" · ")}
                    </p>
                    {scan.note ? <p className="aura-hint">{scan.note}</p> : null}
                    {scan.error ? <p className="aura-error-text">{scan.error}</p> : null}
                  </div>
                  <Badge tone={status.tone}>{status.label}</Badge>
                  {scan.status !== "done" && scan.status !== "syncing" && scan.status !== "existing" ? (
                    <div className="vinora-shopping__item-actions">
                      <Button size="sm" variant="ghost" onClick={() => onEdit(scan)}>Corriger</Button>
                      <Button size="sm" variant="ghost" onClick={() => onRemove(scan.id)}>Retirer</Button>
                    </div>
                  ) : scan.status === "existing" ? (
                    <div className="vinora-shopping__item-actions">
                      <Button size="sm" variant="ghost" onClick={() => onRemove(scan.id)}>Retirer</Button>
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </Card>

      <div className="vinora-shopping__actions">
        <Button block onClick={onSync} loading={syncing} disabled={toSend === 0 || !online}>
          Enregistrer {toSend} référence{toSend === 1 ? "" : "s"} dans ma cave
        </Button>
        <div className="vinora-shopping__actions-row">
          <Button size="sm" variant="ghost" onClick={onClearDone} disabled={counts.done === 0}>
            Retirer les enregistrées
          </Button>
          <Button size="sm" variant="outline" onClick={onExit}>Terminer la session</Button>
        </div>
      </div>

      <Sheet
        open={draft != null}
        onClose={onCancelEdit}
        title="Corriger la référence"
        description="Ces informations seront enregistrées telles quelles dans ta cave."
        className="vinora-form-sheet"
        footer={(
          <>
            <Button variant="ghost" onClick={onCancelEdit}>Annuler</Button>
            <Button type="submit" form="shopping-edit-form">Enregistrer</Button>
          </>
        )}
      >
        {draft ? (
          <form id="shopping-edit-form" className="vinora-form" onSubmit={submitEdit}>
            <Input name="name" label="Nom du vin" defaultValue={draft.name} required maxLength={180} autoFocus />
            <Input name="producer" label="Producteur" defaultValue={draft.producer ?? ""} maxLength={180} />
            <Input name="ean" label="Code-barres EAN" inputMode="numeric" defaultValue={draft.ean ?? ""} maxLength={14} />
            <div className="vinora-form__two-columns">
              <Input name="vintageYear" label="Millésime" type="number" min={1800} max={2200} defaultValue={draft.vintageYear ?? ""} />
              <Input name="grapes" label="Cépages" hint="Séparés par une virgule." defaultValue={draft.grapes.join(", ")} />
            </div>
            <div className="vinora-form__two-columns">
              <Select name="color" label="Couleur" defaultValue={draft.color}>
                {COLORS.map((color) => <option key={color.value} value={color.value}>{color.label}</option>)}
              </Select>
              <Select name="wineType" label="Type" defaultValue={draft.wineType}>
                {WINE_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
              </Select>
            </div>
            <div className="vinora-form__two-columns">
              <Input name="drinkFromYear" label="À boire à partir de" type="number" min={1800} max={2200} defaultValue={draft.drinkFromYear} required />
              <Input name="drinkToYear" label="À boire jusqu’à" type="number" min={1800} max={2200} defaultValue={draft.drinkToYear} required />
            </div>
            {error ? <p role="alert" className="aura-error-text">{error}</p> : null}
          </form>
        ) : null}
      </Sheet>
    </div>
  )
}
