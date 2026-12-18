import { useId } from "react"
import { cn } from "../../aura/react"

const BODY = "M25 2h10v7c0 2 .8 10 .8 18v7c0 5 12.2 7 12.2 18v66a6 6 0 0 1-6 6H18a6 6 0 0 1-6-6V52c0-11 12.2-13 12.2-18v-7c0-8 .8-16 .8-18z"

/**
 * Silhouette de bouteille de spiritueux dont le liquide suit le niveau restant.
 * `theme="dark"` s'utilise sur les héros sombres, `theme="light"` sur les surfaces claires.
 */
export function SpiritBottleGlyph({
  fillPercent,
  theme = "dark",
  className,
}: {
  fillPercent: number
  theme?: "dark" | "light"
  className?: string
}) {
  const clipId = `spirit-bottle-${useId().replace(/:/g, "")}`
  const pct = Math.max(0, Math.min(100, Number.isFinite(fillPercent) ? fillPercent : 0))
  const top = 123 - (123 - 50) * pct / 100
  return (
    <svg
      className={cn("vinora-spirit-bottle", `vinora-spirit-bottle--${theme}`, className)}
      viewBox="0 0 60 132"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <path d={BODY} />
        </clipPath>
      </defs>
      <path className="vinora-spirit-bottle__body" d={BODY} />
      {pct > 0 ? (
        <g clipPath={`url(#${clipId})`}>
          <rect
            className="vinora-spirit-bottle__liquid"
            x={8}
            y={Number(top.toFixed(1))}
            width={44}
            height={Number((124 - top).toFixed(1))}
          />
          <rect
            className="vinora-spirit-bottle__surface"
            x={8}
            y={Number(top.toFixed(1))}
            width={44}
            height={3}
          />
        </g>
      ) : null}
      <rect className="vinora-spirit-bottle__label" x={16} y={66} width={28} height={34} rx={3} />
      <rect className="vinora-spirit-bottle__label-title" x={20} y={72} width={20} height={2.6} rx={1.3} />
      <rect className="vinora-spirit-bottle__label-line" x={22.5} y={78} width={15} height={2} rx={1} />
      <rect className="vinora-spirit-bottle__label-line" x={24.5} y={83} width={11} height={2} rx={1} />
      <path className="vinora-spirit-bottle__outline" d={BODY} />
      <rect className="vinora-spirit-bottle__highlight" x={12} y={56} width={2.6} height={58} rx={1.3} />
      <rect className="vinora-spirit-bottle__cap" x={23.5} y={0} width={13} height={10} rx={2.5} />
    </svg>
  )
}
