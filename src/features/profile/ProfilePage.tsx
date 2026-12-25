import { initialsOf } from "./initials"
import { useEffect, useState, type FormEvent, type ReactNode } from "react"
import { useAuth } from "../../aura/auth/react"
import {
  Avatar,
  Badge,
  Button,
  Input,
  PwaInstallCard,
  Sheet,
} from "../../aura/react"
import { BackButton } from "../../BackButton"
import { PushCard, usePush } from "../../aura/notify/react"
import { playSound, setSoundsEnabled, soundsEnabled } from "../../shared/sounds"
import { useOnboarding } from "../onboarding/OnboardingProvider"
import "./profile.css"

const EMPTY_PASSWORD = { current: "", next: "", confirm: "" }

function messageOf(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Une erreur est survenue. Réessaie dans un instant."
}

function memberSince(value?: string): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(date)
}

const CELLAR_TYPE_LABELS: Record<string, string> = {
  service: "De service",
  vieillissement: "De vieillissement",
  classique: "Classique",
}

type ProfileSheet = "name" | "temp" | "password" | "notifications" | "signout" | null

interface ProfileFigures {
  bottles: number | null
  tastings: number | null
  averageRatingTenths: number | null
  locations: number | null
  cellarType: string | null
}

/** Écran de profil : identité, chiffres, réglages en lignes, feuilles de modification. */
export function ProfilePage({ onBack, onOpenCellarConfig, onOpenLocations, onOpenBadges, onOpenFriends, onOpenDataset }: {
  onBack: () => void
  onOpenCellarConfig: () => void
  onOpenLocations: () => void
  onOpenBadges: () => void
  onOpenFriends: () => void
  onOpenDataset: () => void
}) {
  const { user, updateProfile, changePassword, signOut } = useAuth()
  const onboarding = useOnboarding()
  const [displayName, setDisplayName] = useState(user?.displayName ?? "")
  const [savingName, setSavingName] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [sheet, setSheet] = useState<ProfileSheet>(null)
  const [figures, setFigures] = useState<ProfileFigures>({ bottles: null, tastings: null, averageRatingTenths: null, locations: null, cellarType: null })
  const push = usePush()
  const [soundsOn, setSoundsOn] = useState(soundsEnabled)
  const [passwords, setPasswords] = useState(EMPTY_PASSWORD)
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [cellarTempC, setCellarTempC] = useState("12")
  const [savingCellar, setSavingCellar] = useState(false)
  const [cellarError, setCellarError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    void fetch("/api/settings", { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() as Promise<{ cellarTempC?: number; settings?: { cellarTempC?: number } }> : null)
      .then((payload) => {
        if (controller.signal.aborted || !payload) return
        const value = payload.cellarTempC ?? payload.settings?.cellarTempC
        if (typeof value === "number") setCellarTempC(String(value))
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const load = async <T,>(url: string): Promise<T | null> => {
      try {
        const response = await fetch(url, { credentials: "same-origin", signal: controller.signal, headers: { Accept: "application/json" } })
        return response.ok ? await response.json() as T : null
      } catch {
        return null
      }
    }
    void Promise.all([
      load<{ summary?: { bottlesCount?: number } }>("/api/dashboard"),
      load<{ tastingSummary?: { tastingCount?: number; averageRatingTenths?: number | null } }>("/api/statistics"),
      load<{ data?: unknown[] }>("/api/locations"),
      load<{ type?: string }>("/api/cellar-config"),
    ]).then(([dashboard, statistics, locations, cellar]) => {
      if (controller.signal.aborted) return
      setFigures({
        bottles: dashboard?.summary?.bottlesCount ?? null,
        tastings: statistics?.tastingSummary?.tastingCount ?? null,
        averageRatingTenths: statistics?.tastingSummary?.averageRatingTenths ?? null,
        locations: Array.isArray(locations?.data) ? locations.data.length : null,
        cellarType: cellar?.type ?? null,
      })
    })
    return () => controller.abort()
  }, [])

  if (!user) return null

  async function saveCellarSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsed = Number(cellarTempC)
    if (!Number.isInteger(parsed) || parsed < 4 || parsed > 24) {
      setCellarError("La température de la cave doit être un entier entre 4 et 24 °C.")
      return
    }
    setSavingCellar(true)
    setCellarError(null)
    setNotice(null)
    try {
      const response = await fetch("/api/settings", {
        method: "PUT",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ cellarTempC: parsed }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Impossible d’enregistrer les paramètres de la cave.")
      setNotice("Température de la cave mise à jour.")
      setSheet(null)
    } catch (caught) {
      setCellarError(messageOf(caught))
    } finally {
      setSavingCellar(false)
    }
  }

  const name = user.displayName?.trim() || user.email.split("@")[0] || "Mon profil"
  const created = memberSince(user.createdAt)

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = displayName.trim()
    if (!next) {
      setNameError("Le nom affiché ne peut pas être vide.")
      return
    }
    setSavingName(true)
    setNameError(null)
    setNotice(null)
    try {
      await updateProfile({ displayName: next })
      setNotice("Nom affiché mis à jour.")
      setSheet(null)
    } catch (caught) {
      setNameError(messageOf(caught))
    } finally {
      setSavingName(false)
    }
  }

  function change(field: keyof typeof EMPTY_PASSWORD) {
    return (event: { target: { value: string } }) => {
      const value = event.target.value
      setPasswords((current) => ({ ...current, [field]: value }))
    }
  }

  function openPassword() {
    setPasswords(EMPTY_PASSWORD)
    setPasswordError(null)
    setNotice(null)
    setSheet("password")
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPasswordError(null)
    if (passwords.next.length < 8) {
      setPasswordError("Le nouveau mot de passe doit contenir au moins 8 caractères.")
      return
    }
    if (passwords.next !== passwords.confirm) {
      setPasswordError("Les deux nouveaux mots de passe ne correspondent pas.")
      return
    }
    setPasswordBusy(true)
    try {
      await changePassword({
        currentPassword: passwords.current,
        newPassword: passwords.next,
      })
      setPasswords(EMPTY_PASSWORD)
      setSheet(null)
      setNotice("Mot de passe mis à jour.")
    } catch (caught) {
      setPasswordError(messageOf(caught))
    } finally {
      setPasswordBusy(false)
    }
  }

  async function confirmSignOut() {
    setSigningOut(true)
    try {
      await signOut()
    } catch (caught) {
      setSigningOut(false)
      setNotice(messageOf(caught))
    }
  }

  function toggleSounds() {
    const next = !soundsOn
    setSoundsEnabled(next)
    setSoundsOn(next)
    if (next) playSound("toast")
  }

  const pushOn = Boolean(push.status?.enabled && push.status?.subscribed)
  const tempNumber = Number(cellarTempC)

  return (
    <div className="aura-content vinora-profile">
      <BackButton onClick={onBack} />

      {notice ? (
        <p className="aura-auth__notice" role="status">
          {notice}
        </p>
      ) : null}

      <section className="vinora-profile__id">
        <div className="vinora-profile__avatar-wrap">
          <Avatar className="vinora-profile__avatar" aria-hidden="true">
            {initialsOf(name, user.email)}
          </Avatar>
          <button type="button" className="vinora-profile__edit" aria-label="Modifier le nom affiché" onClick={() => { setDisplayName(user.displayName ?? ""); setNameError(null); setSheet("name") }}>✎</button>
        </div>
        <h1 className="aura-h1">{name}</h1>
        <p className="aura-small">{user.email}</p>
        <div className="vinora-profile__pills">
          {user.emailVerified ? <Badge tone="success">Email vérifié</Badge> : <Badge tone="warn">Email à vérifier</Badge>}
          {created ? <Badge tone="neutral">Membre depuis {created}</Badge> : null}
        </div>
      </section>

      <section className="vinora-profile__stats" aria-label="Mes chiffres">
        <div><strong className="aura-num">{figures.bottles ?? "—"}</strong><span>Bouteilles</span></div>
        <div><strong className="aura-num">{figures.tastings ?? "—"}</strong><span>Dégustations</span></div>
        <div><strong className="aura-num">{figures.averageRatingTenths == null ? "—" : (figures.averageRatingTenths / 10).toFixed(1).replace(".", ",")}</strong><span>Note moy.</span></div>
      </section>

      <section className="vinora-profile__group-wrap" aria-labelledby="profile-cave-title">
        <h2 className="vinora-profile__lbl" id="profile-cave-title">Ma cave</h2>
        <div className="vinora-profile__group">
          <SettingRow icon={<GearGlyph />} title="Configurer ma cave" hint="Type, étagères, capacité" value={figures.cellarType ? CELLAR_TYPE_LABELS[figures.cellarType] ?? figures.cellarType : undefined} onClick={onOpenCellarConfig} />
          <SettingRow icon={<SnowGlyph />} title="Température de la cave" hint="Sert au temps de sortie et à la garde" value={`${cellarTempC} °C`} onClick={() => { setCellarError(null); setSheet("temp") }} />
          <SettingRow icon={<PinGlyph />} title="Emplacements" hint="Où est rangée chaque bouteille" value={figures.locations == null ? undefined : String(figures.locations)} onClick={onOpenLocations} />
          <SettingRow icon={<AtlasGlyph />} title="Mon atlas" hint="Collectionne les badges des régions viticoles" onClick={onOpenBadges} />
        </div>
      </section>

      <section className="vinora-profile__group-wrap" aria-labelledby="profile-sharing-title">
        <h2 className="vinora-profile__lbl" id="profile-sharing-title">Partage</h2>
        <div className="vinora-profile__group">
          <SettingRow icon={<FriendsGlyph />} title="Amis et caves partagées" hint="Donner ou recevoir un accès en lecture seule" onClick={onOpenFriends} />
        </div>
      </section>

      <section className="vinora-profile__group-wrap" aria-labelledby="profile-account-title">
        <h2 className="vinora-profile__lbl" id="profile-account-title">Compte</h2>
        <div className="vinora-profile__group">
          <SettingRow icon={<UserGlyph />} title="Nom affiché" hint="Personnalise ton accueil" value={name} onClick={() => { setDisplayName(user.displayName ?? ""); setNameError(null); setSheet("name") }} />
          <SettingRow icon={<LockGlyph />} title="Mot de passe" hint="Modifier le mot de passe de ce compte" onClick={openPassword} />
          <SettingRow
            icon={<BellGlyph />}
            title="Notifications"
            hint="Rappels « à boire bientôt »"
            value={push.status ? <Badge tone={pushOn ? "success" : "neutral"}>{pushOn ? "Activées" : "Désactivées"}</Badge> : undefined}
            onClick={() => setSheet("notifications")}
          />
          <SettingRow
            icon={<SoundGlyph />}
            title="Sons"
            hint="Bouchon, verres et scanner, sur cet appareil"
            value={<Badge tone={soundsOn ? "success" : "neutral"}>{soundsOn ? "Activés" : "Désactivés"}</Badge>}
            pressed={soundsOn}
            onClick={toggleSounds}
          />
        </div>
      </section>

      <section className="vinora-profile__group-wrap" aria-labelledby="profile-help-title">
        <h2 className="vinora-profile__lbl" id="profile-help-title">Aide</h2>
        <div className="vinora-profile__group">
          <SettingRow icon={<GearGlyph />} title="Collecte de photos" hint="Améliorer la reconnaissance des étiquettes" onClick={onOpenDataset} />
          <SettingRow
            icon={<GuideGlyph />}
            title="Revoir le tutoriel"
            hint="Les premiers pas : cave, bouteilles, garde"
            onClick={() => { onboarding.setFocus(null); void onboarding.update({ restart: true }); onBack() }}
          />
        </div>
      </section>

      <PwaInstallCard appName="VINORA" title="Emporte VINORA avec toi" description="Ajoute l’appli à ton écran d’accueil. Sur iPhone : Partager → Ajouter à l’écran d’accueil." />

      <button type="button" className="vinora-profile__logout" onClick={() => { setNotice(null); setSheet("signout") }}>Se déconnecter</button>
      <p className="aura-hint vinora-profile__tagline">VINORA · Votre cave, au bon moment.</p>
      <p className="aura-hint vinora-profile__tagline">
        Sons : extraits de <a href="https://commons.wikimedia.org/wiki/File:WWS_Sparklingwineopeningpouringandmakingatoast.ogg" target="_blank" rel="noreferrer">Work With Sounds / Technical Museum of Slovenia</a>, <a href="https://creativecommons.org/licenses/by/4.0/deed.fr" target="_blank" rel="noreferrer">CC BY 4.0</a>.
      </p>

      <Sheet
        open={sheet === "name"}
        onClose={() => setSheet(null)}
        title="Nom affiché"
        description="Personnalise ton accueil et tes dégustations."
        className="vinora-form-sheet"
      >
        <form className="vinora-profile__form" onSubmit={(event) => void saveName(event)}>
          <Input
            label="Nom"
            autoComplete="name"
            maxLength={50}
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            error={nameError ?? undefined}
            autoFocus
          />
          <Button type="submit" block loading={savingName}>Enregistrer</Button>
        </form>
      </Sheet>

      <Sheet
        open={sheet === "temp"}
        onClose={() => setSheet(null)}
        title="Température de la cave"
        description="Entre 4 et 24 °C."
        className="vinora-form-sheet"
      >
        <form className="vinora-profile__form" onSubmit={(event) => void saveCellarSettings(event)}>
          <div className="vinora-profile__stepper">
            <button type="button" aria-label="Moins" onClick={() => setCellarTempC(String(Math.max(4, (Number.isFinite(tempNumber) ? tempNumber : 12) - 1)))}>−</button>
            <strong className="aura-num">{cellarTempC}<small> °C</small></strong>
            <button type="button" aria-label="Plus" onClick={() => setCellarTempC(String(Math.min(24, (Number.isFinite(tempNumber) ? tempNumber : 12) + 1)))}>+</button>
          </div>
          <p className="aura-hint">12 °C en cave traditionnelle, 10 °C en cave réglée. Une cave à 10 °C ou moins prolonge d’un an les vins de garde. Elle sert aussi à calculer le temps de sortie avant le service.</p>
          {cellarError ? <p className="aura-error-text" role="alert">{cellarError}</p> : null}
          <Button type="submit" block loading={savingCellar}>Enregistrer</Button>
        </form>
      </Sheet>

      <Sheet
        open={sheet === "password"}
        onClose={() => setSheet(null)}
        title="Changer le mot de passe"
        description="Le changement prend effet immédiatement sur ce compte."
        className="vinora-form-sheet"
      >
        <form className="vinora-profile__form" onSubmit={(event) => void savePassword(event)}>
          <Input
            label="Mot de passe actuel"
            type="password"
            autoComplete="current-password"
            required
            value={passwords.current}
            onChange={change("current")}
          />
          <Input
            label="Nouveau mot de passe"
            type="password"
            autoComplete="new-password"
            minLength={8}
            hint="8 caractères minimum"
            required
            value={passwords.next}
            onChange={change("next")}
          />
          <Input
            label="Confirmer le nouveau mot de passe"
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
            value={passwords.confirm}
            onChange={change("confirm")}
          />
          {passwordError ? (
            <p className="aura-error-text" role="alert">
              {passwordError}
            </p>
          ) : null}
          <Button type="submit" block loading={passwordBusy}>
            Mettre à jour
          </Button>
        </form>
      </Sheet>

      <Sheet
        open={sheet === "notifications"}
        onClose={() => { setSheet(null); void push.refresh() }}
        title="Notifications"
        className="vinora-form-sheet"
      >
        <PushCard appName="VINORA" />
      </Sheet>

      <Sheet
        open={sheet === "signout"}
        onClose={() => setSheet(null)}
        title="Se déconnecter ?"
        description="Tu quittes ce compte. Une autre personne pourra se connecter avec le sien : ses bouteilles restent séparées des tiennes."
      >
        <div className="vinora-profile__actions">
          <Button variant="ghost" onClick={() => setSheet(null)}>
            Annuler
          </Button>
          <Button variant="danger" loading={signingOut} onClick={() => void confirmSignOut()}>
            Se déconnecter
          </Button>
        </div>
      </Sheet>
    </div>
  )
}

function SettingRow({ icon, title, hint, value, pressed, onClick }: {
  icon: ReactNode
  title: string
  hint: string
  value?: ReactNode
  /** Ligne qui bascule un réglage sur place, au lieu d'ouvrir un écran. */
  pressed?: boolean
  onClick: () => void
}) {
  return (
    <button type="button" className="vinora-profile__row" aria-pressed={pressed} onClick={onClick}>
      <span className="vinora-profile__row-icon" aria-hidden="true">{icon}</span>
      <span className="vinora-profile__row-body"><strong>{title}</strong><small>{hint}</small></span>
      <span className="vinora-profile__row-value">{value}{pressed === undefined ? <i aria-hidden="true">›</i> : null}</span>
    </button>
  )
}

function GuideGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01" />
    </svg>
  )
}

function LockGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="10" width="14" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  )
}

function GearGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
    </svg>
  )
}

function SnowGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" />
    </svg>
  )
}

function PinGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 21s6-5.2 6-10a6 6 0 0 0-12 0c0 4.800 6 10 6 10Z" />
      <circle cx="12" cy="11" r="2" />
    </svg>
  )
}

function AtlasGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="6" strokeDasharray="2 2" />
      <path d="M12 8.5v2M10 12h4M11 15h2" />
    </svg>
  )
}

function FriendsGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20a6 6 0 0 1 12 0" />
      <path d="M16 5.5a3 3 0 0 1 0 5.5M18 14a6 6 0 0 1 3 5" />
    </svg>
  )
}

function UserGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  )
}

function SoundGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 10v4h3l5 4V6l-5 4H4ZM15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10" />
    </svg>
  )
}

function BellGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2ZM10 20a2 2 0 0 0 4 0" />
    </svg>
  )
}
