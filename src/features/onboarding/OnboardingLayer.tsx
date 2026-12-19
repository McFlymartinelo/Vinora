import { useEffect } from "react"
import { CoachMark } from "./CoachMark"
import { useOnboarding } from "./OnboardingProvider"
import { WelcomeScreen } from "./WelcomeScreen"

/** Éléments du tutoriel qui dépendent de l'onglet affiché par l'app. */
export function OnboardingLayer({ tab, userName, onNavigate }: {
  tab: string
  userName?: string | null
  onNavigate: (tab: "home" | "scanner") => void
}) {
  const { state, active, focus, setFocus, update, skip } = useOnboarding()

  // L'utilisateur a touché l'onglet Scanner lui-même : on enchaîne.
  useEffect(() => {
    if (focus === "scanner-tab" && tab === "scanner") setFocus("scanner")
  }, [focus, tab, setFocus])

  // Fin du parcours depuis la fiche : retour à l'accueil, où la carte affiche la suite.
  useEffect(() => {
    if (focus !== "finished") return
    setFocus(null)
    onNavigate("home")
  }, [focus, setFocus, onNavigate])

  if (!state || !active) return null

  if (!state.welcomeSeen) {
    return (
      <WelcomeScreen
        name={userName}
        onStart={() => {
          void update({ welcomeSeen: true })
          onNavigate("home")
          setFocus(state.steps.cellar ? null : "checklist")
        }}
        onLater={() => { void update({ welcomeSeen: true }) }}
      />
    )
  }

  if (focus === "scanner-tab" && tab === "home") {
    return (
      <CoachMark
        selector='[data-tab-id="scanner"]'
        eyebrow="Étape 2"
        title="Ajoutez votre première bouteille"
        text="Votre cave est créée. Touchez Scanner et visez l’étiquette ou le code-barres : VINORA préremplit la fiche du vin."
        progress="3 / 5"
        primaryLabel="Ouvrir le scanner"
        onPrimary={() => { setFocus("scanner"); onNavigate("scanner") }}
        onSkip={skip}
      />
    )
  }

  return null
}
