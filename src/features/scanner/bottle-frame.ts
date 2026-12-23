/** Géométrie pure du cadre de prise de vue (testable sans navigateur). */
export interface BottleBox {
  x: number
  y: number
  width: number
  height: number
  score: number
}

export interface FrameRect {
  x: number
  y: number
  width: number
  height: number
}

/** Vrai si une bouteille est assez grande et centrée dans le cadre. */
export function bottleInsideFrame(
  box: BottleBox,
  frame: FrameRect,
  sourceWidth: number,
  sourceHeight: number,
  /** Part maximale de l’image que la bouteille peut occuper. */
  largest = { width: 0.6, height: 0.95 },
): boolean {
  if (box.score < 0.45 || sourceWidth <= 0 || sourceHeight <= 0) return false
  const centerX = (box.x + box.width / 2) / sourceWidth
  const centerY = (box.y + box.height / 2) / sourceHeight
  const heightRatio = box.height / sourceHeight
  const widthRatio = box.width / sourceWidth
  return centerX >= frame.x && centerX <= frame.x + frame.width
    && centerY >= frame.y && centerY <= frame.y + frame.height
    && heightRatio >= 0.3 && heightRatio <= largest.height
    && widthRatio >= 0.06 && widthRatio <= largest.width
}
