import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import {
  createOnboardingCellar,
  fetchOnboarding,
  patchOnboarding,
  type OnboardingCellarInput,
  type OnboardingFocus,
  type OnboardingPatch,
  type OnboardingState,
} from "./onboarding-model"

interface OnboardingContextValue {
  state: OnboardingState | null
  /** Le tutoriel est en cours : carte visible sur l'accueil et aides affichées. */
  active: boolean
  focus: OnboardingFocus
  setFocus: (focus: OnboardingFocus) => void
  update: (patch: OnboardingPatch) => Promise<void>
  createCellar: (input: OnboardingCellarInput) => Promise<number>
  /** Masque le tutoriel et ferme toute bulle. */
  skip: () => void
}

const INACTIVE: OnboardingContextValue = {
  state: null,
  active: false,
  focus: null,
  setFocus: () => {},
  update: async () => {},
  createCellar: async () => 0,
  skip: () => {},
}

const OnboardingContext = createContext<OnboardingContextValue>(INACTIVE)

export function OnboardingProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<OnboardingState | null>(null)
  const [focus, setFocus] = useState<OnboardingFocus>(null)

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      setState(await fetchOnboarding(signal))
    } catch {
      // Le tutoriel est un bonus : l'app reste utilisable sans lui.
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    const onDataChanged = () => { void refresh() }
    window.addEventListener("vinora:data-changed", onDataChanged)
    return () => {
      controller.abort()
      window.removeEventListener("vinora:data-changed", onDataChanged)
    }
  }, [refresh])

  const update = useCallback(async (patch: OnboardingPatch) => {
    // Réponse optimiste pour ne pas faire attendre l'interface.
    setState((current) => current && {
      ...current,
      welcomeSeen: patch.restart ? Boolean(patch.welcomeSeen) : current.welcomeSeen || Boolean(patch.welcomeSeen),
      dismissed: patch.restart ? Boolean(patch.dismissed) : current.dismissed || Boolean(patch.dismissed),
      steps: { ...current.steps, guard: patch.restart ? Boolean(patch.guardSeen) : current.steps.guard || Boolean(patch.guardSeen) },
    })
    try {
      setState(await patchOnboarding(patch))
    } catch {
      void refresh()
    }
  }, [refresh])

  const createCellar = useCallback(async (input: OnboardingCellarInput) => {
    const next = await createOnboardingCellar(input)
    setState(next)
    return next.createdLocations
  }, [])

  const skip = useCallback(() => {
    setFocus(null)
    void update({ dismissed: true })
  }, [update])

  const value = useMemo<OnboardingContextValue>(() => ({
    state,
    active: Boolean(state && !state.dismissed),
    focus,
    setFocus,
    update,
    createCellar,
    skip,
  }), [state, focus, update, createCellar, skip])

  return <OnboardingContext.Provider value={value}>{children}</OnboardingContext.Provider>
}

export function useOnboarding() {
  return useContext(OnboardingContext)
}
