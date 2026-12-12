/**
 * Mailer de l'auth.
 *
 * Trois options :
 *   1. `createResendMailer({ apiKey, from })` — API HTTP, zéro dépendance ;
 *   2. une fonction `async ({ to, code, purpose }) => {}` (SMTP maison, Brevo,
 *      Postmark, console…) ;
 *   3. `createConsoleMailer()` — développement uniquement, logge le code.
 *
 * En production, l'absence de mailer fait échouer le démarrage : on ne veut
 * jamais d'un code OTP qui n'arrive nulle part.
 */

const ACCENT = "#0F766E"

/** Neutralise les injections d'en-tête mail (CR/LF) et borne la valeur. */
function headerSafe(value, fallback = "") {
  const text = String(value ?? "")
    .replace(/[\r\n\u0000]+/g, " ")
    .trim()
    .slice(0, 320)
  return text || fallback
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function copyFor(purpose, appName) {
  switch (purpose) {
    case "login":
      return {
        subject: `Ton code de connexion ${appName}`,
        lead: "Voici le code pour te connecter :",
        textLead: `Voici ton code de connexion ${appName} :`,
      }
    case "reset":
      return {
        subject: `Réinitialise ton mot de passe ${appName}`,
        lead: "Voici le code pour choisir un nouveau mot de passe :",
        textLead: `Voici ton code de réinitialisation ${appName} :`,
      }
    default:
      return {
        subject: `Confirme ton compte ${appName}`,
        lead: "Voici le code pour confirmer ton compte :",
        textLead: `Voici ton code de confirmation ${appName} :`,
      }
  }
}

export function renderOtpEmail({
  code,
  purpose = "register",
  appName = "Aura",
  accent = ACCENT,
  ttlMinutes = 10,
}) {
  const safeAppName = headerSafe(appName, "Aura")
  const name = escapeHtml(safeAppName)
  const copy = copyFor(purpose, safeAppName)
  const digits = escapeHtml(String(code).split("").join(" "))
  const safeAccent = /^#[0-9a-f]{3,8}$/i.test(accent) ? accent : ACCENT
  const safeTtl = Math.max(1, Math.min(60, Number(ttlMinutes) || 10))

  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${name}</title>
</head>
<body style="margin:0;padding:28px 18px;background:#f5f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#111827">
  <div style="max-width:440px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:18px;padding:30px 26px;text-align:center">
    <div style="font-size:13px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:${safeAccent}">${name}</div>
    <p style="margin:18px 0 0;font-size:15px;line-height:1.5;color:#4b5563">${escapeHtml(copy.lead)}</p>
    <div style="margin:20px 0;padding:16px 8px;background:#f3f6f8;border-radius:12px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:32px;line-height:1.2;letter-spacing:.26em;font-weight:700;color:#111827">${digits}</div>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280">Ce code expire dans ${safeTtl} minutes.<br>Si tu n'es pas à l'origine de cette demande, ignore ce mail.</p>
  </div>
</body>
</html>`

  const text = `${copy.textLead}

${code}

Ce code expire dans ${safeTtl} minutes.
Si tu n'es pas à l'origine de cette demande, ignore ce mail.`

  return { subject: copy.subject, html, text }
}

export function createConsoleMailer({
  appName = "Aura",
  log = console,
  allowInProduction = false,
} = {}) {
  if (
    !allowInProduction &&
    typeof process !== "undefined" &&
    process.env?.NODE_ENV === "production"
  ) {
    throw new Error(
      "createConsoleMailer est interdit en production : le code OTP serait loggé.",
    )
  }
  return {
    async sendOtp({ to, code, purpose }) {
      const line = `[aura-auth] OTP ${purpose} pour ${to} : ${code}`
      if (typeof log.warn === "function") log.warn(line)
      else log.log(line)
    },
  }
}

export function createResendMailer({
  apiKey,
  from,
  appName = "Aura",
  accent = ACCENT,
  fetch: fetchImpl = globalThis.fetch,
} = {}) {
  if (!apiKey) throw new Error("createResendMailer : apiKey requis")
  if (!from) throw new Error("createResendMailer : expéditeur (from) requis")
  if (typeof fetchImpl !== "function") {
    throw new Error("createResendMailer : fetch indisponible (Node 18+ requis)")
  }

  return {
    async sendOtp({ to, code, purpose }) {
      const safeTo = headerSafe(to)
      if (!safeTo || !safeTo.includes("@")) {
        throw new Error("createResendMailer : destinataire invalide")
      }
      const safeFrom = headerSafe(from)
      if (!safeFrom) {
        throw new Error("createResendMailer : expéditeur invalide")
      }

      const { subject, html, text } = renderOtpEmail({ code, purpose, appName, accent })
      const signal =
        typeof globalThis.AbortSignal?.timeout === "function"
          ? globalThis.AbortSignal.timeout(15_000)
          : undefined

      const response = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ from: safeFrom, to: safeTo, subject, html, text }),
        signal,
      })

      if (!response.ok) {
        const detail = await response.text().catch(() => "")
        throw new Error(`Resend ${response.status} : ${detail.slice(0, 200)}`)
      }
    },
  }
}

/** Mailer Brevo (API SMTP v3), sans dépendance. */
export function createBrevoMailer({
  apiKey,
  senderEmail,
  senderName = "Aura",
  appName = "Aura",
  accent = ACCENT,
  fetch: fetchImpl = globalThis.fetch,
} = {}) {
  if (!apiKey) throw new Error("createBrevoMailer : apiKey requis")
  const email = headerSafe(senderEmail)
  if (!email || !email.includes("@")) {
    throw new Error("createBrevoMailer : expéditeur invalide")
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("createBrevoMailer : fetch indisponible (Node 18+ requis)")
  }
  const name = headerSafe(senderName, appName)

  return {
    async sendOtp({ to, code, purpose }) {
      const safeTo = headerSafe(to)
      if (!safeTo || !safeTo.includes("@")) {
        throw new Error("createBrevoMailer : destinataire invalide")
      }
      const { subject, html, text } = renderOtpEmail({ code, purpose, appName, accent })
      const signal =
        typeof globalThis.AbortSignal?.timeout === "function"
          ? globalThis.AbortSignal.timeout(15_000)
          : undefined

      const response = await fetchImpl("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": apiKey, "content-type": "application/json" },
        body: JSON.stringify({
          sender: { name, email },
          to: [{ email: safeTo }],
          subject,
          htmlContent: html,
          textContent: text,
        }),
        signal,
      })

      if (!response.ok) {
        // Le corps de la réponse peut contenir des détails de compte : on ne
        // le renvoie pas au client.
        throw new Error(`Brevo ${response.status} : envoi refusé`)
      }
    },
  }
}

/**
 * Normalise un mailer (objet ou fonction) en une fonction `sendOtp`.
 */
export function normalizeMailer(mailer, config) {
  let resolved = mailer

  if (!resolved) {
    if (typeof process !== "undefined" && process.env?.NODE_ENV === "production") {
      throw new Error(
        "Aura Auth : aucun mailer configuré en production. " +
          "Utilise createResendMailer(), createBrevoMailer() ou une fonction sendOtp.",
      )
    }
    resolved = createConsoleMailer({ appName: config.appName })
  }

  if (typeof resolved === "function") {
    return withValidation(resolved)
  }

  const sendOtp = resolved.sendOtp
  if (typeof sendOtp !== "function") {
    throw new Error("Aura Auth : mailer invalide (attendu : fonction ou { sendOtp })")
  }
  return withValidation((message) => sendOtp.call(resolved, message))
}

/**
 * Valide et normalise le message avant de le confier au mailer de l'app :
 * destinataire propre, code à 6 chiffres, purpose connu.
 */
function withValidation(send) {
  return async function sendValidated(message) {
    if (!message || typeof message !== "object") {
      throw new Error("Aura Auth : message OTP invalide")
    }
    const to = headerSafe(message.to)
    if (!to || !to.includes("@")) {
      throw new Error("Aura Auth : destinataire OTP invalide")
    }
    const code = String(message.code ?? "").trim()
    if (!/^\d{6}$/.test(code)) {
      throw new Error("Aura Auth : code OTP invalide")
    }
    const purpose = ["register", "login", "reset"].includes(message.purpose)
      ? message.purpose
      : "register"
    return send({ ...message, to, code, purpose })
  }
}
