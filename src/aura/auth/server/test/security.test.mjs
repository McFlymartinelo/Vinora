import assert from "node:assert/strict"
import test from "node:test"
import { createAuthService } from "../index.mjs"
import { createSqliteDb } from "../adapters/sqlite.mjs"
import { createWebAuthHandler } from "../adapters/web.mjs"

const SECRET = "aura-security-test-0123456789-abcdefghijklmnop"

function setup(overrides = {}) {
  const db = createSqliteDb({ file: ":memory:" })
  const messages = []
  const events = []
  const auth = createAuthService({
    db,
    mailer: async (message) => messages.push(message),
    onSecurityEvent: (event) => events.push(event),
    config: {
      secret: SECRET,
      echoOtp: true,
      rateLimitMax: 1000,
      rateLimitOtpMax: 1000,
      ...overrides,
    },
  })
  return { auth, messages, events, lastCode: () => messages.at(-1)?.code }
}

async function verified(auth, lastCode) {
  const registered = await auth.register({
    email: "security@example.com",
    password: "motdepasse123",
    ip: "test",
  })
  return auth.verifyOtp({
    otpToken: registered.body.otpToken,
    code: lastCode(),
    ip: "test",
  })
}

test("secret faible refusé en production", () => {
  const previous = process.env.NODE_ENV
  process.env.NODE_ENV = "production"
  try {
    assert.throws(
      () =>
        createAuthService({
          db: createSqliteDb(),
          mailer: async () => {},
          config: { secret: "changeme-changeme-changeme-changeme" },
        }),
      /faible/,
    )
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previous
  }
})

test("champs privilégiés refusés à l'inscription et au profil", async () => {
  const { auth, lastCode } = setup()

  await assert.rejects(
    () =>
      auth.register({
        email: "admin@example.com",
        password: "motdepasse123",
        isAdmin: true,
        ip: "test",
      }),
    (error) => error.status === 400 && error.code === "forbidden_field",
  )

  const session = await verified(auth, lastCode)
  await assert.rejects(
    () =>
      auth.updateProfile({
        token: session.session.token,
        patch: { isAdmin: true },
      }),
    (error) => error.status === 400 && error.code === "forbidden_field",
  )
})

test("pseudo : balises et caractères invisibles refusés", async () => {
  const { auth } = setup()

  for (const username of ["<script>x</script>", "ab\u202ecd", "a b", "a<b"]) {
    await assert.rejects(
      () =>
        auth.register({
          email: `u${Math.random()}@example.com`,
          password: "motdepasse123",
          username,
          ip: "test",
        }),
      (error) => error.code === "invalid_username",
    )
  }
})

test("connexion : mot de passe démesuré rejeté sans scrypt", async () => {
  const { auth, lastCode } = setup()
  await verified(auth, lastCode)

  await assert.rejects(
    () =>
      auth.login({
        identifier: "security@example.com",
        password: "x".repeat(600),
        ip: "test",
      }),
    (error) => error.code === "invalid_credentials",
  )
})

test("cookie __Host- en HTTPS, sans Domain", () => {
  const { auth } = setup({ secureCookies: true })
  assert.equal(auth.config.cookieName, "__Host-aura_session")
})

test("garde admin : refuse un compte non admin", async () => {
  const { auth, lastCode } = setup()
  const session = await verified(auth, lastCode)

  await assert.rejects(
    () => auth.requireAdmin({ token: session.session.token }),
    (error) => error.status === 403 && error.code === "forbidden",
  )
})

test("journal : les échecs de connexion sont remontés", async () => {
  const { auth, events, lastCode } = setup()
  await verified(auth, lastCode)

  await assert.rejects(() =>
    auth.login({
      identifier: "security@example.com",
      password: "faux",
      ip: "test",
    }),
  )

  assert.ok(events.some((event) => event.type === "login_failed"))
  assert.ok(events.every((event) => !JSON.stringify(event).includes("faux")))
})

test("adaptateur Web : corps trop volumineux refusé", async () => {
  const { auth } = setup()
  const handler = createWebAuthHandler(auth, { maxBody: 1024 })

  const response = await handler(
    new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        identifier: "a@b.co",
        password: "x".repeat(4000),
      }),
    }),
  )

  assert.equal(response.status, 413)
  assert.equal((await response.json()).code, "payload_too_large")
})
