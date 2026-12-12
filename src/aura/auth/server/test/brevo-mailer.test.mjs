import assert from "node:assert/strict"
import test from "node:test"
import { createBrevoMailer } from "../mailer.mjs"

test("Brevo : envoie l'OTP avec l'api-key et un expéditeur vérifié", async () => {
  let call
  const mailer = createBrevoMailer({
    apiKey: "brevo-secret",
    senderEmail: "noreply@martylab.fr",
    senderName: "VINORA",
    appName: "VINORA",
    fetch: async (url, options) => {
      call = { url, options }
      return { ok: true, status: 202 }
    },
  })

  await mailer.sendOtp({ to: "owner@example.com", code: "123456", purpose: "login" })

  assert.equal(call.url, "https://api.brevo.com/v3/smtp/email")
  assert.equal(call.options.method, "POST")
  assert.equal(call.options.headers["api-key"], "brevo-secret")
  const body = JSON.parse(call.options.body)
  assert.deepEqual(body.sender, { name: "VINORA", email: "noreply@martylab.fr" })
  assert.deepEqual(body.to, [{ email: "owner@example.com" }])
  assert.match(body.subject, /VINORA/)
  assert.match(body.htmlContent, /1 2 3 4 5 6/)
  assert.match(body.textContent, /123456/)
})

test("Brevo : refuse un expéditeur invalide et ne fuit pas le corps d'erreur", async () => {
  assert.throws(
    () => createBrevoMailer({ apiKey: "k", senderEmail: "" }),
    /expéditeur invalide/,
  )

  const mailer = createBrevoMailer({
    apiKey: "brevo-secret",
    senderEmail: "noreply@martylab.fr",
    fetch: async () => ({
      ok: false,
      status: 401,
      text: async () => "clé invalide pour le compte 12345",
    }),
  })

  await assert.rejects(
    () => mailer.sendOtp({ to: "owner@example.com", code: "123456", purpose: "login" }),
    (error) => {
      assert.match(error.message, /Brevo 401/)
      assert.doesNotMatch(error.message, /12345|clé invalide/)
      return true
    },
  )
})
