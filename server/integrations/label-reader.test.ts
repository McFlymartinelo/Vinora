import assert from "node:assert/strict"
import test from "node:test"
import { fold, parseLabelText } from "./label-reader.js"

test("extrait producteur, appellation et millésime d’une étiquette lisible", () => {
  const parsed = parseLabelText([
    "DOMAINE DE LA CROIX",
    "CHÂTEAU MARGAUX",
    "MARGAUX",
    "2019",
    "APPELLATION MARGAUX CONTRÔLÉE",
    "PRODUIT DE FRANCE",
    "13,5% vol - 75 cl",
    "CONTIENT DES SULFITES",
  ].join("\n"), Date.UTC(2026, 0, 1))

  assert.equal(parsed.name, "DOMAINE DE LA CROIX")
  assert.equal(parsed.vintageYear, 2019)
  assert.ok(parsed.suggestions.includes("Margaux"))
  assert.equal(parsed.suggestions[0], "DOMAINE DE LA CROIX")
  assert.ok(!parsed.suggestions.includes("DOMAINE"))
  assert.ok(!parsed.suggestions.some((value) => /PRODUIT DE FRANCE|SULFITES/i.test(value)))
})

test("tolère les erreurs OCR sur Bourgogne, Aligoté et Moulin à Vent", () => {
  const bourgogne = parseLabelText("JOURGOGNE ALIGO!\nDOMAINE USTIN FLORENT\n2O18", Date.UTC(2026, 0, 1))
  assert.equal(bourgogne.vintageYear, 2018)
  assert.ok(bourgogne.suggestions.some((value) => /Bourgogne/i.test(value)))
  assert.ok(bourgogne.suggestions.some((value) => /Aligoté/i.test(value)))
  assert.ok(bourgogne.suggestions.includes("DOMAINE USTIN FLORENT"))

  const moulin = parseLabelText("iQULIN À VEN:\nLES MICHAUDS\nPRODUIT DE FRANCE", Date.UTC(2026, 0, 1))
  assert.ok(moulin.suggestions.some((value) => /Moulin à Vent/i.test(value)))
  assert.ok(moulin.suggestions.includes("LES MICHAUDS"))
})

test("ne propose pas de bruit comme nom de vin", () => {
  const parsed = parseLabelText("PRODUIT DE FRANCE\n75 cl\n2019\n12,5% vol\nCONTIENT DES SULFITES", Date.UTC(2026, 0, 1))
  assert.equal(parsed.name, null)
  assert.deepEqual(parsed.suggestions, [])
  assert.equal(parsed.vintageYear, 2019)

  const empty = parseLabelText("", Date.UTC(2026, 0, 1))
  assert.equal(empty.name, null)
  assert.equal(empty.vintageYear, null)
  assert.deepEqual(empty.suggestions, [])
})

test("distingue producteur, cuvée et appellation sur une étiquette de Provence", () => {
  const parsed = parseLabelText([
    "ESTANDON",
    "LUMIERE",
    "2025",
    "EN SERENA",
    "COTEAUX VARO",
    "PROVENCE",
  ].join("\n"), Date.UTC(2026, 0, 1))

  assert.equal(parsed.producer, "ESTANDON")
  assert.equal(parsed.cuvee, "LUMIERE")
  assert.equal(parsed.name, "ESTANDON LUMIERE")
  assert.match(parsed.appellation ?? "", /Coteaux Varois/)
  assert.equal(parsed.region, "Provence")
  assert.equal(parsed.vintageYear, 2025)
  assert.ok(!/COTEAUX|PROVENCE/i.test(parsed.name ?? ""))
})

test("replie les accents et ligatures pour la comparaison", () => {
  assert.equal(fold("Château d'Œil Côtes-du-Rhône"), "CHATEAU D'OEIL COTES-DU-RHONE")
})
