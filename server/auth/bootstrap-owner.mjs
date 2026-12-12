/**
 * Provisionnement non interactif du premier propriétaire, exécutable dans
 * l'image de production :
 *
 *   node dist/server/auth/bootstrap-owner.mjs
 *
 * Variables requises : BOOTSTRAP_EMAIL, BOOTSTRAP_PASSWORD.
 * Optionnelle        : BOOTSTRAP_DISPLAY_NAME.
 *
 * Le compte est créé avec l'email vérifiée au moyen d'un jeton signé avec
 * AUTH_SECRET. La connexion exige toujours l'OTP envoyé par mail
 * (AUTH_OTP_ON_LOGIN), donc la possession de la boîte mail reste vérifiée.
 */
import { resolve } from "node:path"
import {
  createAuthService,
  createBrevoMailer,
  createResendMailer,
  normalizeEmail,
  signJwt,
} from "../../src/aura/auth/server/index.mjs"
import { openDatabase } from "../db/migrations.js"
import { provisionOwner } from "./provision-owner.mjs"

const emailInput = String(process.env.BOOTSTRAP_EMAIL ?? "").trim()
const password = String(process.env.BOOTSTRAP_PASSWORD ?? "")
const displayName = String(process.env.BOOTSTRAP_DISPLAY_NAME ?? "").trim()
const secret = process.env.AUTH_SECRET
const registrationCode = process.env.AUTH_REGISTRATION_CODE

if (!emailInput || !password) {
  throw new Error("BOOTSTRAP_EMAIL et BOOTSTRAP_PASSWORD sont requis.")
}
if (password.length < 8) {
  throw new Error("BOOTSTRAP_PASSWORD doit contenir au moins 8 caractères.")
}
if (!secret || secret.length < 32) {
  throw new Error("AUTH_SECRET manquant ou trop court (32 caractères minimum).")
}
if (!registrationCode || registrationCode.length < 16) {
  throw new Error("AUTH_REGISTRATION_CODE manquant ou trop court (16 caractères minimum).")
}

const email = normalizeEmail(emailInput)

const brevoApiKey = process.env.BREVO_API_KEY
const resendApiKey = process.env.RESEND_API_KEY

if (!brevoApiKey && !resendApiKey) {
  throw new Error(
    "Configurer BREVO_API_KEY + BREVO_SENDER_EMAIL ou RESEND_API_KEY + MAIL_FROM " +
      "pour envoyer l'OTP de connexion.",
  )
}

const mailer = brevoApiKey
  ? createBrevoMailer({
      apiKey: brevoApiKey,
      senderEmail: process.env.BREVO_SENDER_EMAIL,
      senderName: process.env.BREVO_SENDER_NAME ?? "VINORA",
      appName: "VINORA",
      accent: "#6E2337",
    })
  : createResendMailer({
      apiKey: resendApiKey,
      from: process.env.MAIL_FROM,
      appName: "VINORA",
      accent: "#6E2337",
    })

const file = resolve(process.env.DATABASE_PATH ?? "./data/vinora.sqlite")
const { db } = openDatabase({ file })

const auth = createAuthService({
  db,
  mailer,
  config: {
    appName: "VINORA",
    secret,
    registrationCode,
    requireEmailVerification: true,
    requireOtpOnLogin: true,
    secureCookies: true,
  },
})

// Jeton interne : le bootstrap est une opération locale de confiance, pas une
// inscription HTTP. La connexion conserve l'OTP, envoyée à cette adresse.
const emailToken = signJwt({ purpose: "email-verified", email }, secret, 30 * 60)

try {
  const existing = await db.get("SELECT count(*) AS count FROM aura_users")
  if (Number(existing?.count ?? 0) > 0) {
    const owner = await db.get(
      "SELECT id, email_verified FROM aura_users WHERE email = ? COLLATE NOCASE",
      [email],
    )
    if (!owner) {
      throw new Error(
        "Un compte existe déjà avec une autre adresse. Le provisionnement initial est fermé.",
      )
    }
    if (owner.email_verified) {
      console.log(`Compte propriétaire ${email} déjà vérifié.`)
    } else {
      // Une tentative précédente a créé le compte sans vérification :
      // on demande un nouvel OTP de connexion et on le vérifie avec BOOTSTRAP_OTP.
      const otp = String(process.env.BOOTSTRAP_OTP ?? "").trim()
      if (!/^\d{6}$/.test(otp)) {
        throw new Error(
          "Compte créé mais non vérifié. Relancer avec BOOTSTRAP_OTP=<code du dernier mail>.",
        )
      }
      const login = await auth.login({ identifier: email, password, ip: "127.0.0.1" })
      if (!login.body?.needsOtp || !login.body?.otpToken) {
        throw new Error("Impossible d'obtenir un code OTP pour cette adresse.")
      }
      await auth.verifyOtp({ otpToken: login.body.otpToken, code: otp, ip: "127.0.0.1" })
      console.log(`Compte propriétaire ${email} vérifié.`)
    }
  } else {
    const created = await provisionOwner({
      db,
      auth,
      email,
      password,
      displayName,
      registrationCode,
      emailToken,
    })
    if (created.body?.needsOtp) {
      // Ne devrait pas arriver avec emailToken, mais reste géré.
      const otp = String(process.env.BOOTSTRAP_OTP ?? "").trim()
      if (!/^\d{6}$/.test(otp)) {
        console.log(
          `Compte créé. Un OTP a été envoyé à ${created.body.emailMasked}. ` +
            "Relancer avec BOOTSTRAP_OTP=<code du mail>.",
        )
      } else {
        await auth.verifyOtp({ otpToken: created.body.otpToken, code: otp, ip: "127.0.0.1" })
        console.log(`Compte propriétaire ${email} créé et vérifié.`)
      }
    } else {
      console.log(`Compte propriétaire ${email} créé. La connexion demandera un OTP par mail.`)
    }
  }
} finally {
  db.close()
}
