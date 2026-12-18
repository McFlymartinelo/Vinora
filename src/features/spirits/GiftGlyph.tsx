import { cn } from "../../aura/react"

export function GiftGlyph({ className }: { className?: string }) {
  return (
    <svg
      className={cn("vinora-spirit-gift-glyph", className)}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3.5" y="9" width="17" height="11.5" rx="1.8" />
      <path d="M12 9v11.5M2.8 12.6h18.4" />
      <path d="M12 9C10.7 6.3 7.4 4.8 6.3 6.7 5.2 8.6 8.5 9 12 9Z" />
      <path d="M12 9c1.3-2.7 4.6-4.2 5.7-2.3 1.1 1.9-2.2 2.3-5.7 2.3Z" />
    </svg>
  )
}
