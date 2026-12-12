export function announceInventoryChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("vinora:data-changed"))
}
