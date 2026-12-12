import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { createSqliteDb } from "../../../auth/server/adapters/sqlite.mjs"
import { createPushService, NotifyError } from "../index.mjs"

const SCHEMA = readFileSync(new URL("../schema.sql", import.meta.url), "utf8")
const KEYS = { p256dh: "p256dh-value", auth: "auth-value" }

function setup(overrides = {}) {
  const db = createSqliteDb({ file: ":memory:", schema: SCHEMA })
  const push = createPushService({
    db,
    sender: { async send() {} },
    vapidPublicKey: "BPublicKey",
    ...overrides,
  })
  return { db, push }
}

test("abonnement : hôte push inconnu refusé (anti-SSRF)", async () => {
  const { push } = setup()

  await assert.rejects(
    () =>
      push.subscribe(1, {
        endpoint: "https://push.example.com/abc",
        keys: KEYS,
      }),
    (error) =>
      error instanceof NotifyError && error.code === "push_host_not_allowed",
  )
})

test("abonnement : HTTP et clés trop courtes refusés", async () => {
  const { push } = setup()

  await assert.rejects(
    () =>
      push.subscribe(1, {
        endpoint: "http://fcm.googleapis.com/fcm/send/abc",
        keys: KEYS,
      }),
    (error) => error.code === "invalid_subscription",
  )

  await assert.rejects(
    () =>
      push.subscribe(1, {
        endpoint: "https://fcm.googleapis.com/fcm/send/abc",
        keys: { p256dh: "court", auth: "court" },
      }),
    (error) => error.code === "invalid_subscription",
  )
})

test("abonnement : un endpoint existant ne change pas de propriétaire", async () => {
  const { push } = setup()
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc"

  await push.subscribe(1, { endpoint, keys: KEYS })
  await push.subscribe(2, { endpoint, keys: KEYS })

  assert.equal((await push.subscriptions(1)).length, 1)
  assert.equal((await push.subscriptions(2)).length, 0)
})

test("hôtes auto-hébergés : opt-in explicite", async () => {
  const { push } = setup({
    allowedPushHosts: ["push.example.com"],
  })

  await push.subscribe(1, {
    endpoint: "https://push.example.com/abc",
    keys: KEYS,
  })
  assert.equal((await push.subscriptions(1)).length, 1)
})

test("calendrier : URL javascript: refusée", async () => {
  const { push } = setup()

  await assert.rejects(
    () =>
      push.syncSchedule(1, [
        {
          key: "xss:1",
          at: new Date().toISOString(),
          title: "Titre",
          body: "Message",
          url: "javascript:alert(1)",
        },
      ]),
    (error) => error instanceof NotifyError && error.code === "invalid_item",
  )
})
