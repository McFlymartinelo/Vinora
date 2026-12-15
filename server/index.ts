import { existsSync } from "node:fs"
import { isIP } from "node:net"
import { resolve } from "node:path"
import express, { type NextFunction, type Request, type Response } from "express"
import helmet from "helmet"
import type { ViteDevServer } from "vite"
import { createAuthService, createConsoleMailer, createResendMailer, createBrevoMailer, readCookie } from "../src/aura/auth/server/index.mjs"
import { createExpressAuthRouter } from "../src/aura/auth/server/adapters/express.mjs"
import { createPushService, createWebPushSender } from "../src/aura/notify/server/index.mjs"
import { noCache, setPwaCacheHeaders } from "../src/aura/pwa/cache-headers.snippet.mjs"
import { openDatabase } from "./db/migrations.js"
import { createOrionBridgeRouter, ORION_BRIDGE_TOKEN_MIN_LENGTH } from "./api/orion-bridge.js"
import { createVinoraRouter } from "./api/vinora-router.js"
import { backfillVisualEmbeddings } from "./integrations/visual-backfill.js"
import { getVisionEmbedder } from "./integrations/visual-embedder.js"

if (existsSync(resolve(process.cwd(), ".env"))) process.loadEnvFile(resolve(process.cwd(), ".env"))

const isProduction = process.env.NODE_ENV === "production"
// Derrière Cloudflare Tunnel, CF-Connecting-IP est posé par Cloudflare et ne
// peut pas être forgé par le client. X-Forwarded-For n'est pas utilisé.
const trustCfConnectingIp = process.env.AUTH_TRUST_CF_IP === "1"
const port = Number(process.env.PORT ?? 3000)
const appOrigin = new URL(process.env.APP_ORIGIN ?? `http://localhost:${port}`).origin
const databasePath = resolve(process.env.DATABASE_PATH ?? "./data/vinora.sqlite")
const mediaDirectory = resolve(process.env.MEDIA_DIR ?? "./uploads")
const authSecret = process.env.AUTH_SECRET
const registrationCode = process.env.AUTH_REGISTRATION_CODE

if (!authSecret || authSecret.length < 32) {
  throw new Error(
    "AUTH_SECRET manquant ou trop court. Copie .env.example en .env puis génère une valeur avec : " +
      "node -e \"console.log(require('node:crypto').randomBytes(32).toString('base64url'))\"",
  )
}
if (!registrationCode || registrationCode.length < 16) {
  throw new Error(
    "AUTH_REGISTRATION_CODE manquant ou trop court. Renseigne une valeur privée d’au moins 16 caractères dans .env.",
  )
}
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("PORT invalide.")
}

const orionBridgeToken = process.env.ORION_BRIDGE_TOKEN?.trim() || null
if (orionBridgeToken && orionBridgeToken.length < ORION_BRIDGE_TOKEN_MIN_LENGTH) {
  throw new Error(`ORION_BRIDGE_TOKEN doit contenir au moins ${ORION_BRIDGE_TOKEN_MIN_LENGTH} caractères.`)
}

const { db, migrations } = openDatabase({ file: databasePath })
if (migrations.applied > 0) {
  console.log(`Migrations SQLite appliquées : ${migrations.applied}`)
}

type Mailer = ReturnType<typeof createConsoleMailer>

const brevoApiKey = process.env.BREVO_API_KEY
const resendApiKey = process.env.RESEND_API_KEY

const mailer: Mailer | undefined = brevoApiKey
  ? (createBrevoMailer as unknown as (options: {
      apiKey: string
      senderEmail: string | undefined
      senderName: string | undefined
      appName: string
      accent: string
    }) => Mailer)({
      apiKey: brevoApiKey,
      senderEmail: process.env.BREVO_SENDER_EMAIL,
      senderName: process.env.BREVO_SENDER_NAME ?? "VINORA",
      appName: "VINORA",
      accent: "#6E2337",
    })
  : resendApiKey
    ? (createResendMailer as unknown as (options: {
        apiKey: string
        from: string | undefined
        appName: string
        accent: string
      }) => Mailer)({
        apiKey: resendApiKey,
        from: process.env.MAIL_FROM,
        appName: "VINORA",
        accent: "#6E2337",
      })
    : isProduction
      ? undefined
      : createConsoleMailer({ appName: "VINORA" })

const auth = createAuthService({
  db,
  mailer,
  config: {
    appName: "VINORA",
    secret: authSecret,
    registrationCode,
    requireOtpOnLogin: process.env.AUTH_OTP_ON_LOGIN !== "false",
    secureCookies: process.env.AUTH_SECURE_COOKIES === "true" || isProduction,
    sessionTtlSeconds: Number(process.env.AUTH_SESSION_TTL ?? 2_592_000),
  },
})

const vapidValues = [process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY, process.env.VAPID_SUBJECT]
const hasVapidConfig = vapidValues.some(Boolean)
if (hasVapidConfig && vapidValues.some((value) => !value)) {
  throw new Error("Configurer ensemble VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY et VAPID_SUBJECT.")
}

type PushSender = {
  send(subscription: { endpoint: string; p256dh: string; auth: string }, payload: unknown): Promise<unknown>
}

const sender: PushSender | null = hasVapidConfig
  ? await (createWebPushSender as unknown as (options: {
      publicKey: string | undefined
      privateKey: string | undefined
      subject: string | undefined
    }) => Promise<PushSender>)({
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
      subject: process.env.VAPID_SUBJECT,
    })
  : null

const push = (createPushService as unknown as (options: {
  db: ReturnType<typeof openDatabase>["db"]
  sender: PushSender | null
  vapidPublicKey: string | null
  appName: string
}) => {
  isConfigured(): boolean
  getVapidPublicKey(): string | null
  subscribe(userId: number, subscription: unknown): Promise<unknown>
  unsubscribe(userId: number, endpoint: unknown): Promise<unknown>
  test(userId: number): Promise<unknown>
  syncSchedule(userId: number, items: unknown): Promise<unknown>
  scheduleFor(userId: number): Promise<unknown[]>
  sendDue(): Promise<unknown>
})({
  db,
  sender,
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY ?? null,
  appName: "VINORA",
})

const app = express()
app.disable("x-powered-by")
app.set("trust proxy", parseTrustProxy(process.env.AUTH_TRUST_PROXY))
app.use(
  helmet({
    contentSecurityPolicy: isProduction
      ? {
          directives: {
            defaultSrc: ["'self'"],
            baseUri: ["'self'"],
            connectSrc: ["'self'"],
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
            formAction: ["'self'"],
            frameAncestors: ["'none'"],
            imgSrc: ["'self'", "data:", "blob:"],
            objectSrc: ["'none'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
            upgradeInsecureRequests: [],
            workerSrc: ["'self'"],
          },
        }
      : false,
    hsts: isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    referrerPolicy: { policy: "no-referrer" },
  }),
)

app.get("/api/health", (_req, res) => res.json({ ok: true, app: "VINORA" }))

// Protection CSRF même origine pour toutes les mutations navigateur.
app.use("/api", (req: Request, res: Response, next: NextFunction) => {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next()
  const origin = req.get("origin")
  if (origin !== appOrigin) {
    return res.status(403).json({ error: "Origine de requête refusée.", code: "origin_forbidden" })
  }
  return next()
})

const authRouter = createExpressAuthRouter(auth, {
  clientIp,
})

// Aucun compte ne peut être créé via HTTP. Le premier propriétaire est ajouté
// par `npm run auth:bootstrap`; le code d'inscription n'est jamais envoyé au client.
app.post("/api/auth/register", express.json({ limit: "16kb" }), (_req, res) => {
  res.status(403).json({ error: "La création de compte est fermée.", code: "registration_closed" })
})
app.use("/api/auth", authRouter)

const pushRouter = express.Router()
pushRouter.use(express.json({ limit: "16kb" }))
pushRouter.get("/vapid", (_req, res) => {
  res.json({ configured: push.isConfigured(), publicKey: push.getVapidPublicKey() ?? undefined })
})
pushRouter.post("/subscribe", asyncRoute(async (req, res) => {
  const user = await requireUser(req, auth)
  res.json(await push.subscribe(user.id, req.body))
}))
pushRouter.post("/unsubscribe", asyncRoute(async (req, res) => {
  const user = await requireUser(req, auth)
  res.json(await push.unsubscribe(user.id, req.body?.endpoint))
}))
pushRouter.post("/test", asyncRoute(async (req, res) => {
  const user = await requireUser(req, auth)
  res.json(await push.test(user.id))
}))
app.use("/api/push", pushRouter)

app.post("/api/notifications/schedule", express.json({ limit: "64kb" }), asyncRoute(async (req, res) => {
  const user = await requireUser(req, auth)
  res.json(await push.syncSchedule(user.id, req.body?.items))
}))
app.get("/api/notifications/schedule", asyncRoute(async (req, res) => {
  const user = await requireUser(req, auth)
  res.json({ items: await push.scheduleFor(user.id) })
}))
if (orionBridgeToken) {
  app.use("/api/integrations/orion", createOrionBridgeRouter({ db, token: orionBridgeToken }))
}
app.use("/api", createVinoraRouter({
  db,
  auth,
  mediaDirectory,
}))
app.use("/api", (_req, res) => res.status(404).json({ error: "Route API inconnue.", code: "not_found" }))
app.use("/api", (error: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(error)
  const details = error && typeof error === "object" ? error as { status?: unknown; code?: unknown; message?: unknown } : {}
  const sqliteCode = typeof details.code === "string" ? details.code : ""
  const isConstraintConflict = sqliteCode.startsWith("ERR_SQLITE_CONSTRAINT_UNIQUE") || sqliteCode.startsWith("ERR_SQLITE_CONSTRAINT_PRIMARYKEY")
  const status = typeof details.status === "number" && details.status >= 400 && details.status < 500
    ? details.status
    : isConstraintConflict
      ? 409
      : 500
  const code = typeof details.code === "string" && !sqliteCode.startsWith("ERR_SQLITE_")
    ? details.code
    : isConstraintConflict
      ? "conflict"
      : status === 500
        ? "server_error"
        : "request_error"
  if (status === 500) console.error("Erreur API VINORA", code)
  return res.status(status).json({
    error: status === 500
      ? "Une erreur est survenue. Réessaie dans un instant."
      : isConstraintConflict
        ? "Cette opération crée un doublon. Vérifiez les données existantes."
        : String(details.message ?? "Requête invalide."),
    code,
  })
})

let vite: ViteDevServer | undefined
if (isProduction) {
  const clientDir = resolve("dist/client")
  app.use(express.static(clientDir, { setHeaders: setPwaCacheHeaders }))
  app.get(/.*/, noCache, (_req, res) => res.sendFile(resolve(clientDir, "index.html")))
} else {
  // Import dynamique : `vite` est une devDependency, absente de l'image de
  // production. Un import statique ferait échouer le démarrage en production.
  const { createServer: createViteServer } = await import("vite")
  vite = await createViteServer({
    configFile: resolve("vite.config.ts"),
    server: { middlewareMode: true },
    appType: "spa",
  })
  app.use(vite.middlewares)
}

const server = app.listen(port, "0.0.0.0", () => {
  console.log(`VINORA disponible sur http://localhost:${port}`)
  // Diagnostic clair dans les logs et indexation des photos existantes.
  void getVisionEmbedder()
    .then((embedder) => {
      console.log(`Recherche visuelle prête (${embedder.modelId}).`)
      return backfillVisualEmbeddings({ db, mediaDirectory })
        .then((indexed) => {
          if (indexed > 0) console.log(`Recherche visuelle : ${indexed} photo${indexed === 1 ? "" : "s"} indexée${indexed === 1 ? "" : "s"}.`)
        })
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "modèle indisponible"
      console.warn(`Recherche visuelle indisponible : ${message} L’OCR reste actif.`)
    })
})

if (sender) {
  const deliveryTimer = setInterval(() => {
    void push.sendDue().catch((error: unknown) => console.error("Échec de livraison push", error))
  }, 5 * 60_000)
  deliveryTimer.unref()
}

async function shutdown() {
  server.close()
  await vite?.close()
  db.close()
}
process.once("SIGINT", () => void shutdown())
process.once("SIGTERM", () => void shutdown())

function clientIp(req: Request): string {
  if (trustCfConnectingIp) {
    const header = req.get("cf-connecting-ip")
    const candidate = header?.split(",")[0]?.trim()
    if (candidate && isIP(candidate)) return candidate
  }
  return req.ip ?? "127.0.0.1"
}

function parseTrustProxy(value: string | undefined): boolean | number {
  if (!value || value === "0" || value.toLowerCase() === "false") return false
  if (value === "1") return 1
  const hops = Number(value)
  if (Number.isInteger(hops) && hops > 0) return hops
  throw new Error("AUTH_TRUST_PROXY doit valoir 0, 1 ou un nombre de proxies de confiance.")
}

function asyncRoute(
  handler: (req: Request, res: Response) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res).catch(next)
  }
}

async function requireUser(req: Request, authService: typeof auth) {
  const authorization = req.get("authorization")
  const token = authorization?.startsWith("Bearer ")
    ? authorization.slice(7).trim()
    : readCookie(req.headers.cookie, authService.config.cookieName)
  return authService.requireSession({ token })
}
