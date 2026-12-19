import { useEffect, useRef } from "react"
import { BrandMark } from "../../BrandMark"
import { Button } from "../../aura/react"
import "./onboarding.css"

/** Écran plein affiché une seule fois, à la première connexion d'un compte sans cave. */
export function WelcomeScreen({ name, onStart, onLater }: {
  name?: string | null
  onStart: () => void
  onLater: () => void
}) {
  const startRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    startRef.current?.querySelector<HTMLButtonElement>("button")?.focus()
  }, [])

  return (
    <div className="vinora-welcome" role="dialog" aria-modal="true" aria-labelledby="vinora-welcome-title">
      <div className="vinora-welcome__inner">
        <BrandMark className="vinora-mark vinora-welcome__mark" />
        <h1 id="vinora-welcome-title" className="vinora-welcome__title">
          {name ? `Bienvenue dans votre cave, ${name}.` : "Bienvenue dans votre cave."}
        </h1>
        <p className="vinora-welcome__lead">En trois minutes, on installe l’essentiel ensemble.</p>
        <ul className="vinora-welcome__promises">
          <li>
            <span className="vinora-welcome__icon" aria-hidden="true"><ShelvesGlyph /></span>
            <span><strong>Savoir ce que j’ai</strong>Chaque bouteille, sa quantité et son étagère.</span>
          </li>
          <li>
            <span className="vinora-welcome__icon" aria-hidden="true"><ClockGlyph /></span>
            <span><strong>Savoir ce qui est prêt</strong>VINORA suit la fenêtre de garde de chaque vin.</span>
          </li>
          <li>
            <span className="vinora-welcome__icon" aria-hidden="true"><GlassGlyph /></span>
            <span><strong>Choisir quoi boire ce soir</strong>Selon le plat, parmi vos bouteilles.</span>
          </li>
        </ul>
        <div className="vinora-welcome__actions" ref={startRef}>
          <Button block size="lg" onClick={onStart}>C’est parti</Button>
          <Button block variant="ghost" onClick={onLater}>Plus tard, je découvre seul</Button>
        </div>
      </div>
    </div>
  )
}

export function ShelvesGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="3" width="16" height="18" rx="2" /><path d="M4 9h16M4 15h16" />
    </svg>
  )
}

export function ClockGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" />
    </svg>
  )
}

export function GlassGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 3h10l-1 7a4 4 0 0 1-8 0L7 3Z" /><path d="M12 14v6M8.5 21h7" />
    </svg>
  )
}
