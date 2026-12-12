export interface IdempotencyRequestRef {
  current: { signature: string; key: string } | null
}

/** Reuse the same key when the exact same mutation is retried after a network error. */
export function idempotencyKeyFor<T>(requestRef: IdempotencyRequestRef, payload: T) {
  const signature = JSON.stringify(payload)
  if (requestRef.current?.signature === signature) return requestRef.current.key
  if (!globalThis.crypto?.randomUUID) throw new Error("Un identifiant de requête sécurisé est indisponible.")
  const key = globalThis.crypto.randomUUID()
  requestRef.current = { signature, key }
  return key
}

export function clearIdempotencyKey(requestRef: IdempotencyRequestRef) {
  requestRef.current = null
}
