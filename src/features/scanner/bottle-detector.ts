/**
 * Détecteur de bouteilles dans le navigateur. Le modèle COCO-SSD est hébergé
 * sur la même origine (public/detection) : aucune donnée image ne quitte le
 * téléphone pour la détection, seul le cliché retenu est envoyé ensuite.
 */
import * as tf from "@tensorflow/tfjs-core"
import "@tensorflow/tfjs-backend-webgl"
import * as cocoSsd from "@tensorflow-models/coco-ssd"
import type { BottleBox } from "./bottle-frame.js"

export { bottleInsideFrame, type BottleBox, type FrameRect } from "./bottle-frame.js"

const MODEL_URL = "/detection/ssdlite_mobilenet_v2/model.json"
let detectorPromise: Promise<cocoSsd.ObjectDetection> | null = null

export function getBottleDetector(): Promise<cocoSsd.ObjectDetection> {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      await tf.setBackend("webgl")
      await tf.ready()
      return cocoSsd.load({ base: "lite_mobilenet_v2", modelUrl: MODEL_URL })
    })().catch((error: unknown) => {
      detectorPromise = null
      throw error
    })
  }
  return detectorPromise
}

export async function detectBottles(source: HTMLVideoElement | HTMLCanvasElement): Promise<BottleBox[]> {
  const detector = await getBottleDetector()
  const predictions = await detector.detect(source, 10, 0.4)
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
}
