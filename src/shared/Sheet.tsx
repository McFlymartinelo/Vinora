import { Sheet as AuraSheet, type SheetProps } from "../aura/react/Sheet"
import { BACK_LEVEL, useBackLayer } from "./useBackLayer"

/** `Sheet` Aura, que le bouton Retour du téléphone sait aussi fermer. */
export function Sheet(props: SheetProps) {
  useBackLayer(props.open, BACK_LEVEL.sheet, () => {
    if (props.dismissible !== false) props.onClose()
  })
  return <AuraSheet {...props} />
}
