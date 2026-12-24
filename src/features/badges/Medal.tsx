import type { BadgeTier } from "../../../lib/wine-regions"

/** Médaille d'une région, ou d'une collection (`collection`) avec la bouteille VINORA. */
export function Medal({ tier, tone, large = false, collection = false }: {
  tier: BadgeTier
  tone: string
  large?: boolean
  collection?: boolean
}) {
  return (
    <span
      className={`vinora-badges__medal${tier === 0 ? " is-locked" : ""}${large ? " is-large" : ""}`}
      data-tier={tier}
      data-tone={tone}
    >
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <circle className="vinora-badges__medal-ring" cx="32" cy="32" r="30" />
        <circle className="vinora-badges__medal-disc" cx="32" cy="32" r="24.5" />
        <circle className="vinora-badges__medal-rib" cx="32" cy="32" r="21" />
        {tier === 0
          ? <text x="32" y="43" textAnchor="middle" className="vinora-badges__medal-lock">?</text>
          : collection ? <BottleMark /> : <GrapeMark />}
      </svg>
    </span>
  )
}

function GrapeMark() {
  return (
    <svg x="20" y="16" width="24" height="24" viewBox="0 0 32 32" className="vinora-badges__medal-mark">
      <path d="M16 4c0 4-2 6-5 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M12 5c-4-3-7-2-9 0 3 3 6 3 9 1z" fill="currentColor" opacity=".85" />
      <g fill="currentColor">
        <circle cx="16" cy="12" r="3.1" /><circle cx="11" cy="16" r="3.1" /><circle cx="21" cy="16" r="3.1" />
        <circle cx="8.8" cy="21" r="3.1" /><circle cx="16" cy="20.4" r="3.1" /><circle cx="23.2" cy="21" r="3.1" />
        <circle cx="12" cy="25.5" r="3" /><circle cx="20" cy="25.5" r="3" /><circle cx="16" cy="29.6" r="2.6" />
      </g>
    </svg>
  )
}

function BottleMark() {
  return (
    <svg x="20" y="17" width="24" height="30" viewBox="0 0 192 337" className="vinora-badges__medal-mark">
      <path fill="currentColor" d="M30 0L162 0L162 45L142 81L142 140C142 174 192 201 192 252L192 286C192 314 169 337 141 337L51 337C23 337 0 314 0 286L0 252C0 201 50 174 50 140L50 81L30 45Z" />
    </svg>
  )
}
