<script setup lang="ts">
import type { PlanDocument } from '@home-design/plan-schema'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { mixHex, resolveFloorMaterial, resolveFurnitureMaterial, resolveWallMaterial } from '../editor/materials'
import { useAssetsStore } from '../stores/assets'
import { useThemeMode } from '../composables/useThemeMode'

type Selection = { type: 'wall' | 'opening' | 'room' | 'furniture'; id: string }

const props = defineProps<{ document: PlanDocument; selection?: Selection | null }>()
const assets = useAssetsStore()
const { mode } = useThemeMode()

/** 2D 选中对象在 3D 中高亮，形成 2D↔3D 联动。 */
const HIGHLIGHT_EMISSIVE = 0x0e9d8c

function isSelected(type: Selection['type'], id: string) {
  return props.selection?.type === type && props.selection.id === id
}

/** 选中高亮的材质注册表：选中变化只改自发光，不再重建整个场景。 */
const highlightRegistry = new Map<string, THREE.MeshStandardMaterial[]>()

function entityKey(type: Selection['type'], id: string) {
  return `${type}:${id}`
}

function setHighlight<T extends THREE.MeshStandardMaterial>(material: T, highlighted: boolean): T {
  material.emissive.setHex(highlighted ? HIGHLIGHT_EMISSIVE : 0x000000)
  material.emissiveIntensity = highlighted ? 0.55 : 0
  return material
}

function highlightMaterial<T extends THREE.MeshStandardMaterial>(
  material: T,
  key: string,
  highlighted: boolean,
): T {
  const list = highlightRegistry.get(key)
  if (list) list.push(material)
  else highlightRegistry.set(key, [material])
  return setHighlight(material, highlighted)
}

function updateHighlights() {
  const activeKey = props.selection ? entityKey(props.selection.type, props.selection.id) : ''
  for (const [key, materials] of highlightRegistry) {
    for (const material of materials) setHighlight(material, key === activeKey)
  }
  invalidate()
}

/** 3D 背景跟随昼夜主题：夜间深色，白昼沿用原来的浅灰绿。 */
function themeBackground() {
  return mode.value === 'day' ? '#dfe7e4' : '#0a0e17'
}

/** 地面颜色跟随主题，避免夜间一块亮灰色突兀。 */
function groundColor() {
  return mode.value === 'day' ? 0xd3dbd5 : 0x161d28
}

const host = ref<HTMLElement | null>(null)
let renderer: THREE.WebGLRenderer | undefined
let scene: THREE.Scene | undefined
let camera: THREE.PerspectiveCamera | undefined
let controls: OrbitControls | undefined
let sceneRoot: THREE.Group | undefined
let ground: THREE.Mesh | undefined
let keyLight: THREE.DirectionalLight | undefined
let resizeObserver: ResizeObserver | undefined
let frameHandle = 0
let environmentTarget: THREE.WebGLRenderTarget | undefined
let hasInitialFit = false

const WORLD_SCALE = 0.01

function toWorld(value: number) {
  return value * WORLD_SCALE
}

function disposeMaterial(material: THREE.Material | THREE.Material[]) {
  const materials = Array.isArray(material) ? material : [material]
  materials.forEach((item) => item.dispose())
}

function clearSceneRoot() {
  if (!sceneRoot) return
  highlightRegistry.clear()
  sceneRoot.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    object.geometry.dispose()
    disposeMaterial(object.material)
  })
  sceneRoot.clear()
}

function wallDirection(wall: PlanDocument['walls'][number]) {
  return {
    length: Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y),
    angle: -Math.atan2(wall.end.y - wall.start.y, wall.end.x - wall.start.x),
  }
}

function wallPoint(wall: PlanDocument['walls'][number], offset: number) {
  const length = Math.max(1, Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y))
  const ratio = offset / length
  return {
    x: toWorld(wall.start.x + (wall.end.x - wall.start.x) * ratio),
    z: toWorld(wall.start.y + (wall.end.y - wall.start.y) * ratio),
  }
}

function wallMaterial(color: number, key: string, highlighted = false, roughness = 0.9, metalness = 0) {
  return highlightMaterial(
    new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide }),
    key,
    highlighted,
  )
}

function addWallSegment(
  wall: PlanDocument['walls'][number],
  startOffset: number,
  endOffset: number,
  bottom: number,
  height: number,
  highlighted = false,
) {
  if (!sceneRoot || endOffset - startOffset <= 0.01 || height <= 0.01) return
  const { angle } = wallDirection(wall)
  const start = wallPoint(wall, startOffset)
  const end = wallPoint(wall, endOffset)
  const center = { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 }
  const geometry = new THREE.BoxGeometry(toWorld(endOffset - startOffset), toWorld(height), toWorld(wall.thickness))
  const finish = resolveWallMaterial(wall, props.document.settings)
  const mesh = new THREE.Mesh(
    geometry,
    wallMaterial(
      new THREE.Color(finish.color).getHex(),
      entityKey('wall', wall.id),
      highlighted,
      finish.roughness,
      finish.metalness,
    ),
  )
  mesh.position.set(center.x, toWorld(bottom + height / 2), center.z)
  mesh.rotation.y = angle
  mesh.castShadow = true
  mesh.receiveShadow = true
  sceneRoot.add(mesh)
}

function addWall(wall: PlanDocument['walls'][number]) {
  const highlighted = isSelected('wall', wall.id)
  const { length } = wallDirection(wall)
  const openings = props.document.openings
    .filter((opening) => opening.wallId === wall.id)
    .sort((a, b) => a.offset - b.offset)
  if (!openings.length) {
    addWallSegment(wall, 0, length, 0, wall.height, highlighted)
    return
  }

  const cuts = [0, ...openings.flatMap((opening) => [opening.offset, opening.offset + opening.width]), length]
    .map((value) => Math.max(0, Math.min(length, value)))
    .sort((a, b) => a - b)
  const uniqueCuts = cuts.filter((value, index) => index === 0 || Math.abs(value - cuts[index - 1]) > 0.01)
  for (let index = 0; index < uniqueCuts.length - 1; index += 1) {
    const start = uniqueCuts[index]
    const end = uniqueCuts[index + 1]
    const middle = (start + end) / 2
    const opening = openings.find((item) => middle >= item.offset && middle <= item.offset + item.width)
    if (!opening) {
      addWallSegment(wall, start, end, 0, wall.height, highlighted)
      continue
    }
    if (opening.sillHeight > 0) addWallSegment(wall, start, end, 0, opening.sillHeight, highlighted)
    const top = opening.sillHeight + opening.height
    if (top < wall.height) addWallSegment(wall, start, end, top, wall.height - top, highlighted)
  }
  openings.forEach((opening) => addOpeningPanels(opening, wall))
}

const woodFloorTextures = new Map<string, THREE.CanvasTexture>()
const tileFloorTextures = new Map<string, THREE.CanvasTexture>()
const marbleFloorTextures = new Map<string, THREE.CanvasTexture>()

function makeCanvasTexture(draw: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const context = canvas.getContext('2d')
  if (!context) return undefined
  draw(context)
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** 木地板：4 条板 + 木纹 + 板缝，整体覆盖约 1.25m。 */
function getWoodFloorTexture(baseColor = '#c9a06e') {
  const cached = woodFloorTextures.get(baseColor)
  if (cached) return cached
  const planks = [
    mixHex(baseColor, '#000000', 0.06),
    mixHex(baseColor, '#000000', 0.14),
    mixHex(baseColor, '#ffffff', 0.07),
    mixHex(baseColor, '#000000', 0.1),
  ]
  const grain = mixHex(baseColor, '#3d2a1c', 0.55)
  const seam = mixHex(baseColor, '#2e2115', 0.72)
  const texture = makeCanvasTexture((context) => {
    for (let row = 0; row < 4; row += 1) {
      const top = row * 64
      context.fillStyle = planks[row]
      context.fillRect(0, top, 256, 64)
      for (let index = 0; index < 26; index += 1) {
        const y = top + 6 + Math.random() * 52
        const length = 24 + Math.random() * 78
        context.strokeStyle = index % 3 === 0 ? 'rgba(96,68,42,.22)' : 'rgba(255,235,206,.18)'
        context.lineWidth = index % 4 === 0 ? 1.6 : 0.8
        context.beginPath()
        context.moveTo(Math.random() * 180, y)
        context.lineTo(Math.random() * 180 + length, y + (Math.random() - 0.5) * 2)
        context.stroke()
      }
      context.fillStyle = grain
      context.fillRect(0, top + 62, 256, 2)
      context.fillStyle = seam
      context.fillRect(row % 2 === 0 ? 0 : 128, top, 2, 62)
    }
  })
  if (texture) {
    texture.repeat.set(0.8, 0.8)
    woodFloorTextures.set(baseColor, texture)
  }
  return texture
}

/** 瓷砖：4×4 砖 + 砖缝，覆盖约 0.6m。 */
function getTileFloorTexture(baseColor = '#d7dde0') {
  const cached = tileFloorTextures.get(baseColor)
  if (cached) return cached
  const grout = mixHex(baseColor, '#000000', 0.36)
  const faces = [
    mixHex(baseColor, '#ffffff', 0.08),
    mixHex(baseColor, '#ffffff', 0.02),
    mixHex(baseColor, '#000000', 0.04),
  ]
  const texture = makeCanvasTexture((context) => {
    context.fillStyle = grout
    context.fillRect(0, 0, 256, 256)
    for (let row = 0; row < 4; row += 1) {
      for (let column = 0; column < 4; column += 1) {
        context.fillStyle = faces[(row + column) % 3]
        context.fillRect(column * 64 + 2, row * 64 + 2, 60, 60)
        context.fillStyle = 'rgba(255,255,255,.3)'
        context.fillRect(column * 64 + 2, row * 64 + 2, 60, 3)
      }
    }
  })
  if (texture) {
    texture.repeat.set(1.65, 1.65)
    tileFloorTextures.set(baseColor, texture)
  }
  return texture
}

/** 大理石：浅色底 + 细纹脉络。 */
function getMarbleFloorTexture(baseColor = '#eef1f2') {
  const cached = marbleFloorTextures.get(baseColor)
  if (cached) return cached
  const vein = mixHex(baseColor, '#7d8a93', 0.34)
  const texture = makeCanvasTexture((context) => {
    context.fillStyle = baseColor
    context.fillRect(0, 0, 256, 256)
    for (let index = 0; index < 16; index += 1) {
      context.strokeStyle = index % 3 === 0 ? vein : 'rgba(255,255,255,.5)'
      context.lineWidth = 0.7 + Math.random() * 1.3
      context.beginPath()
      let x = Math.random() * 256
      let y = Math.random() * 256
      context.moveTo(x, y)
      for (let step = 0; step < 5; step += 1) {
        x += 18 + Math.random() * 34
        y += (Math.random() - 0.5) * 46
        context.lineTo(x, y)
      }
      context.stroke()
    }
  })
  if (texture) {
    texture.repeat.set(0.65, 0.65)
    marbleFloorTextures.set(baseColor, texture)
  }
  return texture
}

function isWetRoom(room: PlanDocument['rooms'][number]) {
  return /卫|浴|厨|阳|设备/.test(room.name ?? '')
}

/** 房间地面材质：优先 plan 里的 floorMaterialId，老图纸按房间名回退。 */
function roomFloorSurface(room: PlanDocument['rooms'][number]): {
  texture?: THREE.CanvasTexture
  color: number
  roughness: number
} {
  if (!room.floorMaterialId) {
    return isWetRoom(room)
      ? { texture: getTileFloorTexture(), color: 0xe9eef0, roughness: 0.78 }
      : { texture: getWoodFloorTexture(), color: 0xffffff, roughness: 0.78 }
  }
  const material = resolveFloorMaterial(room, props.document.settings)
  if (material.texture === 'wood')
    return { texture: getWoodFloorTexture(material.color), color: 0xffffff, roughness: material.roughness }
  if (material.texture === 'tile')
    return { texture: getTileFloorTexture(material.color), color: 0xffffff, roughness: material.roughness }
  if (material.texture === 'marble')
    return { texture: getMarbleFloorTexture(material.color), color: 0xffffff, roughness: material.roughness }
  return { color: new THREE.Color(material.color).getHex(), roughness: material.roughness }
}

function addRoom(room: PlanDocument['rooms'][number]) {
  if (!sceneRoot || room.polygon.length < 3) return
  const points = [...room.polygon]
  let signedArea = 0
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]
    const next = points[(index + 1) % points.length]
    signedArea += current.x * next.y - next.x * current.y
  }
  if (signedArea > 0) points.reverse()
  const shape = new THREE.Shape()
  points.forEach((point, index) => {
    const x = toWorld(point.x)
    const y = -toWorld(point.y)
    if (index === 0) shape.moveTo(x, y)
    else shape.lineTo(x, y)
  })
  const surface = roomFloorSurface(room)
  const mesh = new THREE.Mesh(
    new THREE.ShapeGeometry(shape),
    highlightMaterial(
      new THREE.MeshStandardMaterial({
        color: surface.color,
        map: surface.texture,
        roughness: surface.roughness,
        metalness: 0,
        side: THREE.DoubleSide,
      }),
      entityKey('room', room.id),
      isSelected('room', room.id),
    ),
  )
  mesh.rotation.x = -Math.PI / 2
  mesh.receiveShadow = true
  sceneRoot.add(mesh)
}

const dracoLoader = new DRACOLoader()
dracoLoader.setDecoderPath(`${import.meta.env.BASE_URL}draco/gltf/`)
const gltfLoader = new GLTFLoader()
gltfLoader.setDRACOLoader(dracoLoader)
gltfLoader.setMeshoptDecoder(MeshoptDecoder)
const gltfCache = new Map<string, Promise<THREE.Group | null>>()

/** 同一个 GLB 只下载一次；失败时缓存 null，回退到程序化造型。 */
function loadGltfScene(url: string): Promise<THREE.Group | null> {
  if (!gltfCache.has(url)) {
    gltfCache.set(
      url,
      gltfLoader
        .loadAsync(url)
        .then((gltf) => gltf.scene)
        .catch(() => null),
    )
  }
  return gltfCache.get(url)!
}

/** 把 GLB 按家具实际尺寸缩放、底部对齐 y=0、水平居中后放进 group。 */
function attachGltfModel(
  group: THREE.Group,
  scene: THREE.Group,
  size: THREE.Vector3,
  tint: string | undefined,
  highlightKey: string,
  highlighted: boolean,
) {
  const model = scene.clone(true)
  const bounds = new THREE.Box3().setFromObject(model)
  const source = bounds.getSize(new THREE.Vector3())
  model.scale.set(
    size.x / Math.max(source.x, 1e-6),
    size.y / Math.max(source.y, 1e-6),
    size.z / Math.max(source.z, 1e-6),
  )
  const scaled = new THREE.Box3().setFromObject(model)
  model.position.set(
    -(scaled.min.x + scaled.max.x) / 2,
    -scaled.min.y,
    -(scaled.min.z + scaled.max.z) / 2,
  )
  const tintColor = tint ? new THREE.Color(tint) : null
  model.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    object.castShadow = true
    object.receiveShadow = true
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    const next = materials.map((material) => {
      const copy = material.clone()
      if (tintColor && copy instanceof THREE.MeshStandardMaterial) copy.color.multiply(tintColor)
      if (copy instanceof THREE.MeshStandardMaterial) highlightMaterial(copy, highlightKey, highlighted)
      return copy
    })
    object.material = Array.isArray(object.material) ? next : next[0]
  })
  group.add(model)
}

function addFurniture(furniture: PlanDocument['furniture'][number]) {
  if (!sceneRoot) return
  const asset = assets.getById(furniture.assetId)
  const name = asset?.name ?? ''
  const type = asset?.primitiveType ?? ''
  const base = furniture.color
    ? new THREE.Color(furniture.color)
    : asset?.color
      ? new THREE.Color(asset.color)
      : new THREE.Color('#9aa69d')
  const dark = base.clone().multiplyScalar(0.82)
  const light = base.clone().lerp(new THREE.Color('#ffffff'), 0.42)
  const highlighted = isSelected('furniture', furniture.id)
  const highlightKey = entityKey('furniture', furniture.id)
  const finish = resolveFurnitureMaterial(furniture)
  const baseRoughness = finish?.roughness ?? 0.78
  const baseMetalness = finish?.metalness ?? 0.02
  const matBase = highlightMaterial(
    new THREE.MeshStandardMaterial({ color: base, roughness: baseRoughness, metalness: baseMetalness }),
    highlightKey,
    highlighted,
  )
  const matDark = highlightMaterial(
    new THREE.MeshStandardMaterial({
      color: dark,
      roughness: Math.min(1, baseRoughness + 0.04),
      metalness: baseMetalness,
    }),
    highlightKey,
    highlighted,
  )
  const matLight = highlightMaterial(
    new THREE.MeshStandardMaterial({
      color: light,
      roughness: Math.max(0.2, baseRoughness - 0.08),
      metalness: baseMetalness,
    }),
    highlightKey,
    highlighted,
  )
  const matGlass = highlightMaterial(
    new THREE.MeshPhysicalMaterial({
      color: 0xd9eef3,
      transparent: true,
      opacity: 0.32,
      roughness: 0.12,
      metalness: 0,
      side: THREE.DoubleSide,
    }),
    highlightKey,
    highlighted,
  )

  const W = toWorld(furniture.width)
  const H = toWorld(furniture.height)
  const D = toWorld(furniture.depth)

  const group = new THREE.Group()
  const part = (w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material) => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(w, 0.0001), Math.max(h, 0.0001), Math.max(d, 0.0001)),
      material,
    )
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }
  const cylinder = (
    radiusTop: number,
    radiusBottom: number,
    height: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
  ) => {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(Math.max(radiusTop, 0.0001), Math.max(radiusBottom, 0.0001), Math.max(height, 0.0001)),
      material,
    )
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    return mesh
  }

  if (asset?.modelUrl) {
    // 有 GLB 就用模型；未加载完时先挂空 group，加载完追加，失败则由下方的程序化造型兜底。
    void loadGltfScene(asset.modelUrl).then((scene) => {
      if (scene)
        attachGltfModel(
          group,
          scene,
          new THREE.Vector3(W, H, D),
          furniture.color ?? undefined,
          highlightKey,
          highlighted,
        )
      else buildPrimitive()
    })
  }

  function buildPrimitive() {
    if (type === 'sofa' || (!type && name.includes('沙发'))) {
      // 坐垫 + 靠背 + 两侧扶手 + 两个抱枕
      part(W, H * 0.42, D, 0, H * 0.21, 0, matBase)
      part(W, H * 0.6, D * 0.22, 0, H * 0.62, -D / 2 + D * 0.11, matDark)
      part(W * 0.12, H * 0.34, D, -W / 2 + W * 0.06, H * 0.42, 0, matDark)
      part(W * 0.12, H * 0.34, D, W / 2 - W * 0.06, H * 0.42, 0, matDark)
      part(W * 0.28, H * 0.1, D * 0.7, -W * 0.16, H * 0.47, D * 0.1, matLight)
      part(W * 0.28, H * 0.1, D * 0.7, W * 0.16, H * 0.47, D * 0.1, matLight)
    } else if (type === 'bed' || (!type && name.includes('床'))) {
      // 床架 + 床垫 + 床头板 + 两个枕头
      part(W, H * 0.32, D, 0, H * 0.16, 0, matBase)
      part(W * 0.94, H * 0.28, D * 0.92, 0, H * 0.42, D * 0.02, matLight)
      part(W, H * 0.7, D * 0.1, 0, H * 0.35, -D / 2 + D * 0.05, matDark)
      part(W * 0.34, H * 0.16, D * 0.16, -W * 0.22, H * 0.62, -D / 2 + D * 0.24, matLight)
      part(W * 0.34, H * 0.16, D * 0.16, W * 0.22, H * 0.62, -D / 2 + D * 0.24, matLight)
    } else if (type === 'table' || (!type && name.includes('桌'))) {
      // 桌面 + 四条桌腿
      part(W, H * 0.12, D, 0, H * 0.94, 0, matBase)
      const legW = W * 0.07
      const legD = D * 0.09
      part(legW, H * 0.88, legD, -W / 2 + W * 0.1, H * 0.44, -D / 2 + D * 0.1, matDark)
      part(legW, H * 0.88, legD, W / 2 - W * 0.1, H * 0.44, -D / 2 + D * 0.1, matDark)
      part(legW, H * 0.88, legD, -W / 2 + W * 0.1, H * 0.44, D / 2 - D * 0.1, matDark)
      part(legW, H * 0.88, legD, W / 2 - W * 0.1, H * 0.44, D / 2 - D * 0.1, matDark)
    } else if (type === 'cabinet' || (!type && name.includes('柜'))) {
      // 柜体 + 两扇门板 + 拉手
      part(W, H, D, 0, H / 2, 0, matBase)
      part(W * 0.46, H * 0.9, D * 0.05, -W * 0.24, H * 0.5, D / 2, matLight)
      part(W * 0.46, H * 0.9, D * 0.05, W * 0.24, H * 0.5, D / 2, matLight)
      part(W * 0.04, H * 0.12, D * 0.06, -W * 0.04, H * 0.5, D / 2, matDark)
      part(W * 0.04, H * 0.12, D * 0.06, W * 0.04, H * 0.5, D / 2, matDark)
    } else if (type === 'chair') {
      part(W, H * 0.08, D, 0, H * 0.46, 0, matBase)
      part(W, H * 0.52, D * 0.12, 0, H * 0.74, -D / 2 + D * 0.06, matDark)
      part(W * 0.07, H * 0.42, D * 0.07, -W / 2 + W * 0.08, H * 0.21, -D / 2 + D * 0.08, matDark)
      part(W * 0.07, H * 0.42, D * 0.07, W / 2 - W * 0.08, H * 0.21, -D / 2 + D * 0.08, matDark)
      part(W * 0.07, H * 0.42, D * 0.07, -W / 2 + W * 0.08, H * 0.21, D / 2 - D * 0.08, matDark)
      part(W * 0.07, H * 0.42, D * 0.07, W / 2 - W * 0.08, H * 0.21, D / 2 - D * 0.08, matDark)
    } else if (type === 'lamp') {
      cylinder(W * 0.04, W * 0.04, H * 0.72, 0, H * 0.38, 0, matDark)
      cylinder(W * 0.45, W * 0.45, H * 0.03, 0, H * 0.015, 0, matDark)
      cylinder(W * 0.28, W * 0.48, H * 0.22, 0, H * 0.8, 0, matLight)
    } else if (type === 'rug') {
      part(W, 0.02, D, 0, 0.01, 0, matBase)
    } else if (type === 'fridge') {
      part(W, H * 0.98, D, 0, H * 0.49, 0, matBase)
      part(W * 0.92, H * 0.44, D * 0.04, 0, H * 0.73, D / 2, matLight)
      part(W * 0.92, H * 0.48, D * 0.04, 0, H * 0.24, D / 2, matLight)
      part(W * 0.04, H * 0.12, D * 0.06, W * 0.34, H * 0.7, D / 2, matDark)
      part(W * 0.04, H * 0.18, D * 0.06, W * 0.34, H * 0.3, D / 2, matDark)
    } else if (type === 'washer') {
      part(W, H, D, 0, H / 2, 0, matBase)
      part(W * 0.86, H * 0.14, D * 0.04, 0, H * 0.9, D / 2, matLight)
      const door = cylinder(W * 0.3, W * 0.3, D * 0.04, 0, H * 0.5, D / 2, matLight)
      door.rotation.x = Math.PI / 2
      const ring = cylinder(W * 0.2, W * 0.2, D * 0.05, 0, H * 0.5, D / 2 + 0.002, matGlass)
      ring.rotation.x = Math.PI / 2
    } else if (type === 'toilet') {
      part(W * 0.82, H * 0.42, D * 0.34, 0, H * 0.79, -D / 2 + D * 0.18, matBase)
      part(W * 0.9, H * 0.34, D * 0.72, 0, H * 0.17, D * 0.1, matLight)
      part(W * 0.64, H * 0.06, D * 0.5, 0, H * 0.36, D * 0.1, matBase)
    } else if (type === 'sink') {
      part(W, H * 0.14, D, 0, H * 0.93, 0, matBase)
      part(W * 0.72, H * 0.1, D * 0.68, 0, H * 0.87, 0, matLight)
      part(W * 0.16, H * 0.84, D * 0.16, 0, H * 0.42, 0, matDark)
    } else if (type === 'shower') {
      part(W, H * 0.04, D, 0, H * 0.02, 0, matBase)
      part(W, H * 0.96, D * 0.03, 0, H * 0.5, -D / 2 + D * 0.015, matGlass)
      part(W * 0.03, H * 0.96, D, -W / 2 + W * 0.015, H * 0.5, 0, matGlass)
      cylinder(W * 0.08, W * 0.08, H * 0.02, 0, H * 0.94, -D / 2 + D * 0.15, matDark)
      cylinder(W * 0.02, W * 0.02, H * 0.12, 0, H * 0.98, -D / 2 + D * 0.15, matDark)
    } else if (type === 'bathtub') {
      part(W, H * 0.55, D, 0, H * 0.275, 0, matBase)
      part(W * 0.86, H * 0.12, D * 0.8, 0, H * 0.5, 0, matLight)
      cylinder(W * 0.03, W * 0.03, H * 0.3, W * 0.42, H * 0.65, -D * 0.25, matDark)
    } else if (type === 'desk') {
      part(W, H * 0.08, D, 0, H * 0.94, 0, matBase)
      const legW = W * 0.06
      part(legW, H * 0.9, D * 0.08, -W / 2 + W * 0.07, H * 0.45, -D / 2 + D * 0.08, matDark)
      part(legW, H * 0.9, D * 0.08, W / 2 - W * 0.07, H * 0.45, -D / 2 + D * 0.08, matDark)
      part(W * 0.3, H * 0.4, D * 0.7, W * 0.28, H * 0.62, 0, matLight)
    } else if (type === 'shelf') {
      part(W, H, D, 0, H / 2, 0, matBase)
      for (let index = 1; index < 4; index += 1) part(W * 0.94, H * 0.02, D * 0.9, 0, (H / 4) * index, 0, matDark)
      part(W * 0.94, H * 0.9, D * 0.03, 0, H * 0.5, -D / 2 + D * 0.02, matLight)
    } else {
      part(W, H, D, 0, H / 2, 0, matBase)
    }
  }

  if (!asset?.modelUrl) buildPrimitive()

  group.position.set(toWorld(furniture.position.x), 0, toWorld(furniture.position.y))
  group.rotation.y = -THREE.MathUtils.degToRad(furniture.rotation)
  sceneRoot.add(group)
}

function addOpeningPanels(opening: PlanDocument['openings'][number], wall: PlanDocument['walls'][number]) {
  if (!sceneRoot) return
  const highlighted = isSelected('opening', opening.id)
  const highlightKey = entityKey('opening', opening.id)
  const { angle } = wallDirection(wall)
  const mid = wallPoint(wall, opening.offset + opening.width / 2)
  const width = toWorld(opening.width)
  const height = toWorld(opening.height)
  const thickness = toWorld(wall.thickness)
  const group = new THREE.Group()
  group.position.set(mid.x, 0, mid.z)
  group.rotation.y = angle
  const part = (w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material) => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(w, 0.0001), Math.max(h, 0.0001), Math.max(d, 0.0001)),
      material,
    )
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }

  if (opening.type === 'window') {
    const sill = toWorld(opening.sillHeight)
    // 真实玻璃：用 transmission 而不是半透明贴片，能看到窗后的房间。
    const glass = highlightMaterial(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        transmission: 0.9,
        roughness: 0.05,
        thickness: 0.02,
        ior: 1.5,
        metalness: 0,
        side: THREE.DoubleSide,
      }),
      highlightKey,
      highlighted,
    )
    const outerFrame = highlightMaterial(
      new THREE.MeshStandardMaterial({ color: 0xe9edef, roughness: 0.42, metalness: 0.35 }),
      highlightKey,
      highlighted,
    )
    const innerFrame = highlightMaterial(
      new THREE.MeshStandardMaterial({ color: 0xb7c2c7, roughness: 0.5, metalness: 0.28 }),
      highlightKey,
      highlighted,
    )
    const bar = toWorld(5)
    const sash = toWorld(4)
    const outerDepth = thickness + 0.03
    const innerDepth = thickness * 0.36

    // 外层窗套：沿洞口四边各一圈，深度 = 墙厚 + 3cm，两侧各出墙 1.5cm。
    part(width + bar * 2, bar, outerDepth, 0, sill + height + bar / 2, 0, outerFrame)
    part(width + bar * 2, bar, outerDepth, 0, sill - bar / 2, 0, outerFrame)
    part(bar, height + bar * 2, outerDepth, -(width / 2 + bar / 2), sill + height / 2, 0, outerFrame)
    part(bar, height + bar * 2, outerDepth, width / 2 + bar / 2, sill + height / 2, 0, outerFrame)
    // 内层窗扇框：贴在墙厚中段。
    part(width, sash, innerDepth, 0, sill + height - sash / 2, 0, innerFrame)
    part(width, sash, innerDepth, 0, sill + sash / 2, 0, innerFrame)
    part(sash, height, innerDepth, -width / 2 + sash / 2, sill + height / 2, 0, innerFrame)
    part(sash, height, innerDepth, width / 2 - sash / 2, sill + height / 2, 0, innerFrame)
    part(sash * 0.8, height - sash * 2, innerDepth, 0, sill + height / 2, 0, innerFrame)
    // 玻璃面在窗扇框中间。
    part(width - sash * 2.4, height - sash * 2.4, thickness * 0.08, 0, sill + height / 2, 0, glass)
  } else {
    const wood = highlightMaterial(
      new THREE.MeshStandardMaterial({ color: 0xb98a5a, roughness: 0.72, metalness: 0.04 }),
      highlightKey,
      highlighted,
    )
    const handle = highlightMaterial(
      new THREE.MeshStandardMaterial({ color: 0xd8c39b, roughness: 0.35, metalness: 0.55 }),
      highlightKey,
      highlighted,
    )
    const panel = highlightMaterial(
      new THREE.MeshStandardMaterial({ color: 0xa8794c, roughness: 0.7, metalness: 0.05 }),
      highlightKey,
      highlighted,
    )
    part(width * 0.94, height, thickness * 0.18, 0, height / 2, 0, wood)
    part(width * 0.62, height * 0.34, thickness * 0.04, 0, height * 0.7, thickness * 0.11, panel)
    part(width * 0.62, height * 0.34, thickness * 0.04, 0, height * 0.28, thickness * 0.11, panel)
    part(toWorld(5), toWorld(5), toWorld(8), width * 0.36, height * 0.5, thickness * 0.16, handle)
  }
  sceneRoot.add(group)
}

function bounds() {
  const box = new THREE.Box3()
  if (sceneRoot && sceneRoot.children.length) box.setFromObject(sceneRoot)
  else box.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(8, 3, 8))
  return box
}

/** 依据当前场景包围盒摆放地面并重新配置主光阴影，保证阴影范围始终覆盖整间房。 */
function refreshLighting() {
  const box = bounds()
  const center = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3())
  const radius = Math.max(size.x, size.y, size.z, 4)
  if (keyLight) {
    keyLight.position.set(center.x + radius * 1.1, center.y + radius * 2.6, center.z + radius * 1.6)
    keyLight.target.position.copy(center)
    keyLight.target.updateMatrixWorld()
    const shadowCamera = keyLight.shadow.camera
    shadowCamera.left = -radius * 2.2
    shadowCamera.right = radius * 2.2
    shadowCamera.top = radius * 2.2
    shadowCamera.bottom = -radius * 2.2
    shadowCamera.near = 0.1
    shadowCamera.far = radius * 12
    shadowCamera.updateProjectionMatrix()
  }
  if (ground) {
    ground.scale.setScalar(radius * 12)
    ground.position.set(center.x, -0.01, center.z)
  }
}

function fitCamera() {
  if (!camera || !controls) return
  const box = bounds()
  const center = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3())
  const radius = Math.max(size.x, size.y, size.z, 4)
  const distance = radius * 2
  camera.position.set(center.x + distance * 0.62, center.y + distance * 0.95, center.z + distance * 0.62)
  camera.near = Math.max(0.01, radius / 200)
  camera.far = Math.max(200, radius * 40)
  camera.updateProjectionMatrix()
  controls.target.copy(center)
  controls.minDistance = Math.max(0.5, radius * 0.12)
  controls.maxDistance = radius * 12
  controls.maxPolarAngle = Math.PI / 2 - 0.03
  controls.update()
  refreshLighting()
}

function rebuildScene() {
  if (!sceneRoot) return
  clearSceneRoot()
  props.document.rooms.forEach(addRoom)
  props.document.walls.forEach(addWall)
  props.document.furniture.forEach(addFurniture)
  if (!hasInitialFit) {
    fitCamera()
    hasInitialFit = true
  } else {
    refreshLighting()
  }
  invalidate()
}

function resize() {
  if (!host.value || !renderer || !camera) return
  const width = Math.max(1, host.value.clientWidth)
  const height = Math.max(1, host.value.clientHeight)
  renderer.setSize(width, height, false)
  camera.aspect = width / height
  camera.updateProjectionMatrix()
  invalidate()
}

/** 按需渲染：只有相机变化、场景重建、尺寸变化时才画一帧，静止时完全不占 GPU。 */
function renderFrame() {
  frameHandle = 0
  controls?.update()
  if (renderer && scene && camera) renderer.render(scene, camera)
}

function invalidate() {
  if (frameHandle) return
  frameHandle = requestAnimationFrame(renderFrame)
}

/** 相机预设：俯视 / 45° 鸟瞰 / 人视。 */
function applyCameraPreset(preset: 'top' | 'bird' | 'eye') {
  if (!camera || !controls) return
  const box = bounds()
  const center = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3())
  const radius = Math.max(size.x, size.z, size.y, 4)
  const distance = Math.max(radius * 1.8, 6)
  controls.maxPolarAngle = Math.PI / 2 - 0.03
  if (preset === 'top') {
    camera.position.set(center.x, center.y + distance * 1.35, center.z + 0.001)
    controls.target.copy(center)
  } else if (preset === 'bird') {
    camera.position.set(center.x + distance * 0.62, center.y + distance * 0.95, center.z + distance * 0.62)
    controls.target.copy(center)
  } else {
    // 人视：站在户型中部、离地 1.6m，向房间纵深看，避免相机落到墙外只看到墙面。
    const eyeHeight = 1.6
    const back = Math.min(2.4, Math.max(1.2, radius * 0.34))
    camera.position.set(center.x, eyeHeight, center.z + back)
    controls.target.set(center.x, Math.min(1.1, center.y + 0.5), center.z - back)
    controls.maxPolarAngle = Math.PI / 2 - 0.01
  }
  controls.update()
  invalidate()
}

onMounted(async () => {
  await nextTick()
  if (!host.value) return
  scene = new THREE.Scene()
  scene.background = new THREE.Color(themeBackground())
  scene.fog = new THREE.Fog(themeBackground(), 40, 120)
  camera = new THREE.PerspectiveCamera(42, 1, 0.01, 2000)
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  // 更接近真实软阴影的观感
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.9
  host.value.appendChild(renderer.domElement)
  controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.minDistance = 1
  controls.maxPolarAngle = Math.PI / 2 - 0.03
  controls.addEventListener('change', invalidate)

  // 室内环境贴图：给玻璃/金属/家具提供真实的反射与间接光。
  const pmrem = new THREE.PMREMGenerator(renderer)
  const roomEnvironment = new RoomEnvironment()
  environmentTarget = pmrem.fromScene(roomEnvironment, 0.04)
  scene.environment = environmentTarget.texture
  scene.environmentIntensity = 0.5
  roomEnvironment.dispose()
  pmrem.dispose()

  // 五盏灯的格局：环境 + 半球 + 投影主光 + 冷色补光 + 轮廓光。
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6f7f77, 0.4))
  scene.add(new THREE.AmbientLight(0xffffff, 0.35))
  keyLight = new THREE.DirectionalLight(0xfff3e2, 1)
  keyLight.castShadow = true
  keyLight.shadow.mapSize.set(2048, 2048)
  keyLight.shadow.bias = -0.0004
  keyLight.shadow.normalBias = 0.02
  scene.add(keyLight)
  scene.add(keyLight.target)
  const fillLight = new THREE.DirectionalLight(0xd8e6ff, 0.4)
  fillLight.position.set(-8, 6, -6)
  scene.add(fillLight)
  const rimLight = new THREE.DirectionalLight(0xbfd8ff, 0.25)
  rimLight.position.set(-4, 8, 12)
  scene.add(rimLight)

  // 地面：承接阴影，让模型有落地感
  ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshStandardMaterial({ color: groundColor(), roughness: 1, metalness: 0 }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -0.01
  ground.receiveShadow = true
  scene.add(ground)

  sceneRoot = new THREE.Group()
  scene.add(sceneRoot)
  resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(host.value)
  resize()
  rebuildScene()
  invalidate()
})

watch(
  () => props.document,
  () => rebuildScene(),
  { deep: true },
)

// 2D 选中对象变化时只切换自发光，不重建场景、不重置相机取景。
watch(
  () => props.selection,
  () => updateHighlights(),
  { deep: true },
)

watch(mode, () => {
  if (!scene) return
  const color = new THREE.Color(themeBackground())
  scene.background = color
  scene.fog = new THREE.Fog(color, 40, 120)
  if (ground && ground.material instanceof THREE.MeshStandardMaterial) ground.material.color.setHex(groundColor())
  invalidate()
})

onBeforeUnmount(() => {
  cancelAnimationFrame(frameHandle)
  frameHandle = 0
  resizeObserver?.disconnect()
  controls?.removeEventListener('change', invalidate)
  controls?.dispose()
  clearSceneRoot()
  if (ground) {
    ground.geometry.dispose()
    disposeMaterial(ground.material)
    ground = undefined
  }
  environmentTarget?.dispose()
  environmentTarget = undefined
  for (const texture of [...woodFloorTextures.values(), ...tileFloorTextures.values(), ...marbleFloorTextures.values()]) {
    texture.dispose()
  }
  woodFloorTextures.clear()
  tileFloorTextures.clear()
  marbleFloorTextures.clear()
  if (scene) scene.environment = null
  renderer?.dispose()
  renderer?.domElement.remove()
  scene = undefined
  camera = undefined
  renderer = undefined
  controls = undefined
  sceneRoot = undefined
  keyLight = undefined
})

/** 导出当前 3D 预览为 PNG。 */
function exportPng(filename = '设计方案') {
  if (!renderer || !scene || !camera) return
  renderer.render(scene, camera)
  const dataUrl = renderer.domElement.toDataURL('image/png')
  const link = document.createElement('a')
  link.href = dataUrl
  link.download = `${filename}-3D.png`
  document.body.appendChild(link)
  link.click()
  link.remove()
}

defineExpose({ exportPng })
</script>

<template>
  <div ref="host" class="three-preview" aria-label="3D 只读预览">
    <div class="three-preview-badge">
      3D 只读预览 · {{ document.walls.length }} 面墙 · {{ document.furniture.length }} 件家具
    </div>
    <div class="three-camera-presets" role="group" aria-label="相机视角">
      <button type="button" @click="applyCameraPreset('top')">俯视</button>
      <button type="button" @click="applyCameraPreset('bird')">45° 鸟瞰</button>
      <button type="button" @click="applyCameraPreset('eye')">人视</button>
    </div>
  </div>
</template>

<style scoped>
.three-camera-presets {
  position: absolute;
  top: 14px;
  right: 14px;
  z-index: 2;
  display: flex;
  gap: 4px;
  padding: 4px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 999px;
  background: rgba(10, 14, 23, 0.66);
  backdrop-filter: blur(8px);
}

.three-camera-presets button {
  padding: 5px 11px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #e6eef2;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  transition: background 0.18s ease, color 0.18s ease;
}

.three-camera-presets button:hover {
  background: rgba(255, 255, 255, 0.14);
}

.three-camera-presets button:active {
  background: rgba(255, 255, 255, 0.22);
}

:global(html[data-theme='day']) .three-camera-presets {
  border-color: rgba(15, 40, 32, 0.16);
  background: rgba(255, 255, 255, 0.82);
}

:global(html[data-theme='day']) .three-camera-presets button {
  color: #173028;
}

:global(html[data-theme='day']) .three-camera-presets button:hover {
  background: rgba(15, 40, 32, 0.08);
}
</style>
