import type { CellarType } from "../cellar/cellar-model"

export interface OnboardingSteps {
  /** Au moins un emplacement existe : on peut ranger du stock. */
  cellar: boolean
  /** Au moins une référence de vin enregistrée. */
  bottle: boolean
  /** Au moins une bouteille en stock sur un emplacement. */
  placed: boolean
  /** La fenêtre de garde a été expliquée sur une fiche. */
  guard: boolean
}

export interface OnboardingState {
  welcomeSeen: boolean
  dismissed: boolean
  steps: OnboardingSteps
  completed: boolean
  /** Bouteille à ouvrir pour l'étape « Quand la boire ? ». */
  bottleId: number | null
}

export type OnboardingPatch = Partial<Record<"welcomeSeen" | "guardSeen" | "dismissed" | "restart", true>>

export interface OnboardingCellarInput {
  type: CellarType
  capacity: number
  shelves: number
  temperature: number
}

/**
 * Bulle guidée en cours : une seule à la fois.
 * - checklist : présente la carte Premiers pas sur l'accueil ;
 * - cellar : ouvre la feuille « Décrire ma cave » ;
 * - scanner-tab : pointe l'onglet Scanner ;
 * - scanner : explique la zone de scan ;
 * - guard : explique la fenêtre de garde sur la fiche ;
 * - finished : la dernière bulle est validée, retour à l'accueil.
 */
export type OnboardingFocus = "checklist" | "cellar" | "scanner-tab" | "scanner" | "guard" | "finished" | null

export const STEP_ORDER = ["cellar", "bottle", "placed", "guard"] as const satisfies ReadonlyArray<keyof OnboardingSteps>

export function doneCount(steps: OnboardingSteps): number {
  return STEP_ORDER.filter((step) => steps[step]).length
}

/** Première étape non faite, dans l'ordre imposé. */
export function currentStep(steps: OnboardingSteps): keyof OnboardingSteps | null {
  return STEP_ORDER.find((step) => !steps[step]) ?? null
}

async function readJson(response: Response, fallback: string) {
  const payload = await response.json().catch(() => ({})) as { error?: unknown }
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : fallback)
  return payload
}

export async function fetchOnboarding(signal?: AbortSignal): Promise<OnboardingState> {
  const response = await fetch("/api/onboarding", {
    credentials: "same-origin",
    headers: { Accept: "application/json" },
    signal,
  })
  return await readJson(response, "Le tutoriel est indisponible.") as OnboardingState
}

export async function patchOnboarding(patch: OnboardingPatch): Promise<OnboardingState> {
  const response = await fetch("/api/onboarding", {
    method: "PATCH",
    credentials: "same-origin",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  })
  return await readJson(response, "Impossible d'enregistrer la progression.") as OnboardingState
}

export async function createOnboardingCellar(input: OnboardingCellarInput): Promise<OnboardingState & { createdLocations: number }> {
  const response = await fetch("/api/onboarding/cellar", {
    method: "POST",
    credentials: "same-origin",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
  return await readJson(response, "Impossible de créer la cave.") as OnboardingState & { createdLocations: number }
}
