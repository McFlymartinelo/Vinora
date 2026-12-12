import assert from "node:assert/strict"
import test from "node:test"
import { lookupOpenFoodFacts } from "./open-food-facts.js"

const EAN = "4006381333931"

test("interroge uniquement l’API officielle et renvoie des suggestions bornées", async () => {
  let requestedUrl = ""
  const fakeFetch: typeof fetch = async (input, init) => {
    requestedUrl = String(input)
    assert.equal(init?.method, "GET")
    assert.match(new Headers(init?.headers).get("user-agent") ?? "", /^VINORA\//)
    return new Response(JSON.stringify({
      status: 1,
      product: {
        product_name_fr: "Château Exemple",
        brands: "Domaine Exemple",
        origins: "France",
        quantity: "750 ml",
        image_url: "https://external.example/image.jpg",
      },
    }), { status: 200, headers: { "content-type": "application/json" } })
  }

  const result = await lookupOpenFoodFacts(EAN, fakeFetch)
  const url = new URL(requestedUrl)
  assert.equal(url.origin, "https://world.openfoodfacts.org")
  assert.equal(url.pathname, `/api/v2/product/${EAN}.json`)
  assert.equal(result.found, true)
  assert.deepEqual(result.suggestions, {
    name: "Château Exemple",
    producer: "Domaine Exemple",
    originHint: "France",
    packagingHint: "750 ml",
  })
})

test("produit absent retourne une absence explicite sans inventer des champs", async () => {
  const result = await lookupOpenFoodFacts(EAN, async () => new Response(JSON.stringify({ status: 0 }), { status: 200 }))
  assert.deepEqual(result, { found: false, ean: EAN, suggestions: null, source: "Open Food Facts" })
})

test("réponse externe trop volumineuse est rejetée", async () => {
  await assert.rejects(
    () => lookupOpenFoodFacts(EAN, async () => new Response("x".repeat(512_001), { status: 200 })),
    /trop volumineuse/i,
  )
})
