import { useState, type FormEvent } from "react"
import { useNotify } from "../../aura/notify/react"
import { Button, Input, Select } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"

interface LocationOption {
  id: number
  name: string
  parentId: number | null
  kind: string
  quantity?: number
  sortOrder?: number
}

export function LocationFormSheet({
  open,
  onClose,
  onSaved,
  locations,
  initial,
}: {
  open: boolean
  onClose: () => void
  onSaved: () => void
  locations: LocationOption[]
  initial?: LocationOption | null
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { notify } = useNotify()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    const form = new FormData(event.currentTarget)
    const parentValue = String(form.get("parentId") ?? "")
    const payload = {
      name: String(form.get("name") ?? "").trim(),
      kind: String(form.get("kind") ?? "cellar"),
      parentId: parentValue ? Number(parentValue) : null,
    }
    try {
      const response = await fetch(initial ? `/api/locations/${initial.id}` : "/api/locations", {
        method: initial ? "PUT" : "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Impossible d’enregistrer l’emplacement.")
      notify({ message: initial ? "Emplacement mis à jour." : "Emplacement ajouté.", tone: "success" })
      onSaved()
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible d’enregistrer l’emplacement.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={initial ? "Modifier l’emplacement" : "Ajouter un emplacement"}
      description="Organise la cave par niveau, du lieu au casier."
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button type="submit" form="location-form" loading={saving}>{initial ? "Enregistrer" : "Ajouter"}</Button>
        </>
      )}
    >
      <form id="location-form" className="vinora-form" onSubmit={(event) => void submit(event)}>
        <Input name="name" label="Nom" defaultValue={initial?.name ?? ""} required maxLength={120} autoFocus />
        <Select name="kind" label="Niveau" defaultValue={initial?.kind ?? (locations.length === 0 ? "cellar" : "shelf")}>
          <option value="cellar">Cave</option>
          <option value="shelf">Étagère</option>
          <option value="rack">Casier</option>
          <option value="row">Rangée</option>
          <option value="slot">Emplacement</option>
          <option value="other">Autre</option>
        </Select>
        <Select name="parentId" label="Dans" defaultValue={initial?.parentId ?? ""}>
          <option value="">À la racine</option>
          {locations.filter((location) => location.id !== initial?.id).map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
        </Select>
        {error ? <p role="alert" className="aura-error-text">{error}</p> : null}
      </form>
    </Sheet>
  )
}
