import { useEffect, useState, type FormEvent } from "react"
import { useAuth } from "../../aura/auth/react"
import {
  Avatar,
  Badge,
  Button,
  Card,
  Input,
  ListRow,
  PwaInstallCard,
  Sheet,
} from "../../aura/react"
import { BackButton } from "../../BackButton"
import { PushCard } from "../../aura/notify/react"
import "./profile.css"

const EMPTY_PASSWORD = { current: "", next: "", confirm: "" }

function messageOf(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Une erreur est survenue. Réessaie dans un instant."
}

function initialsOf(name: string, email: string): string {
  const parts = name.split(/[\s._-]+/).filter(Boolean)
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  }
  return (name || email.split("@")[0] || "?").slice(0, 2).toUpperCase()
}

function memberSince(value?: string): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(date)
}

/** Écran de profil : identité, sécurité, notifications/PWA et changement de compte. */
export function ProfilePage({ onBack }: { onBack: () => void }) {
  const { user, updateProfile, changePassword, signOut } = useAuth()
  const [displayName, setDisplayName] = useState(user?.displayName ?? "")
  const [savingName, setSavingName] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [passwordSheet, setPasswordSheet] = useState(false)
  const [passwords, setPasswords] = useState(EMPTY_PASSWORD)
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [signOutSheet, setSignOutSheet] = useState(false)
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
    setPasswordSheet(true)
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
      setPasswordSheet(false)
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

  return (
    <div className="aura-content vinora-profile">
      <BackButton onClick={onBack} />
      <header className="vinora-profile__heading">
        <p className="aura-eyebrow">VOTRE ESPACE</p>
        <h1 className="aura-h1">Mon profil</h1>
        <p className="aura-muted">Ta cave et tes préférences, propres à ce compte.</p>
      </header>

      {notice ? (
        <p className="aura-auth__notice" role="status">
          {notice}
        </p>
      ) : null}

      <Card className="vinora-profile__identity">
        <Avatar className="vinora-profile__avatar" aria-hidden="true">
          {initialsOf(name, user.email)}
        </Avatar>
        <div className="vinora-profile__identity-body">
          <div className="vinora-profile__identity-name">
            <span className="aura-h3">{name}</span>
            {user.emailVerified ? (
              <Badge tone="success">Email vérifié</Badge>
            ) : (
              <Badge tone="warn">Email à vérifier</Badge>
            )}
          </div>
          <span className="aura-small">{user.email}</span>
          {created ? <span className="aura-hint">Membre depuis {created}</span> : null}
        </div>
      </Card>

      <Card>
        <h2 className="aura-h3">Informations personnelles</h2>
        <p className="aura-hint">Le nom affiché personnalise ton accueil et tes dégustations.</p>
        <form className="vinora-profile__form" onSubmit={(event) => void saveName(event)}>
          <Input
            label="Nom affiché"
            autoComplete="name"
            maxLength={50}
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            error={nameError ?? undefined}
          />
          <Button type="submit" size="sm" loading={savingName}>
            Enregistrer
          </Button>
        </form>
      </Card>

      <Card>
        <h2 className="aura-h3">Paramètres de la cave</h2>
        <p className="aura-hint">
          La température de la cave sert à calculer le temps de sortie des bouteilles avant le service et à ajuster la fin de garde (une cave à 10 °C ou moins prolonge d’un an les vins de garde).
        </p>
        <form className="vinora-profile__form" onSubmit={(event) => void saveCellarSettings(event)}>
          <Input
            label="Température de la cave (°C)"
            type="number"
            min={4}
            max={24}
            value={cellarTempC}
            onChange={(event) => setCellarTempC(event.target.value)}
            hint="Ex. 12 °C en cave traditionnelle, 10 °C en cave réglée."
            error={cellarError ?? undefined}
          />
          <Button type="submit" size="sm" loading={savingCellar}>
            Enregistrer
          </Button>
        </form>
      </Card>

      <Card>
        <h2 className="aura-h3">Sécurité</h2>
        <ListRow
          icon={<LockGlyph />}
          title="Mot de passe"
          subtitle="Modifier le mot de passe de ce compte"
          onClick={openPassword}
        />
      </Card>

      <section className="vinora-profile__section">
        <h2 className="aura-h3">Notifications & installation</h2>
        <PushCard appName="VINORA" />
        <PwaInstallCard appName="VINORA" />
        <p className="aura-hint">
          Sur iPhone, ouvre VINORA dans Safari puis « Partager → Ajouter à l'écran d'accueil ».
        </p>
      </section>

      <Card>
        <h2 className="aura-h3">Changer de profil</h2>
        <p className="aura-hint">
          Un ami peut se connecter avec son propre compte : ses bouteilles restent séparées des tiennes.
        </p>
        <Button
          variant="outline"
          icon={<SwitchGlyph />}
          onClick={() => {
            setNotice(null)
            setSignOutSheet(true)
          }}
        >
          Se déconnecter
        </Button>
      </Card>

      <Sheet
        open={passwordSheet}
        onClose={() => setPasswordSheet(false)}
        title="Changer le mot de passe"
        description="Le changement prend effet immédiatement sur ce compte."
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
        open={signOutSheet}
        onClose={() => setSignOutSheet(false)}
        title="Changer de profil ?"
        description="Tu quittes ce compte. Une autre personne pourra alors se connecter avec le sien."
      >
        <div className="vinora-profile__actions">
          <Button variant="ghost" onClick={() => setSignOutSheet(false)}>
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

function LockGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="10" width="14" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  )
}

function SwitchGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 4h4a1 1 0 0 1 1 1v4M20 4l-5 5M9 20H5a1 1 0 0 1-1-1v-4M4 20l5-5" />
    </svg>
  )
}
