import assert from "node:assert/strict"
import test from "node:test"
import { createBackStack } from "./back-stack"

/** Historique de navigateur simulé : `go` et les tâches différées sont asynchrones. */
function setup(initialDepth = 0) {
  let index = initialDepth
  let entries = Array.from({ length: initialDepth + 1 }, (_, depth) => depth)
  const tasks: Array<() => void> = []
  const travel = (delta: number) => {
    index += delta
    stack.onPop()
  }
  const stack = createBackStack({
    depth: () => entries[index] ?? 0,
    push: (depth) => {
      entries = [...entries.slice(0, index + 1), depth]
      index += 1
    },
    go: (delta) => { tasks.push(() => travel(delta)) },
    defer: (task) => { tasks.push(task) },
  })
  const settle = () => { while (tasks.length > 0) tasks.shift()!() }
  const closed: string[] = []
  const open = (name: string, level: number) => {
    const release = stack.open({ level, close: () => { closed.push(name); release() } })
    return release
  }
  return { stack, open, closed, settle, travel, index: () => index }
}

test("Retour ferme un écran à la fois, du dessus vers le dessous", () => {
  const app = setup()
  // La fiche se monte avant l'onglet : l'ordre vient du niveau.
  app.open("fiche", 2)
  app.open("onglet", 0)
  app.settle()
  assert.equal(app.index(), 2)
  app.travel(-1)
  app.settle()
  assert.deepEqual(app.closed, ["fiche"])
  app.travel(-1)
  app.settle()
  assert.deepEqual(app.closed, ["fiche", "onglet"])
  assert.equal(app.index(), 0)
})

test("fermer depuis l'interface retire l'entrée sans fermer autre chose", () => {
  const app = setup()
  app.open("onglet", 0)
  const release = app.open("panneau", 3)
  app.settle()
  release()
  app.settle()
  assert.equal(app.index(), 1)
  assert.deepEqual(app.closed, [])
})

test("remplacer un panneau par un autre ne touche pas à l'historique", () => {
  const app = setup()
  const release = app.open("menu", 3)
  app.settle()
  release()
  app.open("formulaire", 3)
  app.settle()
  assert.equal(app.index(), 1)
  app.travel(-1)
  assert.deepEqual(app.closed, ["formulaire"])
})

test("ouvrir pendant un retour en cours garde les deux alignés", () => {
  const app = setup()
  const release = app.open("onglet", 0)
  app.settle()
  release()
  app.stack.schedule()
  app.open("autre", 0)
  app.settle()
  assert.equal(app.index(), 1)
})

test("après un rechargement ou un Suivant, l'historique revient à l'écran affiché", () => {
  const app = setup(2)
  app.stack.schedule()
  app.settle()
  assert.equal(app.index(), 0)
  app.travel(1)
  app.settle()
  assert.equal(app.index(), 0)
})
