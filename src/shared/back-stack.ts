/**
 * Pile des écrans et panneaux ouverts, reflétée dans l'historique du
 * navigateur : le bouton Retour du téléphone ferme ce qui est au-dessus,
 * comme le ferait « Retour » ou la croix, au lieu de quitter l'app.
 *
 * Sans dépendance au DOM ni à React, pour rester testable.
 */
export interface BackLayer {
  /** Plus grand = plus au-dessus. À égalité, le dernier ouvert est au-dessus. */
  level: number
  close: () => void
}

export interface HistoryPort {
  /** Profondeur enregistrée dans l'entrée d'historique courante. */
  depth: () => number
  push: (depth: number) => void
  /** Asynchrone : se termine par un appel à `onPop`. */
  go: (delta: number) => void
  defer: (task: () => void) => void
}

export function createBackStack(history: HistoryPort) {
  const layers: BackLayer[] = []
  let scheduled = false
  let travelling = false

  // Différé : une fermeture suivie d'une ouverture dans le même rendu
  // s'annulent et ne touchent pas à l'historique.
  function schedule() {
    if (scheduled) return
    scheduled = true
    history.defer(() => {
      scheduled = false
      reconcile()
    })
  }

  function reconcile() {
    if (travelling) return
    const depth = history.depth()
    for (let next = depth + 1; next <= layers.length; next += 1) history.push(next)
    if (depth > layers.length) {
      travelling = true
      history.go(layers.length - depth)
    }
  }

  return {
    schedule,
    open(layer: BackLayer) {
      const index = layers.findIndex((item) => item.level > layer.level)
      layers.splice(index === -1 ? layers.length : index, 0, layer)
      schedule()
      return () => {
        layers.splice(layers.indexOf(layer), 1)
        schedule()
      }
    },
    onPop() {
      if (travelling) {
        travelling = false
      } else {
        layers.slice(history.depth()).reverse().forEach((layer) => layer.close())
      }
      schedule()
    },
  }
}
