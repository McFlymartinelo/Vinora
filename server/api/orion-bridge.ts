import { createHash, timingSafeEqual } from "node:crypto"
import { Router, type Request, type Response } from "express"
import type { openDatabase } from "../db/migrations.js"

type Database = ReturnType<typeof openDatabase>["db"]

export const ORION_BRIDGE_TOKEN_MIN_LENGTH = 32

function tokenMatches(provided: string | undefined, expected: string) {
  if (!provided) return false
  // Hachage préalable : longueurs identiques pour timingSafeEqual.
  const left = createHash("sha256").update(provided).digest()
  const right = createHash("sha256").update(expected).digest()
  return timingSafeEqual(left, right)
}

/**
 * Pont lecture seule pour Orion : expose le nombre de bouteilles et de
 * références de la cave sans session utilisateur, avec un jeton partagé.
 */
export function createOrionBridgeRouter({ db, token }: { db: Database; token: string }) {
  const router = Router()

  router.get("/summary", (req: Request, res: Response) => {
    const authorization = req.get("authorization")
    const provided = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : undefined
    if (!tokenMatches(provided, token)) {
      return res.status(401).json({ error: "Jeton d’intégration invalide.", code: "unauthorized" })
    }

    const row = db.get(
      `SELECT
         (SELECT count(*) FROM wines WHERE archived_at IS NULL) AS referenceCount,
         COALESCE((
           SELECT sum(sp.quantity_on_hand)
           FROM stock_positions sp
           JOIN wines w ON w.id = sp.wine_id AND w.user_id = sp.user_id
           WHERE w.archived_at IS NULL
         ), 0) AS bottlesCount`,
    ) as { referenceCount: number; bottlesCount: number } | undefined

    res.set("Cache-Control", "no-store")
    return res.json({
      bottlesCount: Number(row?.bottlesCount ?? 0),
      referenceCount: Number(row?.referenceCount ?? 0),
      updatedAt: new Date().toISOString(),
    })
  })

  return router
}
