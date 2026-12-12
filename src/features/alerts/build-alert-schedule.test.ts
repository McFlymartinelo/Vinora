import assert from "node:assert/strict"
import test from "node:test"
import { buildAlertSchedule } from "./build-alert-schedule"

const now = new Date("2026-03-01T12:00:00.000Z")

test("regroupe les rappels par année/type avec des clés stables et un stock positif", () => {
  const schedule = buildAlertSchedule({
    year: 2026,
    timezone: "Europe/Paris",
    warningYears: 2,
    remindersEnabled: true,
    data: [
      { id: 1, name: "Clos A", vintageYear: 2020, drinkFromYear: 2027, drinkToYear: 2032, quantityAvailable: 2 },
      { id: 2, name: "Clos B", vintageYear: 2021, drinkFromYear: 2027, drinkToYear: 2032, quantityAvailable: 1 },
      { id: 3, name: "Épuisé", vintageYear: null, drinkFromYear: 2027, drinkToYear: 2032, quantityAvailable: 0 },
      { id: 4, name: "Fenêtre passée", vintageYear: null, drinkFromYear: 2020, drinkToYear: 2024, quantityAvailable: 1 },
    ],
  }, now)

  assert.equal(schedule.length, 2)
  assert.deepEqual(schedule.map((item) => item.key), ["vinora:maturity:2027", "vinora:end-window:2030"])
  assert.match(schedule[0]!.body, /Clos A 2020, Clos B 2021/)
  assert.equal(schedule[0]!.tag, schedule[0]!.key)
  const localHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" }).format(new Date(schedule[0]!.at))
  assert.equal(localHour, "09")
})

test("désactive la planification sans consentement et borne le calendrier Aura à 200 éléments", () => {
  const base = {
    year: 2026,
    timezone: "Europe/Paris",
    warningYears: 0,
    data: Array.from({ length: 110 }, (_, index) => {
      const drinkFromYear = 2027 + index
      return { id: index + 1, name: `Vin ${index}`, vintageYear: null, drinkFromYear, drinkToYear: drinkFromYear + 5, quantityAvailable: 1 }
    }),
  }
  assert.deepEqual(buildAlertSchedule({ ...base, remindersEnabled: false }, now), [])
  assert.equal(buildAlertSchedule({ ...base, remindersEnabled: true }, now).length, 200)
})

test("borne le texte de push sous la limite du module Aura Notify", () => {
  const schedule = buildAlertSchedule({
    year: 2026,
    timezone: "Europe/Paris",
    warningYears: 2,
    remindersEnabled: true,
    data: Array.from({ length: 5 }, (_, index) => ({
      id: index + 1,
      name: `Vin ${"très long ".repeat(30)}${index}`,
      vintageYear: 2020,
      drinkFromYear: 2027,
      drinkToYear: 2034,
      quantityAvailable: 1,
    })),
  }, now)
  assert.ok(schedule.every((item) => item.title.length <= 120 && item.body.length <= 500 && item.tag.length <= 120))
})
