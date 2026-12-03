import type { Point2D } from '@home-design/plan-schema'
import type { AiFloorplanCandidate } from '../types/recognition'
import {
  createId,
  isSelfIntersecting,
  limitPolygon,
  pickFurnitureAsset,
  signedArea,
  type PixelSegment,
  type RecognizeAsset,
  type RecognizedFloorplan,
  type RecognizedOpening,
  type RecognizedRoom,
  type RecognizedWall,
} from './plan-recognition.ts'

/** 与 plan-recognition.ts 保持一致的本机识别常量（AI 适配层不引入新的领域约定）。 */
const MARGIN_CM = 100
const MIN_WALL_LENGTH_CM = 10
const MIN_WALL_THICKNESS_CM = 5
const MAX_WALL_THICKNESS_CM = 50
const MIN_DOOR_CM = 45
const MAX_DOOR_CM = 260
const MIN_WINDOW_CM = 40
const MAX_WINDOW_CM = 300
const WINDOW_SILL_CM = 90
const WINDOW_HEIGHT_CM = 150
const FLOOR_WINDOW_WIDTH_CM = 180
const FLOOR_WINDOW_HEIGHT_CM = 240
const FLOOR_WINDOW_SILL_CM = 0
const MAX_COORD_CM = 10_000

export type AiConversionOptions = {
  targetWidthCm: number
  wallHeight: number
  detectRooms: boolean
  detectDoors: boolean
  detectFurniture: boolean
  furnitureAssets?: RecognizeAsset[]
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function toPoint(x: number, y: number, left: number, top: number, scale: number): Point2D {
  return {
    x: round1(clamp((x - left) * scale + MARGIN_CM, 0, MAX_COORD_CM)),
    y: round1(clamp((y - top) * scale + MARGIN_CM, 0, MAX_COORD_CM)),
  }
}

/**
 * 把服务端返回的采样图像素候选转换成现有 `RecognizedFloorplan`。
 *
 * 关键点：
 * - `targetWidthCm` 对应“最外侧墙之间的距离”，与本地识别的 scale 语义一致；
 * - `transform` 只用于把整张采样图铺到画布，rotation 固定 0；
 * - 家具宽深用模型测量像素换算，素材只提供 assetId/名称/高度。
 */
export function convertAiFloorplanCandidate(
  candidate: AiFloorplanCandidate,
  options: AiConversionOptions,
): RecognizedFloorplan {
  const targetWidthCm = clamp(options.targetWidthCm, 200, 6000)
  const wallHeight = clamp(options.wallHeight, 200, 500)
  const warnings = [...candidate.warnings].slice(0, 20)

  const imageWidth = Math.max(1, candidate.image.width)
  const imageHeight = Math.max(1, candidate.image.height)
  const allWalls = candidate.walls.filter((wall) => wall.start.y === wall.end.y || wall.start.x === wall.end.x)

  let left = 0
  let right = imageWidth
  let top = 0
  let bottom = imageHeight
  if (allWalls.length > 0) {
    const xs = allWalls.flatMap((wall) => [wall.start.x, wall.end.x])
    const ys = allWalls.flatMap((wall) => [wall.start.y, wall.end.y])
    left = Math.min(...xs)
    right = Math.max(...xs)
    top = Math.min(...ys)
    bottom = Math.max(...ys)
  }
  const spanWidth = Math.max(1, right - left)
  const spanHeight = Math.max(1, bottom - top)
  const scale = targetWidthCm / spanWidth

  const walls: RecognizedWall[] = []
  const wallIdMap = new Map<string, string>()
  const segments: PixelSegment[] = []
  let skippedWalls = 0

  for (const wall of allWalls) {
    const horizontal = wall.start.y === wall.end.y
    const lengthPx = horizontal ? Math.abs(wall.end.x - wall.start.x) : Math.abs(wall.end.y - wall.start.y)
    const lengthCm = lengthPx * scale
    if (lengthCm < MIN_WALL_LENGTH_CM) {
      skippedWalls += 1
      continue
    }
    const start = toPoint(wall.start.x, wall.start.y, left, top, scale)
    const end = toPoint(wall.end.x, wall.end.y, left, top, scale)
    if (Math.hypot(end.x - start.x, end.y - start.y) < MIN_WALL_LENGTH_CM) {
      skippedWalls += 1
      continue
    }
    const id = createId()
    wallIdMap.set(wall.id, id)
    walls.push({
      id,
      start,
      end,
      thickness: round1(clamp(wall.thicknessPx * scale, MIN_WALL_THICKNESS_CM, MAX_WALL_THICKNESS_CM)),
      height: wallHeight,
    })
    segments.push({
      orientation: horizontal ? 'h' : 'v',
      from: horizontal ? Math.min(wall.start.x, wall.end.x) : Math.min(wall.start.y, wall.end.y),
      to: horizontal ? Math.max(wall.start.x, wall.end.x) : Math.max(wall.start.y, wall.end.y),
      cross: horizontal ? wall.start.y : wall.start.x,
      thickness: Math.max(1, wall.thicknessPx),
    })
  }
  if (skippedWalls > 0) warnings.push(`有 ${skippedWalls} 段墙太短，已跳过。`)

  const openings: RecognizedOpening[] = []
  let skippedOpenings = 0
  if (options.detectDoors) {
    for (const opening of candidate.openings) {
      const hostId = wallIdMap.get(opening.wallId)
      const hostIndex = walls.findIndex((wall) => wall.id === hostId)
      const sourceWall = allWalls.find((wall) => wall.id === opening.wallId)
      if (hostIndex < 0 || !sourceWall || !hostId) {
        skippedOpenings += 1
        continue
      }
      const horizontal = sourceWall.start.y === sourceWall.end.y
      const hostLengthPx = horizontal
        ? Math.abs(sourceWall.end.x - sourceWall.start.x)
        : Math.abs(sourceWall.end.y - sourceWall.start.y)
      if (opening.offsetPx + opening.widthPx > hostLengthPx + 1) {
        skippedOpenings += 1
        continue
      }
      const width = round1(clamp(opening.widthPx * scale, 1, MAX_COORD_CM))
      const maxWidth = opening.type === 'window' ? MAX_WINDOW_CM : MAX_DOOR_CM
      const minWidth = opening.type === 'window' ? MIN_WINDOW_CM : MIN_DOOR_CM
      if (width < minWidth || width > maxWidth) {
        skippedOpenings += 1
        continue
      }
      const size =
        opening.type === 'window'
          ? width >= FLOOR_WINDOW_WIDTH_CM
            ? { height: FLOOR_WINDOW_HEIGHT_CM, sillHeight: FLOOR_WINDOW_SILL_CM }
            : { height: WINDOW_HEIGHT_CM, sillHeight: WINDOW_SILL_CM }
          : { height: Math.min(200, Math.round(wallHeight * 0.75)), sillHeight: 0 }
      const sillHeight = Math.min(size.sillHeight, Math.max(0, wallHeight - 20))
      const height = Math.min(size.height, Math.max(20, wallHeight - sillHeight))
      const offset = round1(clamp(opening.offsetPx * scale, 0, MAX_COORD_CM))
      const hostWall = walls[hostIndex]
      const hostLengthCm = Math.hypot(hostWall.end.x - hostWall.start.x, hostWall.end.y - hostWall.start.y)
      if (offset + width > hostLengthCm + 0.2) {
        skippedOpenings += 1
        continue
      }
      openings.push({
        id: createId(),
        wallId: hostId,
        type: opening.type,
        offset,
        width,
        height,
        sillHeight,
      })
    }
    if (skippedOpenings > 0) warnings.push(`有 ${skippedOpenings} 个门窗无法匹配到墙或尺寸不合法，已跳过。`)
  }

  const rooms: RecognizedRoom[] = []
  let skippedRooms = 0
  if (options.detectRooms) {
    for (const room of candidate.rooms) {
      const polygon = limitPolygon(room.polygon.map((point) => toPoint(point.x, point.y, left, top, scale)))
      const unique = new Set(polygon.map((point) => `${point.x},${point.y}`))
      if (polygon.length < 3 || unique.size < 3 || Math.abs(signedArea(polygon)) < 1 || isSelfIntersecting(polygon)) {
        skippedRooms += 1
        continue
      }
      rooms.push({ id: createId(), name: room.name || `房间 ${rooms.length + 1}`, polygon })
    }
    if (skippedRooms > 0) warnings.push(`有 ${skippedRooms} 个房间轮廓不合法，已跳过。`)
  }

  const furniture: RecognizedFloorplan['furniture'] = []
  let skippedFurniture = 0
  if (options.detectFurniture) {
    const assets = options.furnitureAssets ?? []
    if (assets.length === 0 && candidate.furniture.length > 0) {
      warnings.push('当前没有可用家具素材，AI 返回的家具已跳过。')
    } else {
      for (const item of candidate.furniture) {
        const width = clamp(Math.round(item.widthPx * scale), 1, 2000)
        const depth = clamp(Math.round(item.depthPx * scale), 1, 2000)
        const asset = pickFurnitureAsset(width, depth, assets)
        if (!asset) {
          skippedFurniture += 1
          continue
        }
        furniture.push({
          id: createId(),
          assetId: asset.id,
          name: asset.name,
          position: toPoint(item.center.x, item.center.y, left, top, scale),
          rotation: clamp(Math.round(item.rotation * 10) / 10, 0, 359.999),
          width,
          depth,
          height: clamp(Math.round(asset.baseHeight), 1, 2000),
          locked: false,
          zIndex: furniture.length + 1,
        })
      }
    }
    if (skippedFurniture > 0) warnings.push(`有 ${skippedFurniture} 件家具无法匹配素材，已跳过。`)
  }

  const thicknessCm = walls.length > 0 ? round1(walls.reduce((sum, wall) => sum + wall.thickness, 0) / walls.length) : 0
  const widthCm = round1(spanWidth * scale + MARGIN_CM * 2)
  const heightCm = round1(spanHeight * scale + MARGIN_CM * 2)

  if (walls.length === 0) warnings.push('AI 没有返回可用的墙，无法应用到方案。')
  if (walls.length >= 500) warnings.push('墙体数量已达上限，多余的墙被丢弃。')

  return {
    walls: walls.slice(0, 500),
    rooms: rooms.slice(0, 100),
    openings: openings.slice(0, 500),
    furniture: furniture.slice(0, 1000),
    segments: segments.slice(0, 500),
    bounds: { left, right, top, bottom },
    transform: {
      x: MARGIN_CM - left * scale,
      y: MARGIN_CM - top * scale,
      width: imageWidth * scale,
      height: imageHeight * scale,
      scale,
      rotation: 0,
    },
    stats: {
      wallCount: walls.length,
      roomCount: rooms.length,
      openingCount: openings.length,
      furnitureCount: furniture.length,
      widthCm,
      heightCm,
      thicknessCm,
    },
    warnings: warnings.slice(0, 20),
  }
}
