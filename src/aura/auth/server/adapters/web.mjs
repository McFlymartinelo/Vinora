import { AuthError } from "../errors.mjs"
import {
  readCookie,
  serializeClearCookie,
  serializeSessionCookie,
} from "../cookies.mjs"

function readTrustProxy() {
  const raw =
    typeof process !== "undefined" ? process.env?.AUTH_TRUST_PROXY : undefined
  if (raw === undefined || raw === "") return true
  const value = String(raw).trim().toLowerCase()
  if (value === "false" || value === "0") return false
  if (value === "true") return true
  const hops = Number(value)
  return Number.isInteger(hops) && hops > 0 ? hops : true
}

/**
 * Adaptateur Web standard (`Request` → `Response`).
 *
 * Fonctionne tel quel dans :
 *   - Next.js App Router : app/api/auth/[...all]/route.ts
 *   - Hono, Bun, Deno, Cloudflare Workers
 *
 *   const handler = createWebAuthHandler(auth)
 *   export const GET = handler
 *   export const POST = handler
 *   export const PATCH = handler
 */
export function createWebAuthHandler(auth, options = {}) {
  const basePath = (options.basePath ?? "/api/auth").replace(/\/+$/, "")
  const maxBody = Math.max(1024, Number(options.maxBody) || 32 * 1024)
  const trustProxy = options.trustProxy ?? readTrustProxy()
  const config = auth.config

  function baseHeaders() {
    return new Headers({
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    })
  }

  function cookieOptions(maxAge) {
    return {
      path: config.cookiePath,
      domain: config.cookieDomain,
      sameSite: config.cookieSameSite,
      secure: config.secureCookies,
      maxAge,
    }
  }

  function tokenFrom(request) {
    const header = request.headers.get("authorization")
    if (header?.startsWith("Bearer ")) return header.slice(7).trim()
    return readCookie(request.headers.get("cookie"), config.cookieName)
  }

  function clientIp(request) {
    if (typeof options.clientIp === "function") return options.clientIp(request)
    // Propriété posée par l'adaptateur node:http depuis le socket. Un client
    // HTTP ne peut pas la fournir : aucun en-tête n'est lu ici.
    const direct = request.auraRemoteAddr
    if (typeof direct === "string" && direct) return direct

    const trust = trustProxy
    if (trust === false) return "unknown"

    const forwarded = request.headers.get("x-forwarded-for")
    const chain = forwarded
      ? forwarded
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean)
      : []

    if (trust === true) {
      return chain[0] ?? request.headers.get("x-real-ip") ?? "unknown"
    }

    // trustProxy = 1 derrière un seul proxy : on prend l'adresse ajoutée par
    // le proxy (la plus à droite), pas celle que le client peut inventer.
    const hops = Math.max(1, Math.floor(Number(trust) || 1))
    return (
      chain[Math.max(0, chain.length - hops)] ??
      request.headers.get("x-real-ip") ??
      "unknown"
    )
  }

  async function readJsonBody(request) {
    const declared = Number(request.headers.get("content-length"))
    if (Number.isFinite(declared) && declared > maxBody) {
      throw new AuthError(413, "Corps de requête trop volumineux.", {
        code: "payload_too_large",
      })
    }
    if (!request.body) return {}

    const reader = request.body.getReader()
    const chunks = []
    let size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > maxBody) {
          await reader.cancel().catch(() => {})
          throw new AuthError(413, "Corps de requête trop volumineux.", {
            code: "payload_too_large",
          })
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock?.()
    }

    if (size === 0) return {}
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }

    let parsed
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes))
    } catch {
      throw new AuthError(400, "Corps de requête JSON invalide", {
        code: "invalid_json",
      })
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new AuthError(400, "Corps de requête JSON invalide", {
        code: "invalid_json",
      })
    }
    return parsed
  }

  function respond(result) {
    const headers = baseHeaders()

    if (result.session) {
      headers.append(
        "set-cookie",
        serializeSessionCookie(
          config.cookieName,
          result.session.token,
          cookieOptions(result.session.maxAge),
        ),
      )
    }
    if (result.clearSession) {
      headers.append(
        "set-cookie",
        serializeClearCookie(config.cookieName, cookieOptions(0)),
      )
    }

    return new Response(JSON.stringify(result.body), {
      status: result.status ?? 200,
      headers,
    })
  }

  function fail(error) {
    if (error instanceof AuthError) {
      const headers = baseHeaders()
      if (error.retryAfter) headers.set("retry-after", String(error.retryAfter))
      return new Response(
        JSON.stringify({
          error: error.message,
          code: error.code,
          ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
        }),
        { status: error.status, headers },
      )
    }
    console.error("[aura-auth]", error)
    return new Response(
      JSON.stringify({
        error: "Une erreur est survenue. Réessaie dans un instant.",
        code: "server_error",
      }),
      { status: 500, headers: baseHeaders() },
    )
  }

  return async function handle(request) {
    const url = new URL(request.url)
    if (url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`)) {
      return new Response("Not found", { status: 404 })
    }

    const path = url.pathname.slice(basePath.length) || "/"
    const method = request.method.toUpperCase()
    const key = `${method} ${path}`

    try {
      if (method === "POST" || method === "PATCH") {
        const contentType = request.headers.get("content-type") ?? ""
        if (!contentType.includes("application/json")) {
          return new Response(
            JSON.stringify({
              error: "Content-Type application/json requis",
              code: "invalid_content_type",
            }),
            { status: 415, headers: baseHeaders() },
          )
        }
      }

      const body =
        method === "POST" || method === "PATCH"
          ? await readJsonBody(request)
          : {}

      const ip = clientIp(request)
      const token = tokenFrom(request)

      switch (key) {
        case "POST /register":
          return respond(await auth.register({ ...body, ip }))
        case "POST /login":
          return respond(await auth.login({ ...body, ip }))
        case "POST /logout":
          return respond(await auth.logout())
        case "POST /send-otp":
          return respond(await auth.sendOtp({ ...body, ip }))
        case "POST /verify-otp":
          return respond(await auth.verifyOtp({ ...body, ip }))
        case "POST /resend-otp":
          return respond(await auth.resendOtp({ ...body, ip }))
        case "POST /forgot-password":
          return respond(await auth.forgotPassword({ ...body, ip }))
        case "POST /reset-password":
          return respond(await auth.resetPassword({ ...body, ip }))
        case "POST /change-password": {
          const user = await auth.requireSession({ token })
          return respond(
            await auth.changePassword({ ...body, userId: user.id, ip }),
          )
        }
        case "GET /me":
          return respond(await auth.me({ token }))
        case "PATCH /me": {
          const user = await auth.requireSession({ token })
          return respond(
            await auth.updateProfile({ token, patch: body, userId: user.id }),
          )
        }
        default:
          return new Response(
            JSON.stringify({ error: "Route inconnue", code: "not_found" }),
            { status: 404, headers: baseHeaders() },
          )
      }
    } catch (error) {
      return fail(error)
    }
  }
}
