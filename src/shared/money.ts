export function euroToCents(value: string): number | null {
  const normalized = value.replace(",", ".")
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null
  const [euros, cents = ""] = normalized.split(".")
  const amount = Number(euros) * 100 + Number(cents.padEnd(2, "0"))
  return Number.isSafeInteger(amount) && amount <= 100_000_000 ? amount : null
}
