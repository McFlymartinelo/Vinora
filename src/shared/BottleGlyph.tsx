const BOTTLE_COLORS: Record<string, string> = {
  red: "#6e2337",
  white: "#d8c48c",
  rose: "#d98a86",
  orange: "#d58a4a",
  other: "#9a8574",
}

/** Silhouette de bouteille, teintée selon la couleur du vin. */
export function BottleGlyph({ color, className }: { color?: string; className?: string }) {
  const fill = BOTTLE_COLORS[color ?? "other"] ?? BOTTLE_COLORS.other
  return (
    <svg className={className} viewBox="0 0 30 64" aria-hidden="true">
      <path d="M12 2h6v6c0 3 1.5 4.5 3 7 2 3 3 5 3 9v36a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V24c0-4 1-6 3-9 1.5-2.5 3-4 3-7z" fill={fill} />
      <rect x="6" y="34" width="18" height="16" rx="2" fill="#fffdf8" opacity="0.85" />
    </svg>
  )
}

/** Vignette « étiquette » : fond crème avec la bouteille, quand aucune photo n'existe. */
export function BottleTile({ color, className }: { color?: string; className?: string }) {
  return (
    <span className={className} aria-hidden="true">
      <BottleGlyph color={color} className="vinora-bottle-tile__glyph" />
    </span>
  )
}
