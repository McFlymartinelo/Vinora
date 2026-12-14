import assert from "node:assert/strict"
import test from "node:test"
import { getWineDetails, GrapeMindsError, searchWine } from "./grapeminds.js"

const originalKey = process.env.GRAPEMINDS_API_KEY

function withKey() {
  process.env.GRAPEMINDS_API_KEY = "gm_test_key"
  return () => {
    if (originalKey == null) delete process.env.GRAPEMINDS_API_KEY
    else process.env.GRAPEMINDS_API_KEY = originalKey
  }
}

test("recherche par nom sur l’API officielle et borne les suggestions", async () => {
  const restore = withKey()
  try {
    let requestedUrl = ""
    const fakeFetch: typeof fetch = async (input, init) => {
      requestedUrl = String(input)
      assert.equal(init?.method, "GET")
      const headers = new Headers(init?.headers)
      assert.equal(headers.get("authorization"), "Bearer gm_test_key")
      assert.match(headers.get("user-agent") ?? "", /^VINORA\//)
      return new Response(JSON.stringify({
        data: [
          { id: 106636, display_name: "Weingut Braunewell, Teufelspfad Spätburgunder", color: "red", producer_display_name: "Weingut Braunewell", residual_sugar: "dry" },
          { id: 12, display_name: null, color: "red" },
        ],
      }), { status: 200, headers: { "content-type": "application/json" } })
    }

    const candidates = await searchWine("Braunewell", fakeFetch)
    const url = new URL(requestedUrl)
    assert.equal(url.origin, "https://api.grapeminds.eu")
    assert.equal(url.pathname, "/public/v1/wines/search")
    assert.equal(url.searchParams.get("q"), "Braunewell")
    assert.deepEqual(candidates, [{
      id: 106636,
      displayName: "Weingut Braunewell, Teufelspfad Spätburgunder",
      color: "red",
      producerName: "Weingut Braunewell",
      residualSugar: "dry",
    }])
  } finally {
    restore()
  }
})

test("récupère la fiche et une fenêtre de garde en années absolues", async () => {
  const restore = withKey()
  try {
    const fakeFetch: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname
      if (path.endsWith("/wines/42")) {
        return new Response(JSON.stringify({
          id: 42,
          display_name: "Clos des Tests",
          color: "red",
          producer: { display_name: "Domaine Exemple" },
          region: { name: "Bordeaux", country: "fr" },
          grapes: [{ name: "Merlot" }, { name: "Cabernet Franc" }],
        }), { status: 200 })
      }
      return new Response(JSON.stringify({ from: 2025, to: 2038 }), { status: 200 })
    }

    const details = await getWineDetails(42, 2020, fakeFetch)
    assert.equal(details.displayName, "Clos des Tests")
    assert.equal(details.producer, "Domaine Exemple")
    assert.equal(details.region, "Bordeaux")
    assert.equal(details.country, "FR")
    assert.deepEqual(details.grapes, ["Merlot", "Cabernet Franc"])
    assert.deepEqual(details.drinkingWindow, { fromYear: 2025, toYear: 2038 })
    assert.equal(details.generationPending, false)
  } finally {
    restore()
  }
})

test("convertit une fenêtre exprimée en années après millésime", async () => {
  const restore = withKey()
  try {
    const fakeFetch: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname
      if (path.endsWith("/wines/43")) return new Response(JSON.stringify({ id: 43, display_name: "Cuvée Test" }), { status: 200 })
      return new Response(JSON.stringify({ from: 5, to: 20 }), { status: 200 })
    }
    const details = await getWineDetails(43, 2020, fakeFetch)
    assert.deepEqual(details.drinkingWindow, { fromYear: 2025, toYear: 2040 })
  } finally {
    restore()
  }
})

test("une fenêtre en génération n’invente pas d’années", async () => {
  const restore = withKey()
  try {
    const fakeFetch: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname
      if (path.endsWith("/wines/44")) return new Response(JSON.stringify({ id: 44, display_name: "Cuvée Test" }), { status: 200 })
      return new Response(JSON.stringify({ error: "generating", generating: true }), { status: 404 })
    }
    const details = await getWineDetails(44, null, fakeFetch)
    assert.equal(details.drinkingWindow, null)
    assert.equal(details.generationPending, true)
  } finally {
    restore()
  }
})

test("clé absente et réponse invalide sont explicites", async () => {
  delete process.env.GRAPEMINDS_API_KEY
  await assert.rejects(
    () => searchWine("Test", async () => { throw new Error("réseau") }),
    (error: unknown) => error instanceof GrapeMindsError && error.code === "unconfigured",
  )

  const restore = withKey()
  try {
    await assert.rejects(
      () => searchWine("Test", async () => new Response("x".repeat(512_001), { status: 200 })),
      /trop volumineuse/i,
    )
  } finally {
    restore()
  }
})
