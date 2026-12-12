export interface AlertWine {
  id: number
  name: string
  vintageYear: number | null
  drinkFromYear: number
  drinkToYear: number
  quantityAvailable: number
}

export interface AlertSnapshot {
  year: number
  timezone: string
  warningYears: number
  remindersEnabled: boolean
  data: AlertWine[]
}

export interface AlertScheduleItem {
  key: string
  at: string
  title: string
  body: string
  url: string
  tag: string
}

type AlertKind = "maturity" | "end-window"

interface AlertGroup {
  year: number
  kind: AlertKind
  wines: AlertWine[]
}

/** Group by year/type so a large cellar stays within Aura Notify's 200-item cap. */
export function buildAlertSchedule(snapshot: AlertSnapshot, now = new Date()): AlertScheduleItem[] {
  if (!snapshot.remindersEnabled) return []
  const groups = new Map<string, AlertGroup>()

  for (const wine of snapshot.data) {
    if (wine.quantityAvailable <= 0) continue
    addIfFuture(groups, wine.drinkFromYear, "maturity", wine, snapshot.timezone, now)
    const endWarningYear = wine.drinkToYear - snapshot.warningYears
    if (endWarningYear > wine.drinkFromYear) {
      addIfFuture(groups, endWarningYear, "end-window", wine, snapshot.timezone, now)
    }
  }

  return [...groups.values()]
    .map((group) => toScheduleItem(group, snapshot.timezone))
    .filter((item) => Date.parse(item.at) > now.getTime())
    .sort((left, right) => left.at.localeCompare(right.at) || left.key.localeCompare(right.key))
    .slice(0, 200)
}

function addIfFuture(
  groups: Map<string, AlertGroup>,
  year: number,
  kind: AlertKind,
  wine: AlertWine,
  timezone: string,
  now: Date,
) {
  const at = localMorning(year, timezone)
  if (Date.parse(at) <= now.getTime()) return
  const key = `${kind}:${year}`
  const group = groups.get(key) ?? { year, kind, wines: [] }
  group.wines.push(wine)
  groups.set(key, group)
}

function toScheduleItem(group: AlertGroup, timezone: string): AlertScheduleItem {
  const names = group.wines.slice(0, 2).map((wine) => `${wine.name}${wine.vintageYear == null ? "" : ` ${wine.vintageYear}`}`.slice(0, 80))
  const extra = group.wines.length - names.length
  const nameList = `${names.join(", ")}${extra > 0 ? ` et ${extra} autre${extra === 1 ? "" : "s"}` : ""}`
  const title = group.kind === "maturity" ? "Des vins arrivent à maturité" : "Des vins approchent de la fin de garde"
  const body = `${nameList} · ${group.wines.length} ${group.wines.length === 1 ? "bouteille" : "bouteilles"} à vérifier.`
  const key = `vinora:${group.kind}:${group.year}`
  return {
    key,
    at: localMorning(group.year, timezone),
    title,
    body,
    url: "/",
    tag: key,
  }
}

/** Convert a local date at 09:00 in an IANA zone into a UTC timestamp. */
function localMorning(year: number, timezone: string) {
  const desiredUtc = Date.UTC(year, 0, 15, 9, 0, 0)
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(desiredUtc))
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  const representedAsUtc = Date.UTC(
    Number(fields.year),
    Number(fields.month) - 1,
    Number(fields.day),
    Number(fields.hour),
    Number(fields.minute),
    Number(fields.second),
  )
  return new Date(desiredUtc - (representedAsUtc - desiredUtc)).toISOString()
}
