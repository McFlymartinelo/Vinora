import { useState, type FormEvent } from "react"
import { Button } from "../../aura/react"
import { Sheet } from "../../shared/Sheet"
import { ASSIGNMENT_COLORS, CELLAR_TYPES, TYPE_PRESETS, defaultAssignments, type CellarType } from "../cellar/cellar-model"
import { CoachMark } from "./CoachMark"
import { currentStep, doneCount, STEP_ORDER, type OnboardingSteps } from "./onboarding-model"
import { useOnboarding } from "./OnboardingProvider"
import { ClockGlyph, GlassGlyph, ShelvesGlyph } from "./WelcomeScreen"
import "./onboarding.css"

const STEP_COPY: Record<keyof OnboardingSteps, { title: string; hint: string; waiting: string; action: string }> = {
  cellar: { title: "Décrire ma cave", hint: "Type, capacité, étagères", waiting: "", action: "Commencer" },
  bottle: { title: "Ajouter ma première bouteille", hint: "Scanner ou saisie manuelle", waiting: "Créez d’abord votre cave", action: "Scanner" },
  placed: { title: "La ranger sur une étagère", hint: "Indiquez la quantité et l’étagère", waiting: "Après l’étape 2", action: "Ajouter" },
  guard: { title: "Savoir quand la boire", hint: "Lire la fenêtre de garde", waiting: "Après l’étape 3", action: "Voir" },
}

/** Carte « Premiers pas » de l'accueil, tant que le tutoriel n'est pas masqué. */
export function FirstStepsCard({ onOpenScanner, onOpenBottle, onOpenAdvisor, onOpenCalendar, onOpenCellar3D }: {
  onOpenScanner: () => void
  onOpenBottle: (id: number) => void
  onOpenAdvisor: () => void
  onOpenCalendar: () => void
  onOpenCellar3D: () => void
}) {
  const { state, active, focus, setFocus, update, skip } = useOnboarding()
  if (!state || !active) return null

  const steps = state.steps
  const done = doneCount(steps)
  const current = currentStep(steps)

  function start(step: keyof OnboardingSteps) {
    if (step === "cellar") setFocus("cellar")
    else if (step === "bottle" || step === "placed") { setFocus("scanner"); onOpenScanner() }
    else if (state?.bottleId != null) { setFocus("guard"); onOpenBottle(state.bottleId) }
  }

  if (state.completed) {
    return (
      <section className="vinora-steps vinora-steps--done" aria-labelledby="vinora-steps-title" data-tour="first-steps">
        <span className="vinora-steps__seal" aria-hidden="true">✓</span>
        <p className="aura-eyebrow">Premiers pas terminés</p>
        <h2 id="vinora-steps-title" className="vinora-steps__title">Votre cave est en place.</h2>
        <p className="aura-muted">Continuez à scanner vos vins au fil des achats. Pour aller plus loin :</p>
        <ul className="vinora-steps__next">
          <li><button type="button" onClick={onOpenAdvisor}><span aria-hidden="true"><GlassGlyph /></span><span><strong>Conseiller d’accords</strong>Dites votre plat, VINORA choisit dans votre cave.</span></button></li>
          <li><button type="button" onClick={onOpenCalendar}><span aria-hidden="true"><ClockGlyph /></span><span><strong>Calendrier de garde</strong>Quand ouvrir chaque bouteille, année par année.</span></button></li>
          <li><button type="button" onClick={onOpenCellar3D}><span aria-hidden="true"><ShelvesGlyph /></span><span><strong>Ma cave en 3D</strong>Une couleur par étagère, vue d’ensemble.</span></button></li>
        </ul>
        <Button block variant="outline" onClick={() => void update({ dismissed: true })}>Fermer</Button>
        <p className="aura-hint vinora-steps__foot">Revoir ce guide : Profil › Revoir le tutoriel</p>
      </section>
    )
  }

  return (
    <>
      <section className="vinora-steps" aria-labelledby="vinora-steps-title" data-tour="first-steps">
        <div className="vinora-steps__head">
          <h2 id="vinora-steps-title" className="vinora-steps__title">Premiers pas</h2>
          <Button size="sm" variant="ghost" onClick={skip}>Masquer</Button>
        </div>
        <div className="vinora-steps__progress" role="progressbar" aria-valuemin={0} aria-valuemax={4} aria-valuenow={done} aria-label="Progression du tutoriel">
          <i style={{ width: `${done * 25}%` }} />
        </div>
        <p className="aura-hint">{done} sur 4 · environ 3 minutes</p>
        <ol className="vinora-steps__list">
          {STEP_ORDER.map((step, index) => {
            const isDone = steps[step]
            const isCurrent = step === current
            const copy = STEP_COPY[step]
            return (
              <li key={step} className="vinora-steps__item" data-state={isDone ? "done" : isCurrent ? "current" : "locked"}>
                <span className="vinora-steps__dot" aria-hidden="true">{isDone ? "✓" : index + 1}</span>
                <span className="vinora-steps__text">
                  <strong>{copy.title}</strong>
                  <small>{isDone ? "Fait" : isCurrent ? copy.hint : copy.waiting}</small>
                </span>
                {isCurrent ? (
                  <Button size="sm" variant="soft" onClick={() => start(step)}>{copy.action}</Button>
                ) : isDone ? (
                  <span className="aura-sr-only">Étape faite</span>
                ) : (
                  <span className="vinora-steps__lock">Verrouillé</span>
                )}
              </li>
            )
          })}
        </ol>
      </section>

      {focus === "checklist" ? (
        <CoachMark
          selector='[data-tour="first-steps"]'
          eyebrow="Votre guide"
          title="Quatre étapes, dans cet ordre"
          text="On commence par décrire votre cave : chaque bouteille aura ensuite une place. Cette liste reste sur l’accueil jusqu’à la fin."
          progress="1 / 5"
          primaryLabel="Décrire ma cave"
          onPrimary={() => setFocus("cellar")}
          onSkip={skip}
        />
      ) : null}

      <CellarSetupSheet
        open={focus === "cellar"}
        onClose={() => setFocus(null)}
        onCreated={() => setFocus("scanner-tab")}
      />
    </>
  )
}

/** Teintes claires : texte foncé pour rester lisible. */
const LIGHT_ASSIGNMENTS = new Set<string>(["Blanc", "Bulles", "Rosé"])

const TYPE_SHORT: Record<CellarType, { title: string; hint: string; letter: string }> = {
  service: { title: "Cave de service", hint: "Bouteilles prêtes, ouverte souvent", letter: "S" },
  vieillissement: { title: "Cave de vieillissement", hint: "Garde longue, température stable", letter: "V" },
  classique: { title: "Étagères murales", hint: "Pas de régulation de température", letter: "É" },
}

/** Étape 1 : version courte de « Configurer ma cave », qui crée aussi les emplacements. */
function CellarSetupSheet({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const { createCellar } = useOnboarding()
  const [type, setType] = useState<CellarType>("vieillissement")
  const [capacity, setCapacity] = useState(TYPE_PRESETS.vieillissement.capacity)
  const [shelves, setShelves] = useState(4)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const perShelf = Math.max(1, Math.round(capacity / shelves))
  const assignments = defaultAssignments(shelves)

  function pickType(next: CellarType) {
    setType(next)
    setCapacity(TYPE_PRESETS[next].capacity)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await createCellar({ type, capacity, shelves, temperature: TYPE_PRESETS[type].temperature })
      onCreated()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible de créer la cave.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Où rangez-vous vos bouteilles ?"
      description="Étape 1 sur 4 · Des valeurs approximatives suffisent, tout reste modifiable."
      footer={<Button block type="submit" form="vinora-cellar-setup" loading={saving}>Créer ma cave</Button>}
    >
      <form id="vinora-cellar-setup" className="vinora-setup" onSubmit={(event) => void submit(event)}>
        <fieldset className="vinora-setup__types">
          <legend className="aura-sr-only">Type de cave</legend>
          {CELLAR_TYPES.map((key) => (
            <label key={key} className="vinora-setup__type" data-selected={type === key || undefined}>
              <input type="radio" name="cellar-type" value={key} checked={type === key} onChange={() => pickType(key)} className="aura-sr-only" />
              <span className="vinora-setup__letter" aria-hidden="true">{TYPE_SHORT[key].letter}</span>
              <span><strong>{TYPE_SHORT[key].title}</strong><small>{TYPE_SHORT[key].hint}</small></span>
            </label>
          ))}
        </fieldset>

        <div className="vinora-setup__controls">
          <Stepper label="Capacité" unit="bouteilles" value={capacity} min={6} max={480} step={6} onChange={setCapacity} />
          <Stepper label="Étagères" value={shelves} min={2} max={8} step={1} onChange={setShelves} />
        </div>

        <div className="vinora-setup__preview" aria-label="Aperçu des étagères créées">
          {assignments.map((assignment, index) => (
            <span key={index} style={{ background: ASSIGNMENT_COLORS[assignment] }} data-light={LIGHT_ASSIGNMENTS.has(assignment) || undefined}>
              Étagère {index + 1} · {assignment}<em>≈ {perShelf} bt.</em>
            </span>
          ))}
        </div>
        <p className="aura-hint">Ces étagères deviennent vos emplacements. Couleurs, vue 3D et sous-emplacements se règlent ensuite depuis Ma cave.</p>
        {error ? <p className="aura-error-text" role="alert">{error}</p> : null}
      </form>
    </Sheet>
  )
}

function Stepper({ label, unit, value, min, max, step, onChange }: {
  label: string
  unit?: string
  value: number
  min: number
  max: number
  step: number
  onChange: (value: number) => void
}) {
  return (
    <div className="vinora-setup__stepper">
      <span>{label}</span>
      <div role="group" aria-label={label}>
        <Button size="sm" variant="outline" aria-label={`Diminuer : ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}>−</Button>
        <strong className="aura-num" aria-live="polite">{value}{unit ? <small> {unit}</small> : null}</strong>
        <Button size="sm" variant="outline" aria-label={`Augmenter : ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}>+</Button>
      </div>
    </div>
  )
}
