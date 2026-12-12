import { createInterface } from "node:readline/promises"
import { stdin, stdout } from "node:process"
import { resolve } from "node:path"
import { existsSync } from "node:fs"
import {
  createAuthService,
  createConsoleMailer,
  createResendMailer,
} from "../src/aura/auth/server/index.mjs"
import { openDatabase } from "../server/db/migrations.js"
import { provisionOwner } from "../server/auth/provision-owner.mjs"

if (existsSync(resolve(process.cwd(), ".env"))) process.loadEnvFile(resolve(process.cwd(), ".env"))

const secret = process.env.AUTH_SECRET
const registrationCode = process.env.AUTH_REGISTRATION_CODE
const isProduction = process.env.NODE_ENV === "production"

if (!secret || secret.length < 32) throw new Error("AUTH_SECRET manquant ou trop court.")
if (!registrationCode || registrationCode.length < 16) throw new Error("AUTH_REGISTRATION_CODE manquant ou trop court.")
if (!stdin.isTTY || !stdout.isTTY) throw new Error("Cette commande doit être lancée dans un terminal interactif.")

const file = resolve(process.env.DATABASE_PATH ?? "./data/vinora.sqlite")
const { db } = openDatabase({ file })

try {
  const existing = db.get("SELECT count(*) AS count FROM aura_users")
  if (Number(existing?.count ?? 0) !== 0) {
    throw new Error("Un compte existe déjà. Le provisionnement initial n'est plus disponible.")
  }

  const line = createInterface({ input: stdin, output: stdout })
  const email = (await line.question("Email du propriétaire : ")).trim()
  const displayName = (await line.question("Nom affiché (facultatif) : ")).trim()
  line.close()

  const password = await askSecret("Mot de passe : ")
  const confirmation = await askSecret("Confirmer le mot de passe : ")
  if (password !== confirmation) throw new Error("Les mots de passe ne correspondent pas.")
  if (password.length < 8) throw new Error("Le mot de passe doit contenir au moins 8 caractères.")

  let mailer
  if (process.env.RESEND_API_KEY) {
    mailer = createResendMailer({
      apiKey: process.env.RESEND_API_KEY,
      from: process.env.MAIL_FROM,
      appName: "VINORA",
      accent: "#6E2337",
    })
  } else if (isProduction) {
    throw new Error("Configurer RESEND_API_KEY et MAIL_FROM pour vérifier l'adresse en production.")
  } else {
    mailer = createConsoleMailer({ appName: "VINORA" })
  }

  const auth = createAuthService({
    db,
    mailer,
    config: {
      appName: "VINORA",
      secret,
      registrationCode,
      requireEmailVerification: true,
      requireOtpOnLogin: true,
      secureCookies: isProduction,
    },
  })

  const created = await provisionOwner({
    db,
    auth,
    email,
    password,
    displayName,
    registrationCode,
  })

  if (created.body.needsOtp) {
    const otp = await askSecret(`Code OTP envoyé à ${created.body.emailMasked} : `)
    await auth.verifyOtp({ otpToken: created.body.otpToken, code: otp, ip: "127.0.0.1" })
  }

  console.log("Compte propriétaire créé et email vérifié. L'inscription HTTP reste désactivée.")
} finally {
  db.close()
}

async function askSecret(label) {
  stdout.write(label)
  const previousRawMode = stdin.isRaw ?? false
  stdin.setRawMode(true)
  stdin.resume()

  return new Promise((resolveSecret, rejectSecret) => {
    let value = ""
    const cleanup = () => {
      stdin.off("data", onData)
      stdin.setRawMode(previousRawMode)
      stdin.pause()
      stdout.write("\n")
    }
    const onData = (chunk) => {
      for (const character of chunk.toString("utf8")) {
        if (character === "\u0003") {
          cleanup()
          rejectSecret(new Error("Saisie interrompue."))
          return
        }
        if (character === "\r" || character === "\n") {
          cleanup()
          resolveSecret(value)
          return
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1)
          continue
        }
        if (character >= " ") {
          value += character
          stdout.write("*")
        }
      }
    }
    stdin.on("data", onData)
  })
}
