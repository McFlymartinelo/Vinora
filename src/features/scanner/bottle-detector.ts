/**
 * Détecteur de bouteilles remplaçable (interface `BottleDetector`).
 *
 * L'implémentation par défaut est COCO-SSD (lite_mobilenet_v2), hébergé sur la
 * même origine (public/detection) : aucune image ne quitte le téléphone pour
 * la détection. Pour brancher plus tard un modèle YOLO/RT-DETR fine-tuné
 * (ONNX ou TF.js), il suffit d'implémenter `BottleDetector` puis de l'enregistrer
 * via `setBottleDetector(...)` avant le premier usage.
 */
import * as tf from "@tensorflow/tfjs-core"
import "@tensorflow/tfjs-backend-webgl"
import * as cocoSsd from "@tensorflow-models/coco-ssd"
import type { BottleBox } from "./bottle-frame.js"

export { bottleInsideFrame, type BottleBox, type FrameRect } from "./bottle-frame.js"

const MODEL_URL = "/detection/ssdlite_mobilenet_v2/model.json"

export interface BottleDetectorOptions {
  maxResults?: number
  scoreThreshold?: number
}

export interface BottleDetector {
  readonly id: string
  /** Charge le modèle (facultatif mais utile pour afficher l'état « prêt »). */
  warmup(): Promise<void>
  detect(source: HTMLVideoElement | HTMLCanvasElement, options?: BottleDetectorOptions): Promise<BottleBox[]>
}

let cocoModelPromise: Promise<cocoSsd.ObjectDetection> | null = null

function loadCocoModel(): Promise<cocoSsd.ObjectDetection> {
  if (!cocoModelPromise) {
    cocoModelPromise = (async () => {
      await tf.setBackend("webgl")
      await tf.ready()
      return cocoSsd.load({ base: "lite_mobilenet_v2", modelUrl: MODEL_URL })
    })().catch((error: unknown) => {
      cocoModelPromise = null
      throw error
    })
  }
  return cocoModelPromise
}

export function createCocoSsdDetector(): BottleDetector {
  return {
    id: "coco-ssd-lite_mobilenet_v2",
    async warmup(): Promise<void> {
      await loadCocoModel()
    },
    async detect(source, options = {}): Promise<BottleBox[]> {
      const detector = await loadCocoModel()
      const predictions = await detector.detect(
        source,
        options.maxResults ?? 15,
        options.scoreThreshold ?? 0.35,
      )
      return predictions
        .filter((prediction) => prediction.class.toLowerCase().includes("bottle"))
        .map((prediction) => ({
          x: prediction.bbox[0],
          y: prediction.bbox[1],
          width: prediction.bbox[2],
          height: prediction.bbox[3],
          score: prediction.score,
        }))
        .sort((left, right) => right.score - left.score)
    },
  }
}

let currentDetector: BottleDetector | null = null

/** Remplace le détecteur global (modèle fine-tuné ou détecteur de test). */
export function setBottleDetector(detector: BottleDetector | null): void {
  currentDetector = detector
}

export function getBottleDetector(): BottleDetector {
  if (!currentDetector) currentDetector = createCocoSsdDetector()
  return currentDetector
}

export async function detectBottles(
  source: HTMLVideoElement | HTMLCanvasElement,
  options?: BottleDetectorOptions,
): Promise<BottleBox[]> {
  return getBottleDetector().detect(source, options)
}
