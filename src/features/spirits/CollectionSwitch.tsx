import { cn } from "../../aura/react"
import "./spirits.css"

export type CollectionKind = "wines" | "spirits"

const TABS: Array<{ id: CollectionKind; label: string }> = [
  { id: "wines", label: "Vins" },
  { id: "spirits", label: "Spiritueux" },
]

export function CollectionSwitch({
  value,
  onChange,
}: {
  value: CollectionKind
  onChange: (value: CollectionKind) => void
}) {
  return (
    <div className="vinora-collection-switch" role="tablist" aria-label="Type de collection">
      {TABS.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          className={cn(value === tab.id && "is-active")}
          onClick={() => {
            if (tab.id !== value) onChange(tab.id)
          }}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}
