import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { randomBytes, randomUUID } from "node:crypto"
import { mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const tempRoot = join(tmpdir(), `vinora-phase2-${randomUUID()}`)
mkdirSync(tempRoot, { recursive: true })

async function checkServer(mode, port) {
  const database = join(tempRoot, `${mode}.sqlite`)
  const origin = `http://127.0.0.1:${port}`
  const env = {
    ...process.env,
    NODE_ENV: mode,
    PORT: String(port),
    APP_ORIGIN: origin,
    DATABASE_PATH: database,
    AUTH_SECRET: randomBytes(32).toString("base64url"),
    AUTH_REGISTRATION_CODE: randomBytes(18).toString("base64url"),
    AUTH_OTP_ON_LOGIN: "true",
    AUTH_SECURE_COOKIES: mode === "production" ? "true" : "false",
    ...(mode === "production"
      ? {
          RESEND_API_KEY: "re_smoke_test_only",
          MAIL_FROM: "VINORA <noreply@example.com>",
        }
      : {}),
  }
  const args = mode === "production"
    ? ["dist/server/index.js"]
    : ["--import", "tsx", "server/index.ts"]
  const child = spawn(process.execPath, args, {
    cwd: process.cwd(),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  })
  let logs = ""
  child.stdout.on("data", (part) => { logs += part.toString() })
  child.stderr.on("data", (part) => { logs += part.toString() })

  try {
    let health
    for (let attempt = 0; attempt < 40; attempt += 1) {
      assert.equal(child.exitCode, null, `${mode} server exited early: ${logs}`)
      try {
        health = await fetch(`${origin}/api/health`)
        if (health.ok) break
      } catch {
        // Le serveur peut avoir besoin de quelques centaines de millisecondes.
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    assert.ok(health?.ok, `${mode} health check timed out: ${logs}`)
    assert.equal((await health.json()).app, "VINORA")

    const requiredAssets = ["/", "/manifest.webmanifest", "/push-sw.js"]
    if (mode === "production") requiredAssets.push("/sw.js")
    for (const path of requiredAssets) {
      const response = await fetch(`${origin}${path}`)
      assert.equal(response.status, 200, `${mode} ${path}`)
      if (path === "/sw.js") {
        assert.match(response.headers.get("content-type") ?? "", /javascript/)
      }
    }

    const wrongOrigin = await fetch(`${origin}/api/push/subscribe`, {
      method: "POST",
      headers: { Origin: "https://attacker.invalid", "Content-Type": "application/json" },
      body: "{}",
    })
    assert.equal(wrongOrigin.status, 403, `${mode} CSRF origin guard`)

    // Un code erroné doit être refusé sans créer de compte. Le code valide
    // n'est pas testé ici : il enverrait un OTP et polluerait la base de test.
    const signup = await fetch(`${origin}/api/auth/register`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "smoke@example.com", password: "SmokePassword!234", code: "code-invitation-invalide" }),
    })
    assert.equal(signup.status, 403, `${mode} registration code gate`)
    assert.equal((await signup.json()).code, "invalid_signup_code")

    const privateRoute = await fetch(`${origin}/api/push/subscribe`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: "{}",
    })
    assert.equal(privateRoute.status, 401, `${mode} push session guard`)
    assert.match(privateRoute.headers.get("content-type") ?? "", /application\/json/)
    const privateInventory = await fetch(`${origin}/api/bottles`)
    assert.equal(privateInventory.status, 401, `${mode} inventory session guard`)
    assert.match(privateInventory.headers.get("content-type") ?? "", /application\/json/)
    console.log(`${mode}: démarrage, shell, PWA, contrôle d'origine et routes privées OK`)
  } finally {
    if (child.exitCode === null) child.kill("SIGTERM")
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve()
      const timeout = setTimeout(() => {
        child.kill("SIGKILL")
        resolve()
      }, 3000)
      child.once("exit", () => {
        clearTimeout(timeout)
        resolve()
      })
    })
  }
}

try {
  await checkServer("development", 4317)
  await checkServer("production", 4318)
} finally {
  rmSync(tempRoot, { recursive: true, force: true })
}
