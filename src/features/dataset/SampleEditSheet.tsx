import { useEffect, useState } from "react"
import { Button, Input, Select } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import {
  DATASET_COLORS,
  normalizeDatasetEan,
  type DatasetColor,
  type DatasetLabelFields,
  type UnifiedDatasetSample,
} from "./dataset-model"

export function SampleEditSheet({
  sample,
  onClose,
  onSave,
}: {
  sample: UnifiedDatasetSample | null
  onClose: () => void
  onSave: (sample: UnifiedDatasetSample, patch: Partial<DatasetLabelFields>, confirm: boolean) => Promise<void> | void
}) {
  const [ean, setEan] = useState("")
  const [winery, setWinery] = useState("")
  const [name, setName] = useState("")
  const [appellation, setAppellation] = useState("")
  const [vintage, setVintage] = useState("")
  const [color, setColor] = useState<DatasetColor | "">("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!sample) return
    setEan(sample.ean ?? "")
    setWinery(sample.winery ?? "")
    setName(sample.name ?? "")
    setAppellation(sample.appellation ?? "")
    setVintage(sample.vintage == null ? "" : String(sample.vintage))
    setColor(sample.color ?? "")
    setError(null)
    setBusy(false)
  }, [sample])

  async function save(confirm: boolean) {
    if (!sample || busy) return
    let normalizedEan: string | null = null
    if (ean.trim()) {
      normalizedEan = normalizeDatasetEan(ean)
      if (!normalizedEan) {
        setError("Code-barres EAN invalide (8, 13 ou 14 chiffres, clé de contrôle correcte).")
        return
      }
    }
    let vintageValue: number | null = null
    if (vintage.trim()) {
      const parsed = Number(vintage.trim())
      if (!Number.isInteger(parsed) || parsed < 1800 || parsed > 2200) {
        setError("Le millésime doit être une année entre 1800 et 2200.")
        return
      }
      vintageValue = parsed
    }
    setBusy(true)
    setError(null)
    try {
      await onSave(sample, {
        ean: normalizedEan,
        winery: winery.trim() || null,
        name: name.trim() || null,
        appellation: appellation.trim() || null,
        vintage: vintageValue,
        color: color || null,
      }, confirm)
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Les modifications n’ont pas pu être enregistrées.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={sample != null}
      onClose={onClose}
      title="Corriger l’échantillon"
      description="Les corrections restent dans le dataset et ne créent aucune bouteille dans ta cave."
      className="vinora-dataset-edit"
      footer={sample ? (
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Annuler</Button>
          <Button variant="outline" loading={busy} onClick={() => void save(false)}>
            Enregistrer
          </Button>
          <Button loading={busy} onClick={() => void save(true)}>
            Confirmer
          </Button>
        </>
      ) : null}
    >
      {sample ? (
        <form
          id="dataset-edit-form"
          className="vinora-form"
          onSubmit={(event) => { event.preventDefault(); void save(true) }}
        >
          <Input
            label="Code-barres EAN"
            inputMode="numeric"
            value={ean}
            maxLength={14}
            onChange={(event) => setEan(event.target.value.replace(/\D/g, "").slice(0, 14))}
            placeholder="8, 13 ou 14 chiffres"
          />
          <Input label="Producteur / domaine" value={winery} maxLength={180} onChange={(event) => setWinery(event.target.value)} />
          <Input label="Nom du vin" value={name} maxLength={180} onChange={(event) => setName(event.target.value)} />
          <Input label="Appellation" value={appellation} maxLength={180} onChange={(event) => setAppellation(event.target.value)} />
          <div className="vinora-form__two-columns">
            <Input
              label="Millésime"
              type="number"
              min={1800}
              max={2200}
              value={vintage}
              onChange={(event) => setVintage(event.target.value)}
              placeholder="2020"
            />
            <Select label="Couleur" value={color} onChange={(event) => setColor(event.target.value as DatasetColor | "")}>
              <option value="">Non renseignée</option>
              {DATASET_COLORS.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
            </Select>
          </div>
          {error ? <p className="aura-error-text" role="alert">{error}</p> : null}
        </form>
      ) : null}
    </Sheet>
  )
}
