import type { ButtonHTMLAttributes, ReactNode } from "react"
import { Button, cn } from "./aura/react"

export interface BackButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** « Retour » par défaut : un seul libellé, un seul aspect dans toute l'app. */
  children?: ReactNode
}

/**
 * L'unique bouton de retour de VINORA : même icône, même taille, même place
 * (en haut à gauche du contenu), quel que soit l'écran secondaire.
 */
export function BackButton({ children = "Retour", className, ...rest }: BackButtonProps) {
  return (
    <Button
      {...rest}
      variant="ghost"
      size="sm"
      icon={<BackGlyph />}
      className={cn("vinora-back", className)}
    >
      {children}
    </Button>
  )
}

function BackGlyph() {
  return (
    <svg
      className="vinora-back__glyph"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m14 6-6 6 6 6" />
    </svg>
  )
}
