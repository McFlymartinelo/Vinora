import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import test from "node:test"
import { createAuthService } from "../../src/aura/auth/server/index.mjs"
import { createSqliteDb } from "../../src/aura/auth/server/adapters/sqlite.mjs"
import { provisionOwner } from "./provision-owner.mjs"

test("provisionne le premier utilisateur via Aura et ne lui attribue aucun privilège", async () => {
  const db = createSqliteDb({ file: ":memory:" })
  const registrationCode = randomBytes(18).toString("base64url")
  const auth = createAuthService({
    db,
    mailer: async () => {},
    config: {
      secret: randomBytes(32).toString("base64url"),
      registrationCode,
      requireEmailVerification: false,
      requireOtpOnLogin: false,
    },
  })
  try {
    const result = await provisionOwner({
      db,
      auth,
      email: "owner@example.test",
      password: "OwnerPassword!234",
      registrationCode,
    })
    assert.ok(result.session?.token)
    assert.equal(result.body.user.isAdmin, false)
    assert.equal(db.get("SELECT count(*) AS count FROM aura_users")?.count, 1)

    await assert.rejects(
      () => provisionOwner({ db, auth, email: "second@example.test", password: "AnotherPassword!234", registrationCode }),
      (error) => error.code === "owner_already_exists",
    )
    assert.equal(db.get("SELECT count(*) AS count FROM aura_users")?.count, 1)
  } finally {
    db.close()
  }
})
