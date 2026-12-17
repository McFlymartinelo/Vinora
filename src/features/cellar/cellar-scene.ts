import * as THREE from "three"
import { ASSIGNMENT_BUCKETS, ASSIGNMENT_COLORS, dimensions, EMPTY_STOCK, type Assignment, type CellarConfig, type CellarStock } from "./cellar-model"

export const MIN_ZOOM = 0.4
export const MAX_ZOOM = 4
const ZOOM_STEP = 1.25

export interface CellarSceneOptions {
  config: CellarConfig
  stock: CellarStock
  selectedShelf: number
  onSelectShelf: (index: number) => void
  onZoomChange?: (zoom: number) => void
}

export interface CellarSceneHandle {
  setConfig: (config: CellarConfig) => void
  setStock: (stock: CellarStock) => void
  setSelectedShelf: (index: number) => void
  setView: (rx: number, ry: number) => void
  zoomIn: () => void
  zoomOut: () => void
  setZoom: (zoom: number) => void
  getZoom: () => number
  resetView: () => void
  dispose: () => void
}

interface BottleMaterials {
  glass: THREE.MeshStandardMaterial
  label: THREE.MeshStandardMaterial
  band: THREE.MeshStandardMaterial
  foil: THREE.MeshStandardMaterial
  foilInner: THREE.MeshStandardMaterial
}

export function createCellarScene(container: HTMLElement, options: CellarSceneOptions): CellarSceneHandle {
  let config = options.config
  let stock = options.stock ?? EMPTY_STOCK
  let selected = options.selectedShelf
  let rx = -8
  let ry = -8
  let zoom = 1
  let disposed = false
  let need = true
  let frame = 0
  let dragging = false
  let moved = 0
  let lastX = 0
  let lastY = 0
  const pointers = new Map<number, { x: number; y: number }>()
  let pinching = false
  let pinchStartDistance = 0
  let pinchStartZoom = 1
  let suppressClick = false

  let renderer: THREE.WebGLRenderer | null = null
  let scene: THREE.Scene | null = null
  let camera: THREE.PerspectiveCamera | null = null
  let bottleGroup: THREE.Group | null = null
  let doorGroup: THREE.Group | null = null
  let shelfMeshes: THREE.Mesh[] = []
  let shelfMaterials: THREE.MeshStandardMaterial[] = []
  const materialCache = new Map<Assignment, BottleMaterials>()
  const geometries = {
    body: new THREE.CylinderGeometry(11, 11, 54, 18),
    shoulder: new THREE.CylinderGeometry(4.6, 11, 9, 18),
    neck: new THREE.CylinderGeometry(4.6, 4.6, 13, 12),
    capsule: new THREE.CylinderGeometry(5.2, 5.2, 7, 12),
    label: new THREE.CylinderGeometry(11.35, 11.35, 18, 18, 1, true),
    band: new THREE.CylinderGeometry(11.5, 11.5, 3, 18, 1, true),
    base: new THREE.CircleGeometry(11, 18),
    capTop: new THREE.CircleGeometry(5, 12),
    capInner: new THREE.CircleGeometry(3, 12),
  }

  function materials(assignment: Assignment): BottleMaterials {
    const cached = materialCache.get(assignment)
    if (cached) return cached
    const color = new THREE.Color(ASSIGNMENT_COLORS[assignment])
    const created: BottleMaterials = {
      glass: new THREE.MeshStandardMaterial({ color: color.clone().multiplyScalar(0.42), roughness: 0.18, metalness: 0.18, transparent: true, opacity: 0.97 }),
      label: new THREE.MeshStandardMaterial({ color: 0xF4E8D2, roughness: 0.9, side: THREE.DoubleSide }),
      band: new THREE.MeshStandardMaterial({ color, roughness: 0.7, side: THREE.DoubleSide }),
      foil: new THREE.MeshStandardMaterial({ color: 0xC7A055, roughness: 0.35, metalness: 0.6 }),
      foilInner: new THREE.MeshStandardMaterial({ color: 0x8A6A34, roughness: 0.6, metalness: 0.35 }),
    }
    materialCache.set(assignment, created)
    return created
  }

  function cylinder(geometry: THREE.BufferGeometry, material: THREE.Material, z: number): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.rotation.x = Math.PI / 2
    mesh.position.z = z
    return mesh
  }

  function shelfY(index: number, height: number): number {
    const top = height / 2 - 24
    const bottom = -height / 2 + 24
    const gap = (top - bottom) / config.shelves
    return top - gap * (index + 0.5)
  }

  function buildCabinet() {
    if (!scene) return
    const { width: W, height: H, depth: D } = dimensions(config)
    const classic = config.type === "classique"
    const group = new THREE.Group()
    scene.add(group)
    const wood = new THREE.MeshStandardMaterial({ color: classic ? 0xD0A873 : 0xC7A172, roughness: 0.78 })
    const dark = new THREE.MeshStandardMaterial({ color: classic ? 0x9A7046 : 0x8A6442, roughness: 0.8 })
    const inner = new THREE.MeshStandardMaterial({ color: 0x2C2220, roughness: 0.95 })
    const shell = new THREE.MeshStandardMaterial({ color: 0x3B2F2C, roughness: 0.8 })
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.set(x, y, z)
      mesh.receiveShadow = true
      group.add(mesh)
      return mesh
    }
    shelfMeshes = []
    shelfMaterials = []
    doorGroup = new THREE.Group()

    if (classic) {
      const wall = new THREE.Mesh(
        new THREE.PlaneGeometry(Math.max(1200, W * 2), Math.max(900, H * 1.6)),
        new THREE.MeshStandardMaterial({ color: 0xE9DECC, roughness: 0.96 }),
      )
      wall.position.set(0, 20, -D / 2 - 24)
      group.add(wall)
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(Math.max(1200, W * 2), Math.max(900, H * 1.6)),
        new THREE.MeshStandardMaterial({ color: 0xD8C9B2, roughness: 0.95 }),
      )
      floor.rotation.x = -Math.PI / 2
      floor.position.set(0, -H / 2 - 50, 60)
      group.add(floor)
      for (let index = 0; index < config.shelves; index++) {
        const y = shelfY(index, H)
        const shelfMaterial = wood.clone()
        const shelf = add(new THREE.BoxGeometry(W - 24, 12, D - 24), shelfMaterial, 0, y - 6, 0)
        shelf.userData.shelf = index
        shelfMeshes.push(shelf)
        shelfMaterials.push(shelfMaterial)
        for (const side of [-1, 1]) {
          const bracket = add(new THREE.BoxGeometry(8, 32, 74), dark, side * (W / 2 - 40), y - 25, -D / 2 + 40)
          bracket.rotation.x = -0.18
        }
      }
      doorGroup.visible = false
    } else {
      add(new THREE.BoxGeometry(W, H, 10), inner, 0, 0, -D / 2)
      add(new THREE.BoxGeometry(12, H, D), shell, -W / 2, 0, 0)
      add(new THREE.BoxGeometry(12, H, D), shell, W / 2, 0, 0)
      add(new THREE.BoxGeometry(W, 12, D), shell, 0, H / 2, 0)
      add(new THREE.BoxGeometry(W, 12, D), shell, 0, -H / 2, 0)
      const columns = dimensions(config).columns
      const spacing = Math.min(52, (W - 44) / columns)
      for (let index = 0; index < config.shelves; index++) {
        const y = shelfY(index, H)
        const shelfMaterial = wood.clone()
        const shelf = add(new THREE.BoxGeometry(W - 24, 10, D - 24), shelfMaterial, 0, y - 5, 0)
        shelf.userData.shelf = index
        shelfMeshes.push(shelf)
        shelfMaterials.push(shelfMaterial)
        for (let divider = 0; divider <= columns; divider++) {
          add(new THREE.BoxGeometry(4, 14, D - 30), dark, -((columns - 1) * spacing) / 2 + (divider - 0.5) * spacing, y + 7, 0)
        }
        add(new THREE.BoxGeometry(W - 24, 8, 6), wood, 0, y + 1, D / 2 - 4)
      }
      const aging = config.type === "vieillissement"
      const glass = new THREE.Mesh(
        new THREE.PlaneGeometry(W, H),
        new THREE.MeshPhysicalMaterial({ color: aging ? 0x4a3a38 : 0xcfe0e6, transparent: true, opacity: aging ? 0.82 : 0.13, roughness: aging ? 0.7 : 0.08, metalness: 0, side: THREE.DoubleSide, depthWrite: false }),
      )
      glass.position.z = D / 2 + 6
      doorGroup.add(glass)
      const frame = new THREE.MeshStandardMaterial({ color: 0x2A2022, roughness: 0.6, metalness: 0.2 })
      const frameBar = (width: number, height: number, x: number, y: number) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, 8), frame)
        mesh.position.set(x, y, D / 2 + 6)
        doorGroup?.add(mesh)
      }
      frameBar(W + 16, 14, 0, H / 2 + 7)
      frameBar(W + 16, 14, 0, -H / 2 - 7)
      frameBar(14, H, -W / 2 - 7, 0)
      frameBar(14, H, W / 2 + 7, 0)
    }
    scene.add(doorGroup)
  }

  function rebuildBottles() {
    if (!scene || !bottleGroup) return
    bottleGroup.clear()
    const { columns } = dimensions(config)
    const { width: W } = dimensions(config)
    const spacing = Math.min(52, (W - 44) / columns)
    const scale = Math.min(1, spacing / 26)
    const perShelfCapacity = columns * 2
    const { height: H } = dimensions(config)
    const remaining = { ...stock.buckets }
    type Bucket = keyof typeof remaining
    for (let shelfIndex = 0; shelfIndex < config.shelves; shelfIndex++) {
      const assignment = config.assignments[shelfIndex] ?? "Mixte"
      const mats = materials(assignment)
      const y = shelfY(shelfIndex, H)
      const bucket = ASSIGNMENT_BUCKETS[assignment]
      const available = bucket === "any"
        ? Object.values(remaining).reduce((sum, value) => sum + value, 0)
        : remaining[bucket]
      const count = Math.min(perShelfCapacity, available)
      let left = count
      if (bucket !== "any") {
        remaining[bucket] -= count
      } else {
        for (const key of Object.keys(remaining) as Bucket[]) {
          const take = Math.min(left, remaining[key])
          remaining[key] -= take
          left -= take
          if (left === 0) break
        }
      }
      for (let index = 0; index < count; index++) {
        const column = index % columns
        const level = Math.floor(index / columns)
        const bottle = new THREE.Group()
        bottle.position.set(-((columns - 1) * spacing) / 2 + column * spacing, y + 12 + level * 24 * scale, 96)
        bottle.scale.setScalar(scale)
        bottle.userData.shelf = shelfIndex
        bottle.add(cylinder(geometries.body, mats.glass, -49))
        bottle.add(cylinder(geometries.shoulder, mats.glass, -17.5))
        bottle.add(cylinder(geometries.neck, mats.glass, -6.5))
        bottle.add(cylinder(geometries.capsule, mats.foil, -4.5))
        bottle.add(cylinder(geometries.label, mats.label, -60))
        bottle.add(cylinder(geometries.band, mats.band, -52))
        const base = new THREE.Mesh(geometries.base, mats.glass)
        base.rotation.y = Math.PI
        base.position.z = -76.2
        bottle.add(base)
        const capTop = new THREE.Mesh(geometries.capTop, mats.foil)
        capTop.position.z = -0.8
        bottle.add(capTop)
        const capInner = new THREE.Mesh(geometries.capInner, mats.foilInner)
        capInner.position.z = -0.7
        bottle.add(capInner)
        bottleGroup.add(bottle)
      }
    }
    updateSelection()
    need = true
  }

  function updateSelection() {
    shelfMaterials.forEach((material, index) => {
      material.emissive.setHex(index === selected ? 0x5a3a1e : 0x000000)
      material.emissiveIntensity = index === selected ? 0.7 : 0
    })
    need = true
  }

  function updateDoor() {
    if (doorGroup) doorGroup.visible = config.type !== "classique"
    need = true
  }

  function zoomTo(next: number) {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next))
    if (clamped === zoom) return
    zoom = clamped
    updateView()
    options.onZoomChange?.(zoom)
  }

  function updateView() {
    if (!camera) return
    const { width: W, height: H } = dimensions(config)
    // Cadre la cave entière quelle que soit la forme du conteneur (portrait comme paysage).
    const verticalFov = (camera.fov * Math.PI) / 180
    const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * camera.aspect)
    const margin = 1.25
    const fitHeight = (H * margin / 2) / Math.tan(verticalFov / 2)
    const fitWidth = (W * margin / 2) / Math.tan(horizontalFov / 2)
    const distance = Math.max(420, fitHeight, fitWidth) / zoom
    const elevation = -rx * Math.PI / 180
    const azimuth = ry * Math.PI / 180
    camera.position.set(
      distance * Math.sin(azimuth) * Math.cos(elevation),
      distance * Math.sin(elevation),
      distance * Math.cos(azimuth) * Math.cos(elevation),
    )
    camera.lookAt(0, 0, 0)
    need = true
  }

  function resize() {
    if (!renderer || !camera) return
    const width = Math.max(1, container.clientWidth)
    const height = Math.max(1, container.clientHeight)
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    updateView()
    need = true
  }

  function loop() {
    if (disposed) return
    if (need && renderer && scene && camera) {
      renderer.render(scene, camera)
      need = false
    }
    frame = requestAnimationFrame(loop)
  }

  function bind() {
    container.addEventListener("pointerdown", onPointerDown)
    container.addEventListener("pointermove", onPointerMove)
    container.addEventListener("pointerup", onPointerUp)
    container.addEventListener("pointercancel", onPointerCancel)
    container.addEventListener("wheel", onWheel, { passive: false })
  }

  function onPointerDown(event: PointerEvent) {
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    container.setPointerCapture(event.pointerId)
    if (pointers.size === 2) {
      pinching = true
      dragging = false
      suppressClick = true
      const [first, second] = [...pointers.values()]
      pinchStartDistance = Math.hypot(second.x - first.x, second.y - first.y) || 1
      pinchStartZoom = zoom
      return
    }
    if (pointers.size === 1) {
      dragging = true
      moved = 0
      lastX = event.clientX
      lastY = event.clientY
      suppressClick = false
    }
  }

  function onPointerMove(event: PointerEvent) {
    if (!pointers.has(event.pointerId)) return
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pinching && pointers.size >= 2) {
      const [first, second] = [...pointers.values()]
      const distance = Math.hypot(second.x - first.x, second.y - first.y)
      zoomTo(pinchStartZoom * (distance / pinchStartDistance))
      return
    }
    if (!dragging) return
    const dx = event.clientX - lastX
    const dy = event.clientY - lastY
    lastX = event.clientX
    lastY = event.clientY
    moved += Math.abs(dx) + Math.abs(dy)
    ry += dx * 0.32
    rx = Math.max(-40, Math.min(12, rx - dy * 0.22))
    updateView()
  }

  function onPointerUp(event: PointerEvent) {
    const selectable = !pinching && pointers.size === 1 && !suppressClick && moved <= 6
    pointers.delete(event.pointerId)
    if (container.hasPointerCapture(event.pointerId)) container.releasePointerCapture(event.pointerId)
    if (pointers.size < 2) pinching = false
    if (pointers.size === 1) {
      const remaining = [...pointers.values()][0]
      dragging = true
      lastX = remaining.x
      lastY = remaining.y
      moved = 7
    } else if (pointers.size === 0) {
      dragging = false
      suppressClick = false
    }
    if (!selectable || !renderer || !camera || !scene || !bottleGroup) return
    const rect = renderer.domElement.getBoundingClientRect()
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    )
    const raycaster = new THREE.Raycaster()
    raycaster.setFromCamera(pointer, camera)
    const hits = raycaster.intersectObjects([...bottleGroup.children, ...shelfMeshes], true)
    if (!hits.length) return
    let object: THREE.Object3D | null = hits[0].object
    while (object && object.userData.shelf === undefined) object = object.parent
    if (object) options.onSelectShelf(Number(object.userData.shelf))
  }

  function onPointerCancel(event: PointerEvent) {
    pointers.delete(event.pointerId)
    if (container.hasPointerCapture(event.pointerId)) container.releasePointerCapture(event.pointerId)
    pinching = pointers.size >= 2
    dragging = pointers.size === 1
    if (pointers.size === 0) suppressClick = false
  }

  function onWheel(event: WheelEvent) {
    event.preventDefault()
    zoomTo(zoom * Math.exp(-event.deltaY * 0.0015))
  }

  function rebuildAll() {
    if (!scene) return
    scene.clear()
    addLights()
    buildCabinet()
    bottleGroup = new THREE.Group()
    scene.add(bottleGroup)
    rebuildBottles()
    updateDoor()
    updateView()
    need = true
  }

  function addLights() {
    if (!scene) return
    const aging = config.type === "vieillissement"
    scene.add(new THREE.AmbientLight(0xFFE8D0, aging ? 1.15 : 1.6))
    const key = new THREE.DirectionalLight(0xFFF0D8, aging ? 2.4 : 3.2)
    key.position.set(240, 420, 520)
    scene.add(key)
    const fillLight = new THREE.DirectionalLight(0x9FB8D8, aging ? 0.5 : 1.1)
    fillLight.position.set(-340, 180, 260)
    scene.add(fillLight)
    const inner = new THREE.PointLight(0xFFD7A0, aging ? 60 : 120, 900)
    inner.position.set(0, 180, 160)
    scene.add(inner)
  }

  function ensure() {
    if (renderer) return
    scene = new THREE.Scene()
    camera = new THREE.PerspectiveCamera(38, 1, 1, 4000)
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.35
    container.appendChild(renderer.domElement)
    bind()
    resizeObserver.observe(container)
    rebuildAll()
    loop()
  }

  const resizeObserver = new ResizeObserver(() => {
    resize()
  })

  ensure()

  return {
    setConfig(next) {
      config = next
      selected = Math.min(selected, next.shelves - 1)
      rebuildAll()
    },
    setStock(next) {
      stock = next ?? EMPTY_STOCK
      rebuildBottles()
    },
    setSelectedShelf(index) {
      selected = index
      updateSelection()
    },
    setView(nextRx, nextRy) {
      rx = nextRx
      ry = nextRy
      updateView()
    },
    zoomIn() {
      zoomTo(zoom * ZOOM_STEP)
    },
    zoomOut() {
      zoomTo(zoom / ZOOM_STEP)
    },
    setZoom(next) {
      zoomTo(next)
    },
    getZoom() {
      return zoom
    },
    resetView() {
      rx = -8
      ry = -8
      zoomTo(1)
      updateView()
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      container.removeEventListener("pointerdown", onPointerDown)
      container.removeEventListener("pointermove", onPointerMove)
      container.removeEventListener("pointerup", onPointerUp)
      container.removeEventListener("pointercancel", onPointerCancel)
      container.removeEventListener("wheel", onWheel)
      if (renderer) {
        renderer.dispose()
        if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement)
      }
      for (const geometry of Object.values(geometries)) geometry.dispose()
      for (const mats of materialCache.values()) {
        mats.glass.dispose()
        mats.label.dispose()
        mats.band.dispose()
        mats.foil.dispose()
        mats.foilInner.dispose()
      }
    },
  }
}
